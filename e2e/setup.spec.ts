import { expect, test, type Page } from '@playwright/test';

const mockHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, apikey, Content-Type, x-client-info, x-supabase-api-version, Prefer, Range, Accept-Profile, Content-Profile',
};

const userId = '00000000-0000-4000-8000-000000000001';
const user = {
  id: userId,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'qa@example.test',
  app_metadata: {},
  user_metadata: { tos_accepted_version: '2026-07-13', tos_logged_version: '2026-07-13' },
  created_at: '2026-12-06T00:00:00.000Z',
  identities: [{ id: userId }],
};

async function mockOnboarding(page: Page, launchSucceeds = false) {
  const jwtPart = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const accessToken = [
    jwtPart({ alg: 'HS256', typ: 'JWT' }),
    jwtPart({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated' }),
    'fixture-only',
  ].join('.');
  const workspace = { id: 'qa-workspace', user_id: userId, setup_completed: false };
  const profile = { id: 'qa-profile', workspace_id: workspace.id, user_id: userId, main_category: 'law_firm' };
  const agents = [
    { agent_type: 'inbound', retell_agent_id: 'qa-inbound' },
    { agent_type: 'speed_to_lead', retell_agent_id: 'qa-outbound' },
  ];

  await page.route('**/auth/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    await route.fulfill({ headers: mockHeaders, json: path.endsWith('/user') ? user : {
      access_token: accessToken, refresh_token: 'fixture-only', token_type: 'bearer', expires_in: 3600, user,
    } });
  });
  await page.route('**/rest/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const rows = path.endsWith('/workspaces') ? [workspace]
      : path.endsWith('/business_profiles') ? [profile]
        : path.endsWith('/agents') ? agents
          : path.endsWith('/phone_numbers') && launchSucceeds ? [{ phone_number: '+12025550101' }] : [];
    await route.fulfill({ headers: mockHeaders, json: path.endsWith('/locations') && method === 'POST' ? { id: 'qa-location' } : rows });
  });
  await page.route('**/.netlify/functions/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    if (name === 'setup-launch') {
      workspace.setup_completed = launchSucceeds;
      await route.fulfill({ headers: mockHeaders, status: launchSucceeds ? 200 : 500, json: { success: launchSucceeds } });
      return;
    }
    const result = name === 'saas-v2-setup-state' ? { conversation: [] }
      : name === 'scrape-url' ? { title: 'Example Law Firm', markdown: 'Legal services' }
        : name === 'retell-agents' ? { success: true, agent_id: 'qa-agent' } : {};
    await route.fulfill({ headers: mockHeaders, json: result });
  });
}

async function signUp(page: Page) {
  await page.goto('/signup');
  await page.locator('#signup-email').fill(user.email);
  await page.locator('#signup-password').fill('fixture-only-password');
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByRole('region', { name: 'Boltcall setup assistant' })).toBeVisible();
}

test.describe('Setup wizard', () => {
  test('requires signup for a guest and preserves the setup destination', async ({ page }) => {
    await page.goto('/setup');
    await expect(page).toHaveURL(/\/signup\?redirect=%2Fsetup$/);
  });

  test('requires sign-in for the provisioning loader', async ({ page }) => {
    await page.goto('/setup/loading');
    await expect(page).toHaveURL(/\/login/);
  });

  test('preserves the entire paid return destination through signup', async ({ page }) => {
    const paidReturn = '/start?from=go-live&website=example.test&firm=Example%20Law';
    await page.goto(paidReturn);
    await expect(page).toHaveURL(/\/signup\?redirect=/);
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(paidReturn);
  });

  test('restores practice areas and returns a failed launch to the retry screen', async ({ page }) => {
    await mockOnboarding(page);
    await signUp(page);
    await page.getByLabel('Owner name').fill('QA Owner');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('Business Name', { exact: true }).fill('Example Law Firm');
    await page.getByRole('checkbox', { name: /I agree to the Terms/i }).check();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByLabel('Industry')).toHaveValue('law_firm');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Personal injury' }).click();
    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Personal injury' })).toBeChecked();
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.goto('/setup');
    await expect(page).toHaveURL(/\/setup\/loading$/);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('resumes the paid number screen after a reload', async ({ page }) => {
    await mockOnboarding(page, true);
    await signUp(page);
    await page.goto('/start?from=go-live&website=example.test&firm=Example%20Law');
    await expect(page.getByLabel('Business name')).toHaveValue('Example Law');
    await page.getByRole('button', { name: 'Looks right' }).click();
    await expect(page.getByRole('link', { name: 'Verify forwarding and intake' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('link', { name: 'Verify forwarding and intake' })).toBeVisible();
  });
});
