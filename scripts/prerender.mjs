/**
 * Build-time prerender script for Boltcall.
 *
 * After `vite build`, this script:
 *   1. Serves dist/ on a local port
 *   2. Visits each public route with Puppeteer
 *   3. Saves the fully-rendered HTML to dist/[route]/index.html
 *
 * Result: Netlify serves static HTML to all visitors (including AI bots).
 * React hydrates on the client, so the SPA still works for humans.
 */

import puppeteer from 'puppeteer-core';
import { createServer } from 'http';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { readFile, writeFile, mkdir, access } from 'fs/promises';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DIST = join(__dirname, '..', 'dist');
let port = Number(process.env.PRERENDER_PORT) || 0;

// All public routes to prerender (no dashboard, auth, or dynamic routes)
const ROUTES = [
  // Direct-link, noindex personalised report. Intentionally not in the sitemap.
  '/reports/magnan-family-law',
  '/tools/pi-sms-intake-agent',
  // Core pages
  '/',
  '/about',
  '/pricing',
  '/personal-injury',
  '/contact',
  '/credits',
  '/book-a-call',
  '/black-friday',
  '/partners',
  '/help-center',
  '/documentation',
  '/api-documentation',
  '/integrations',
  '/integrations/zapier',
  '/integrations/make',
  '/integrations/hubspot',
  '/integrations/gohighlevel',
  '/integrations/wix',
  '/integrations/squarespace',
  '/ai-course',
  '/dpa',
  '/law-firm-security',
  '/free-website',
  '/speed-test',
  '/response-time-test',
  '/giveaway',
  '/challenge',
  '/demo',
  '/prototype/live-call',
  '/drhazak',
  // Lead magnets
  '/lead-magnet',
  '/lead-magnet/sms-intake-agent',
  '/lead-magnet/claude-code-overnight-kit',
  '/lead-magnet/ai-receptionist-buyers-guide',
  '/lead-magnet/speed-to-lead-stack',
  '/lead-magnet/intake-agent-playbook',
  '/lead-magnet/vanishing-client-report',
  '/after-hours-lead-rescue',
  '/automatic-reviews-agent',
  '/reminders-agent',
  '/lead-response-scorecard',
  // Lead magnets & tools (top-level)
  '/seo-audit',
  '/ai-revenue-audit',
  '/ai-visibility-check',
  '/business-audit',
  '/website-audit',
  '/ai-audit',
  '/seo-aeo-audit',
  '/conversion-rate-optimizer',
  '/funnel-optimizer',
  '/strike-ai',
  '/rank-on-google-offer',
  '/funnel-optimiser',
  '/industries/lawyer-answering-service',
  '/ai-readiness-scorecard',
  '/ai-receptionist-roi',
  '/speed-to-lead',
  '/speed-to-lead/statistics',
  '/ai-agent-comparison',
  // AI Guide
  '/ai-guide-for-businesses',
  '/ai-guide-for-businesses/level-1-understanding-ai',
  '/ai-guide-for-businesses/level-2-choosing-ai-tools',
  '/ai-guide-for-businesses/level-3-getting-started',
  // Feature pages
  '/features/ai-receptionist',
  '/features/instant-form-reply',
  '/features/sms-booking-assistant',
  '/features/automated-reminders',
  '/features/ai-follow-up-system',
  '/features/website-widget',
  '/features/lead-reactivation',
  '/features/smart-website',
  // Comparison pages
  '/comparisons',
  '/comparisons/call-centers-vs-boltcall',
  '/comparisons/receptionist-vs-boltcall',
  '/comparisons/voicemail-vs-boltcall',
  '/comparisons/answering-services-vs-boltcall',
  '/comparisons/crm-vs-boltcall',
  '/compare/boltcall-vs-podium',
  '/compare/boltcall-vs-gohighlevel',
  '/compare/boltcall-vs-birdeye',
  '/compare/boltcall-vs-emitrr',
  '/compare/boltcall-vs-calomation',
  '/compare/boltcall-vs-smith-ai',
  '/compare/boltcall-vs-ruby',
  '/compare/boltcall-vs-answering-legal',
  '/compare/boltcall-vs-lex-reception',
  '/compare/boltcall-vs-legalclerk',
  '/compare/boltcall-vs-lexidesk',
  '/compare/boltcall-vs-casegen',
  '/compare/smith-ai-alternatives',
  '/compare/boltcall-vs-abby-connect',
  '/compare/best-law-firm-answering-services',
  '/compare/boltcall-vs-goodcall',
  '/compare/boltcall-vs-callin',
  '/compare/boltcall-vs-lindy',
  '/compare/boltcall-vs-convin',
  '/compare/boltcall-vs-soundhound',
  '/compare/podium-alternatives',
  // Blog index
  '/blog',
  // Blog posts
  '/blog/the-new-reality-for-local-businesses',
  '/blog/why-speed-matters',
  '/blog/complete-guide-to-seo',
  '/blog/best-ai-receptionist-tools',
  '/blog/how-ai-receptionist-works',
  '/blog/what-is-ai-receptionist-guide',
  '/blog/is-ai-receptionist-worth-it',
  '/blog/how-to-make-ai-receptionist',
  '/blog/setup-instant-lead-reply',
  '/blog/how-to-schedule-text',
  '/blog/automatic-google-reviews',
  '/blog/benefits-of-outsourced-reception-services',
  '/blog/phone-call-scripts',
  '/blog/understanding-live-answering-service-costs',
  '/blog/tips-for-professional-telephone-etiquette',
  '/blog/answering-service-scheduling',
  '/blog/top-10-ai-receptionist-agencies',
  '/blog/create-gemini-gem-business-assistant',
  '/blog/5-signs-you-need-ai-receptionist',
  '/blog/speed-to-lead-local-business',
  '/blog/ai-vs-human-receptionist',
  '/blog/best-ai-receptionist-small-business',
  '/blog/ai-receptionist-for-law-firms',
  '/blog/speed-to-lead-for-law-firms',
  '/blog/best-after-hours-answering-service',
  '/blog/ai-chatbot-vs-live-chat-phone-comparison',
  '/blog/missed-calls-statistics-local-business-2026',
  '/blog/never-miss-a-call-after-business-hours',
  '/blog/ai-agent-for-small-business-24-7-call-answering',
  '/blog/ai-answering-service-small-business',
  // Industry FAQ blog posts
  '/blog/ai-receptionist-lawyer-faq',
  // Response-time / missed-call blog posts. These are live routes listed in
  // sitemap.xml but were never prerendered, so Netlify served them from the SPA
  // fallback instead of real HTML. Audited 2026-09-02.
  '/blog/commercial-cleaning-lead-response-time',
  '/blog/commercial-roofing-lead-response-time',
  '/blog/electrician-lead-response-time',
  '/blog/emergency-plumber-answering-service',
  '/blog/garage-door-lead-response-time',
  '/blog/home-service-lead-response-time',
  '/blog/hvac-answering-service',
  '/blog/hvac-lead-response-time',
  '/blog/lead-response-time-benchmark',
  '/blog/locksmith-lead-response-time',
  '/blog/missed-call-recovery-service',
  '/blog/missed-call-text-back-service',
  '/blog/missed-call-text-back-small-business',
  '/blog/pest-control-lead-response-time',
  '/blog/plumbing-lead-response-time',
  '/blog/roofing-missed-call-answering-service',
  '/blog/solar-lead-response-time',
  '/blog/speed-to-lead-for-plumbers',
  // Industry calculator tools
  '/tools/5-minute-response-playbook',
  '/tools/lawyer-intake-calculator',
  // Newsletter
  '/newsletter',
  // Legal
  '/privacy-policy',
  '/terms-of-service',
];

function parseMarkdownFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return {};

  const frontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    frontmatter[key] = value;
  }
  return frontmatter;
}

function publishedAeoBlogRoutes(contentDir = resolve(__dirname, '../src/content/aeo')) {
  if (!existsSync(contentDir)) return [];

  return readdirSync(contentDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.mdx?$/i.test(entry.name))
    .map((entry) => {
      const raw = readFileSync(resolve(contentDir, entry.name), 'utf-8');
      const frontmatter = parseMarkdownFrontmatter(raw);
      const slug = frontmatter.slug || entry.name.replace(/\.mdx?$/i, '');
      return {
        path: `/blog/${slug}`,
        status: frontmatter.status || 'draft',
      };
    })
    .filter((route) => route.status === 'published')
    .map((route) => route.path);
}

// Simple static file server
function startServer() {
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, `http://localhost:${port}`);
      let filePath = join(DIST, url.pathname);

      // Try exact file, then /index.html, then fall back to root index.html (SPA)
      for (const candidate of [filePath, join(filePath, 'index.html'), join(DIST, 'index.html')]) {
        try {
          await access(candidate);
          const content = await readFile(candidate);
          const ext = candidate.split('.').pop();
          const types = { html: 'text/html', js: 'application/javascript', css: 'text/css', json: 'application/json', png: 'image/png', svg: 'image/svg+xml', ico: 'image/x-icon', webmanifest: 'application/manifest+json' };
          res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
          res.end(content);
          return;
        } catch { continue; }
      }
      res.writeHead(404);
      res.end('Not found');
    });
    server.listen(port, () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        port = address.port;
      }
      resolve(server);
    });
  });
}

