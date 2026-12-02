// Checks the deployed site from outside: pages, headers, the staff-only
// addresses and the search for agents.
//
//   node e2e/tools/live-smoke.mjs [base URL]
//
// It only reads. It sends no report and tries no sign-in: the bot check turns
// scripts away by design, so those two are checked by a person in a browser.
const base = (process.argv[2] ?? 'https://civiclens.codingliquids.com').replace(/\/+$/, '');
const hostname = new URL(base).hostname;

const results = [];

async function check(name, run) {
  try {
    await run();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({ name, ok: false, why: error instanceof Error ? error.message : String(error) });
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

const get = (path, init = {}) =>
  fetch(`${base}${path}`, { redirect: 'manual', ...init, headers: { 'user-agent': 'live-smoke', ...init.headers } });

await check('home page is served by the new site', async () => {
  const response = await get('/');
  const html = await response.text();
  expect(response.status === 200, `status ${response.status}`);
  expect(html.includes('Send Report to Civic Team'), 'the report form is missing');
  expect(/<title>[^<]+<\/title>/.test(html), 'the title is missing');
  expect(html.includes('CivicLens'), 'the site name is missing');
  expect((response.headers.get('content-security-policy') ?? '').includes("frame-ancestors 'none'"), 'no CSP');
});

await check('security headers', async () => {
  for (const path of ['/', '/privacy', '/login']) {
    const headers = (await get(path)).headers;
    expect((headers.get('strict-transport-security') ?? '').includes('max-age='), `${path}: no HSTS`);
    expect(headers.get('x-content-type-options') === 'nosniff', `${path}: no nosniff`);
    expect(headers.get('x-frame-options') === 'DENY', `${path}: no X-Frame-Options`);
    expect(Boolean(headers.get('referrer-policy')), `${path}: no Referrer-Policy`);
  }
});

await check('visitors get no cookie', async () => {
  for (const path of ['/', '/privacy', '/login']) {
    expect((await get(path)).headers.get('set-cookie') === null, `${path} set a cookie`);
  }
});

await check('privacy page', async () => {
  const response = await get('/privacy');
  expect(response.status === 200, `status ${response.status}`);
  expect((await response.text()).includes('What a demo report stores'), 'text missing');
});

await check('unknown address answers 404', async () => {
  expect((await get('/no-such-page')).status === 404, 'not a 404');
});

await check('the dashboard sends a stranger to the sign-in page', async () => {
  for (const cookie of [undefined, '__Host-civiclens_session=true', `__Host-civiclens_session=${'A'.repeat(43)}`]) {
    const response = await get('/admin', cookie ? { headers: { cookie } } : {});
    expect(response.status >= 300 && response.status < 400, `status ${response.status}`);
    expect(new URL(response.headers.get('location'), base).pathname === '/login', 'not sent to /login');
    expect(!(await response.text()).includes('Reported Issues'), 'the dashboard leaked');
  }
});

await check('photo addresses answer "not found" to a stranger', async () => {
  for (const path of ['/admin/photos/0b5f7f0e-58c1-4d0e-9a43-0a4b7f1d2c3e', '/admin/photos/x']) {
    expect((await get(path)).status === 404, `${path} was not a 404`);
  }
});

await check('robots.txt, sitemap and llms.txt', async () => {
  const robots = await (await get('/robots.txt')).text();
  expect(robots.includes(`Sitemap: ${base}/sitemap.xml`), 'robots.txt has no sitemap line');
  expect(robots.includes('Disallow: /admin'), 'robots.txt does not keep /admin out');
  expect((await (await get('/sitemap.xml')).text()).includes(`<loc>${base}/privacy</loc>`), 'sitemap is incomplete');
  expect((await (await get('/llms.txt')).text()).startsWith('# CivicLens'), 'llms.txt is wrong');
});

await check('search for agents answers from this site only', async () => {
  for (const path of ['/agent-search', '/.well-known/search']) {
    const response = await get(`${path}?q=${encodeURIComponent('staff dashboard')}`);
    const body = await response.text();
    expect(response.status === 200, `${path}: status ${response.status}`);
    expect((response.headers.get('content-type') ?? '').startsWith('text/markdown'), `${path}: not Markdown`);
    const sources = [...body.matchAll(/^Source: (\S+)/gm)].map((match) => match[1]);
    expect(sources.length > 0, `${path}: no results`);
    expect(sources.every((source) => source.startsWith(base)), `${path}: a result from another site`);
  }
});

await check('Markdown versions of the pages', async () => {
  const twin = await get('/', { headers: { accept: 'text/markdown' } });
  expect((twin.headers.get('content-type') ?? '').startsWith('text/markdown'), 'no Markdown for /');
  expect((await (await get('/privacy.md')).text()).includes('# Privacy'), 'privacy.md is wrong');
});

await check('the pages name no email address and no other site of the parent domain', async () => {
  // The parent domain's name, written together or as separate words.
  const parentName = new RegExp(hostname.split('.')[1].split('').join('\\s?'), 'i');
  for (const path of ['/', '/privacy', '/login', '/llms.txt', '/index.md', '/privacy.md']) {
    const text = (await (await get(path)).text()).split(hostname).join('');
    expect(!parentName.test(text), `${path} names the parent domain`);
    expect(!/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text), `${path} holds an email address`);
  }
});

for (const result of results) {
  console.log(`${result.ok ? 'ok  ' : 'FAIL'}  ${result.name}${result.ok ? '' : `: ${result.why}`}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed against ${base}`);
process.exit(failed === 0 ? 0 : 1);
