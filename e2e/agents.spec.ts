import { expect, test } from '@playwright/test';

import { SITE_URL } from './helpers';

const SEARCH = '/agent-search';

test.describe('Search for Agents', () => {
  test('every page tells agents where the search endpoint is', async ({ request }) => {
    for (const path of ['/', '/privacy']) {
      const html = await (await request.get(path)).text();
      expect(html, path).toContain('<meta name="agent:instructions"');
      expect(html, path).toContain(`<meta name="agent:endpoint" content="${SITE_URL}/agent-search?q={query}"`);
      expect(html, path).toContain('<meta name="agent:method" content="GET"');
      expect(html, path).toContain('<meta name="agent:documentation"');
    }
  });

  test('a search returns the matching passages as Markdown', async ({ request }) => {
    const response = await request.get(`${SEARCH}?q=${encodeURIComponent('what does a demo report store')}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('text/markdown; charset=utf-8');
    expect(response.headers()['x-robots-tag']).toBe('noindex');

    const body = await response.text();
    expect(body.startsWith('---\nagent:\n')).toBe(true);
    expect(body).toContain('## 1. What a demo report stores');
    expect(body).toContain(`Source: ${SITE_URL}/privacy`);
    expect(body).toMatch(/Relevance: [01]\.\d{3}/);
  });

  test('the QUERY method and POST work with a plain-text question', async ({ request }) => {
    for (const method of ['QUERY', 'POST']) {
      const response = await request.fetch(SEARCH, {
        method,
        headers: { 'content-type': 'text/plain' },
        data: 'staff dashboard',
      });
      expect(response.status(), method).toBe(200);
      expect(await response.text(), method).toContain('Staff dashboard');
    }
  });

  test('the standard address is a second door to the same search, and answers from this site only', async ({
    request,
  }) => {
    for (const path of [SEARCH, '/.well-known/search']) {
      const response = await request.get(`${path}?q=${encodeURIComponent('resident report photo')}`);
      expect(response.status(), path).toBe(200);
      const sources = [...(await response.text()).matchAll(/^Source: (\S+)/gm)].map((match) => match[1]);
      expect(sources.length, path).toBeGreaterThan(0);
      // Every result is a page of this site: never another site's content.
      for (const source of sources) expect(source.startsWith(SITE_URL), path).toBe(true);
    }
  });

  test('called without a question, it explains how to use it', async ({ request }) => {
    const body = await (await request.get(SEARCH)).text();
    expect(body).toContain('# Search CivicLens');
  });

  test("it never repeats the caller's words", async ({ request }) => {
    const body = await (
      await request.get(`${SEARCH}?q=${encodeURIComponent('zzqxprobe <img src=x onerror=alert(1)>')}`)
    ).text();
    expect(body).not.toContain('zzqxprobe');
    expect(body).not.toContain('onerror');
  });

  test('it searches the published text only, never the reports', async ({ request }) => {
    const body = await (await request.get(`${SEARCH}?q=${encodeURIComponent('pothole bus stop')}`)).text();
    expect(body).not.toContain('/admin');
  });
});

test.describe('Markdown for agents', () => {
  test('a page is served as Markdown when an agent asks for it', async ({ request }) => {
    const response = await request.get('/privacy', { headers: { accept: 'text/markdown' } });
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('text/markdown; charset=utf-8');
    expect(response.headers().link).toBe(`<${SITE_URL}/privacy>; rel="canonical"`);
    expect(response.headers().vary).toContain('Accept');

    const body = await response.text();
    expect(body.startsWith('---\nagent:\n')).toBe(true);
    expect(body).toContain('# Privacy');
  });

  test('a browser asking for HTML still gets HTML', async ({ request }) => {
    const response = await request.get('/privacy', { headers: { accept: 'text/html' } });
    expect(response.headers()['content-type']).toContain('text/html');
    // Both versions say the answer depends on what was asked for, so a cache keeps them apart.
    expect(response.headers().vary).toContain('Accept');
  });

  test('the Markdown twins are reachable directly', async ({ request }) => {
    for (const path of ['/index.md', '/privacy.md']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()['content-type'], path).toBe('text/markdown; charset=utf-8');
    }
  });
});
