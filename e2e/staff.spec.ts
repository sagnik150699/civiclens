import { expect, test } from '@playwright/test';

import { PHOTO_REPORT, PLAIN_REPORT, reportRow, signIn, STAFF, toast, waitForApp } from './helpers';

/**
 * Staff sign-in and the dashboard in a real browser, working on the reports
 * report.spec.ts stored.
 */
const SESSION_COOKIE = '__Host-civiclens_session';

test.describe.configure({ mode: 'serial' });

test.describe('signing in', () => {
  test('a wrong password is refused with a plain message', async ({ page }) => {
    await page.goto('/login');
    await waitForApp(page);
    await page.locator('#username').fill(STAFF.username);
    await page.locator('#password').fill('not-the-password');
    await page.getByRole('button', { name: 'Login', exact: true }).click();

    await expect(toast(page, 'Invalid username or password.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.context().cookies()).find((cookie) => cookie.name === SESSION_COOKIE)).toBeUndefined();
  });

  test('staff sign in and get a session cookie scripts cannot read', async ({ page }) => {
    await signIn(page);

    const cookie = (await page.context().cookies()).find((item) => item.name === SESSION_COOKIE);
    expect(cookie).toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await page.evaluate(() => document.cookie)).not.toContain('civiclens_session');
  });

  test('signed-in staff who open the sign-in page are taken to the dashboard', async ({ page }) => {
    await signIn(page);
    await page.goto('/login');
    await expect(page).toHaveURL(/\/admin$/);
  });
});

test.describe('the dashboard', () => {
  test('lists the reports residents sent', async ({ page }) => {
    await signIn(page);

    await expect(reportRow(page, PLAIN_REPORT)).toContainText('Streetlight Out');
    await expect(reportRow(page, PLAIN_REPORT)).toContainText('Corner of First Street and Main Street');
    await expect(reportRow(page, PLAIN_REPORT)).toContainText('Submitted');
    await expect(reportRow(page, PHOTO_REPORT)).toContainText('Pothole');
    await expect(reportRow(page, PHOTO_REPORT)).toContainText('Awaiting review');
  });

  test('shows a report photo to staff, and to nobody else', async ({ page, playwright, baseURL }) => {
    await signIn(page);

    const photo = reportRow(page, PHOTO_REPORT).getByRole('img', { name: 'Issue photo' });
    await expect(photo).toBeVisible();
    const address = await photo.getAttribute('src');
    expect(address).toMatch(/^\/admin\/photos\/[0-9a-f-]{36}$/);
    // The browser really drew it.
    await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);

    const asStaff = await page.request.get(address!);
    expect(asStaff.status()).toBe(200);
    expect(asStaff.headers()).toMatchObject({
      // The browser made the PNG smaller and saved it as a JPEG before sending.
      'content-type': 'image/jpeg',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
    });
    // The picture's own policy, not the looser one the pages get.
    expect(asStaff.headers()['content-security-policy']).toBe("default-src 'none'; frame-ancestors 'none'; sandbox");
    expect((await asStaff.body()).subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));

    const stranger = await playwright.request.newContext({ baseURL });
    expect((await stranger.get(address!)).status()).toBe(404);
    await stranger.dispose();
  });

  test('staff set a status from the row menu', async ({ page }) => {
    await signIn(page);
    const row = reportRow(page, PLAIN_REPORT);

    await row.getByRole('button', { name: 'Toggle menu' }).click();
    await page.getByRole('menuitem', { name: 'Acknowledge', exact: true }).click();

    await expect(toast(page, 'Status updated to Acknowledged.')).toBeVisible();
    await expect(row).toContainText('Acknowledged');

    await page.reload();
    await expect(reportRow(page, PLAIN_REPORT)).toContainText('Acknowledged');
  });

  test('staff edit the note, the priority and the pin of a report', async ({ page }) => {
    await page.route(/^https:\/\/([a-z]\.)?tile\.openstreetmap\.org\//, (route) => route.abort());
    await signIn(page);

    await reportRow(page, PLAIN_REPORT).getByRole('button', { name: 'Edit' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Edit report' })).toBeVisible();

    await dialog.getByLabel('Internal note').fill('Crew booked for Friday morning');
    await dialog.getByLabel('Priority').click();
    await page.getByRole('option', { name: 'High', exact: true }).click();
    await dialog.getByLabel('Latitude').fill('12.9716');
    await dialog.getByLabel('Longitude').fill('77.5946');
    await dialog.getByRole('button', { name: 'Save changes' }).click();

    await expect(toast(page, 'Issue details updated.')).toBeVisible();
    await expect(dialog).toBeHidden();

    await page.reload();
    const row = reportRow(page, PLAIN_REPORT);
    await expect(row).toContainText('Crew booked for Friday morning');
    await expect(row).toContainText('High');
  });

  test('the filters narrow the list', async ({ page }) => {
    await signIn(page);
    await expect(reportRow(page, PHOTO_REPORT)).toBeVisible();

    await page.getByRole('combobox').filter({ hasText: 'All Priorities' }).click();
    await page.getByRole('option', { name: 'High', exact: true }).click();

    await expect(reportRow(page, PLAIN_REPORT)).toBeVisible();
    await expect(reportRow(page, PHOTO_REPORT)).toHaveCount(0);
  });

  test('staff delete a report, and its photo goes with it', async ({ page }) => {
    await signIn(page);
    const row = reportRow(page, PHOTO_REPORT);
    const address = await row.getByRole('img', { name: 'Issue photo' }).getAttribute('src');

    await row.getByRole('button', { name: 'Toggle menu' }).click();
    await page.getByRole('menuitem', { name: 'Delete report' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('This cannot be undone.');
    await confirm.getByRole('button', { name: 'Delete report' }).click();

    await expect(toast(page, 'Report deleted.')).toBeVisible();
    await expect(reportRow(page, PHOTO_REPORT)).toHaveCount(0);
    expect((await page.request.get(address!)).status()).toBe(404);

    await page.reload();
    await expect(reportRow(page, PHOTO_REPORT)).toHaveCount(0);
    await expect(reportRow(page, PLAIN_REPORT)).toBeVisible();
  });
});

test.describe('signing out', () => {
  test('ends the session on the server, so a copied cookie is worth nothing', async ({ page, playwright, baseURL }) => {
    await signIn(page);
    const cookie = (await page.context().cookies()).find((item) => item.name === SESSION_COOKIE);

    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.context().cookies()).find((item) => item.name === SESSION_COOKIE)).toBeUndefined();

    await page.goto('/admin');
    await expect(page).toHaveURL(/\/login$/);

    const copied = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { cookie: `${SESSION_COOKIE}=${cookie!.value}` },
    });
    const response = await copied.get('/admin', { maxRedirects: 0 });
    expect(response.status()).toBeGreaterThanOrEqual(300);
    expect(response.status()).toBeLessThan(400);
    await copied.dispose();
  });
});