async function prerender() {
  const allRoutes = [...new Set([...ROUTES, ...publishedAeoBlogRoutes()])];
  const requestedRoutes = (process.env.PRERENDER_ROUTES || '')
    .split(',')
    .map((route) => route.trim())
    .filter(Boolean);
  const routesToRender = requestedRoutes.length > 0
    ? allRoutes.filter((route) => requestedRoutes.includes(route))
    : allRoutes;
  const missingRoutes = requestedRoutes.filter((route) => !allRoutes.includes(route));

  if (missingRoutes.length > 0) {
    console.error(`Unknown prerender route(s): ${missingRoutes.join(', ')}`);
    process.exit(1);
  }

  console.log(`Prerendering ${routesToRender.length} routes...\n`);

  // Snapshot the raw Vite shell BEFORE the '/' route overwrites dist/index.html
  // with prerendered homepage HTML. Netlify's SPA catch-all serves this file, so
  // without it every unmatched URL returned a byte-identical, indexable copy of
  // the homepage (soft 404). The shell is noindex: real pages are static files
  // that never hit the fallback, and the client-only routes that do (dashboard,
  // auth, setup) are all robots-disallowed anyway.
  try {
    const shell = await readFile(join(DIST, 'index.html'), 'utf-8');
    const fallbackPath = join(DIST, 'spa-fallback.html');
    // Only a raw Vite shell has an empty #root. If prerender is re-run without a
    // fresh `vite build`, dist/index.html is already the rendered homepage --
    // snapshotting that would recreate the homepage-clone bug this fixes.
    const isRawShell = /<div id="root">\s*<\/div>/.test(shell);

    if (isRawShell) {
      const noindexShell = shell
        .replace(/<meta[^>]+name="robots"[^>]*>/gi, '')
        .replace('</head>', '<meta name="robots" content="noindex, follow"></head>');
      await writeFile(fallbackPath, noindexShell);
      console.log('Wrote dist/spa-fallback.html (noindex SPA shell)');
    } else if (existsSync(fallbackPath)) {
      console.log('Keeping existing dist/spa-fallback.html (dist/index.html is already prerendered)');
    } else {
      console.error('dist/index.html is already prerendered and no spa-fallback.html exists. Run `vite build` first.');
      process.exit(1);
    }
  } catch (err) {
    console.error(`Could not write spa-fallback.html: ${err.message}`);
    process.exit(1);
  }


  const server = await startServer();
  // Resolve Chromium executable — use @sparticuz/chromium on CI, local Chrome otherwise
  let executablePath;
  if (process.env.NETLIFY || process.env.CI) {
    const chromium = await import('@sparticuz/chromium');
    executablePath = await chromium.default.executablePath();
    console.log(`Using @sparticuz/chromium: ${executablePath}`);
  } else {
    // Local dev — find system Chrome
    const { execSync } = await import('child_process');
    try {
      if (process.platform === 'win32') {
        const paths = [
          process.env['PROGRAMFILES'] + '\\Google\\Chrome\\Application\\chrome.exe',
          process.env['PROGRAMFILES(X86)'] + '\\Google\\Chrome\\Application\\chrome.exe',
          process.env['LOCALAPPDATA'] + '\\Google\\Chrome\\Application\\chrome.exe',
        ];
        const { existsSync } = await import('fs');
        executablePath = paths.find(p => existsSync(p));
      } else {
        executablePath = execSync('which chromium-browser || which chromium || which google-chrome-stable || which google-chrome', { encoding: 'utf8' }).trim();
      }
    } catch { /* fall through */ }
    if (!executablePath) {
      console.error('No Chrome/Chromium found locally. Install Chrome or run on Netlify CI.');
      process.exit(1);
    }
    console.log(`Using local Chrome: ${executablePath}`);
  }

  const launchOptions = {
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  };

  const browser = await puppeteer.launch(launchOptions);

  let success = 0;
  let failed = 0;
  const retryRoutes = [];

  for (const route of routesToRender) {
    try {
      const page = await browser.newPage();

      // Block heavy resources that don't affect HTML content
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const type = req.resourceType();
        if (['image', 'media', 'font'].includes(type)) {
          req.abort();
        } else {
          req.continue();
        }
      });

      // Force English locale so prerendered pages always get lang="en"
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'language', { get: () => 'en' });
        Object.defineProperty(navigator, 'languages', { get: () => ['en'] });
        localStorage.setItem('i18nextLng', 'en');
      });

      await page.goto(`http://localhost:${port}${route}`, {
        waitUntil: 'networkidle0',
        timeout: 15000,
      });

      // Wait for React to render content
      await page.waitForSelector('#root > *', { timeout: 10000 });

      // Ensure lang="en" and correct og:url/canonical in prerendered output
      await page.evaluate((r) => {
        document.documentElement.lang = 'en';
        document.documentElement.dir = 'ltr';
        const canonUrl = 'https://boltcall.org' + (r === '/' ? '/' : r.replace(/\/?$/, '/'));
        const canonical = document.querySelector('link[rel="canonical"]');
        if (canonical) canonical.href = canonUrl;
        const ogUrl = document.querySelector('meta[property="og:url"]');
        if (ogUrl) ogUrl.setAttribute('content', canonUrl);
      }, route);

      // Get the full rendered HTML
      const html = await page.content();

      // Determine output path
      const outDir = route === '/'
        ? DIST
        : join(DIST, ...route.split('/').filter(Boolean));

      await mkdir(outDir, { recursive: true });
      await writeFile(join(outDir, 'index.html'), html);

      success++;
      process.stdout.write(`  [${success + failed}/${routesToRender.length}] ${route}\r`);

      await page.close();
    } catch (err) {
      failed++;
      process.stdout.write(`  FAIL: ${route} — ${err.message}\n`);
      retryRoutes.push(route);
    }
  }

  await browser.close();

  // Retry any failed routes with a fresh browser instance
  if (retryRoutes.length > 0) {
    process.stdout.write(`\nRetrying ${retryRoutes.length} failed routes with fresh browser...\n`);
    const retryBrowser = await puppeteer.launch(launchOptions);
    for (const route of retryRoutes) {
      try {
        const page = await retryBrowser.newPage();
        await page.setRequestInterception(true);
        page.on('request', (req) => {
          const type = req.resourceType();
          if (['image', 'media', 'font'].includes(type)) req.abort();
          else req.continue();
        });
        await page.evaluateOnNewDocument(() => {
          Object.defineProperty(navigator, 'language', { get: () => 'en' });
          Object.defineProperty(navigator, 'languages', { get: () => ['en'] });
          localStorage.setItem('i18nextLng', 'en');
        });
        await page.goto(`http://localhost:${port}${route}`, { waitUntil: 'networkidle0', timeout: 20000 });
        await page.waitForSelector('#root > *', { timeout: 15000 });
        await page.evaluate((r) => {
          document.documentElement.lang = 'en';
          document.documentElement.dir = 'ltr';
          const canonUrl = 'https://boltcall.org' + (r === '/' ? '/' : r.replace(/\/?$/, '/'));
          const canonical = document.querySelector('link[rel="canonical"]');
          if (canonical) canonical.href = canonUrl;
          const ogUrl = document.querySelector('meta[property="og:url"]');
          if (ogUrl) ogUrl.setAttribute('content', canonUrl);
        }, route);
        const html = await page.content();
        const outDir = route === '/' ? DIST : join(DIST, ...route.split('/').filter(Boolean));
        await mkdir(outDir, { recursive: true });
        await writeFile(join(outDir, 'index.html'), html);
        failed--;
        success++;
        process.stdout.write(`  RETRY OK: ${route}\n`);
        await page.close();
      } catch (err) {
        process.stdout.write(`  RETRY FAIL: ${route} — ${err.message}\n`);
      }
    }
    await retryBrowser.close();
  }

  server.close();

  console.log(`\nPrerender complete: ${success} success, ${failed} failed out of ${routesToRender.length} routes.`);

  // Don't fail the build for a few broken pages — log them and continue
  if (failed > 0 && failed > routesToRender.length * 0.2) {
    console.error('Too many failures (>20%). Failing build.');
    process.exit(1);
  }
}

prerender();
