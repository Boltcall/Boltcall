import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import PlanBillingPage from '../settings/PlanBillingPage';

const checkout = vi.hoisted(() => vi.fn());
vi.mock('../../../contexts/SubscriptionContext', () => ({
  useSubscription: () => ({ isTrialing: false, trialDaysRemaining: 0, planLevel: null }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({
    data: { session: { user: { user_metadata: { signup_plan: { plan: 'pro', interval: 'yearly' } } } } },
  }) } },
}));
vi.mock('../../../lib/stripe', async (original) => ({
  ...await original<typeof import('../../../lib/stripe')>(),
  getUserSubscription: async () => null,
  getUserInvoices: async () => [],
}));
vi.mock('../../../lib/paypal-checkout', () => ({ redirectToPayPalCheckout: checkout }));
vi.mock('../../../contexts/TokenContext', () => ({
  useTokens: () => ({ monthlyAllocation: 0, totalAvailable: 0, tokensUsed: 0 }),
}));

it.each(['monthly', 'yearly'])('reviews the signup choice and only checks out on explicit %s selection', async interval => {
  checkout.mockClear();
  render(<PlanBillingPage />);
  const card = (await screen.findByText('Selected at signup')).parentElement!;
  expect(within(card).getByText('Pro')).toBeInTheDocument();
  const cycle = screen.getByRole('combobox', { name: /Billing cycle/ });
  expect(cycle).toHaveValue('yearly');
  expect(within(card).getByText('$8,073')).toBeInTheDocument();
  fireEvent.change(cycle, { target: { value: interval } });
  expect(checkout).not.toHaveBeenCalled();
  fireEvent.click(within(card).getByRole('button', { name: /upgrade/i }));
  expect(checkout).toHaveBeenCalledWith({ plan: 'pro', interval });
});
