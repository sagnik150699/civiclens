import { expect, test } from '@playwright/test';

import { SITE_URL } from './helpers';

const HOSTNAME = new URL(SITE_URL).hostname;

test.describe('public pages', () => {
  for (const path of ['/', '/privacy']) {
    test(`${path} is a complete HTML page`, async ({ request }) => {
      const response = await request.get(path);
      expect(response.status()).toBe(200);
      expect(response.headers()['content-type']).toContain('text/html');

      const html = await response.text();
      expect(html).toMatch(/<title>[^<]+<\/title>/);
      expect(html).toMatch(/<meta name="description" content="[^"]{50,}"/);
      expect(html).toContain('rel="canonical"');
      expect(html).toMatch(/<html[^>]*lang="en"/);
    });
  }

  test('the home page shows the report form and the product text without scripts', async ({ request }) => {
    const html = await (await request.get('/')).text();
    expect(html).toContain('Try the reporting experience');
    expect(html).toContain('Send Report to Civic Team');
    expect(html).toContain('Who is CivicLens for?');
    expect(html).toContain('application/ld+json');
  });

  test('an address that does not exist answers 404 with a real page', async ({ request }) => {
    for (const path of ['/no-such-page', '/no/such/page', '/privacy/extra', '/admin/extra']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(await response.text(), path).toContain('Not Found');
    }
  });

  test('every page is sent with the security headers', async ({ request }) => {
    for (const path of ['/', '/privacy', '/login']) {
      const headers = (await request.get(path)).headers();
      expect(headers['strict-transport-security'], path).toContain('max-age=63072000');
      expect(headers['x-content-type-options'], path).toBe('nosniff');
      expect(headers['x-frame-options'], path).toBe('DENY');
      expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
      expect(headers['permissions-policy'], path).toContain('geolocation=(self)');

      const csp = headers['content-security-policy'];
      expect(csp, path).toContain("default-src 'self'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(csp, path).toContain("object-src 'none'");
      expect(csp, path).toContain("form-action 'self'");
    }
  });

  test('crawlers get plain pages: no bot check script and no tracking in the HTML', async ({ request }) => {
    for (const path of ['/', '/privacy']) {
      const html = await (await request.get(path)).text();
      expect(html, path).not.toContain('turnstile/v0/api.js');
      expect(html, path).not.toContain('googletagmanager');
      expect(html, path).not.toContain('firebase');
    }
  });

  test('the pages name no email address, and their parent domain only as part of their own address', async ({
    request,
  }) => {
    // The parent domain's name, written together or as separate words.
    const parentName = new RegExp(HOSTNAME.split('.')[1].split('').join('\\s?'), 'i');
    for (const path of ['/', '/privacy', '/login', '/llms.txt', '/index.md', '/privacy.md', '/manifest.webmanifest']) {
      const text = (await (await request.get(path)).text()).split(HOSTNAME).join('');
      expect(text, path).not.toMatch(parentName);
      expect(text, path).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/);
    }
  });

  test('visitors get no cookie', async ({ request }) => {
    for (const path of ['/', '/privacy', '/login']) {
      expect((await request.get(path)).headers()['set-cookie'], path).toBeUndefined();
    }
  });

  test('robots.txt allows crawling, keeps the staff pages out and points to the sitemap', async ({ request }) => {
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toMatch(/Allow: \//);
    expect(robots).toContain('Disallow: /admin');
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
  });

  test('sitemap lists the home page and the privacy page', async ({ request }) => {
    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap.match(/<url>/g)).toHaveLength(2);
    expect(sitemap).toContain(`<loc>${SITE_URL}/</loc>`);
    expect(sitemap).toContain(`<loc>${SITE_URL}/privacy</loc>`);
  });

  test('llms.txt, the manifest and the social image are served', async ({ request }) => {
    const llms = await request.get('/llms.txt');
    expect(llms.status()).toBe(200);
    expect(await llms.text()).toContain('# CivicLens');

    expect((await request.get('/manifest.webmanifest')).status()).toBe(200);

    const image = await request.get('/og-card.svg');
    expect(image.status()).toBe(200);
    expect(image.headers()['content-type']).toContain('image/svg+xml');
  });
});

test.describe('staff pages, seen by a stranger', () => {
  test('the dashboard sends a stranger to the sign-in page and shows no report', async ({ request }) => {
    const response = await request.get('/admin', { maxRedirects: 0 });
    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(response.status()).toBeLessThan(400);
    expect(new URL(response.headers().location, 'http://localhost').pathname).toBe('/login');
    expect(await response.text()).not.toContain('Reported Issues');
  });

  test('a made-up session cookie is no better', async ({ request }) => {
    for (const cookie of ['true', 'A'.repeat(43), 'admin']) {
      const response = await request.get('/admin', {
        maxRedirects: 0,
        headers: { cookie: `__Host-civiclens_session=${cookie}` },
      });
      expect(response.status(), cookie).toBeGreaterThanOrEqual(300);
      expect(response.status(), cookie).toBeLessThan(400);
    }
  });

  test('a photo address answers "not found", whatever is asked for', async ({ request }) => {
    for (const path of [
      '/admin/photos/0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e',
      '/admin/photos/not-an-id',
      '/admin/photos/..%2F..%2Fetc%2Fpasswd',
    ]) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
    }
  });

  test('the sign-in page is a plain form', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Login', exact: true })).toBeVisible();
    await expect(page.locator('#password')).toHaveAttribute('type', 'password');
  });
});
