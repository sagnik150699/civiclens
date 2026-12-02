import { expect, test } from '@playwright/test';

import { PHOTO_REPORT, PLAIN_REPORT, fillReport, openApp, pngPhoto, sendReport } from './helpers';

/**
 * The public report form in a real browser. The reports stored here are the
 * ones the staff tests (staff.spec.ts) find in the dashboard afterwards.
 */

test.describe.configure({ mode: 'serial' });

test.describe('sending a report', () => {
  test('a resident sends a report and is told it arrived', async ({ page }) => {
    await openApp(page);
    await fillReport(page, {
      category: 'Streetlight Out',
      description: PLAIN_REPORT,
      address: 'Corner of First Street and Main Street',
      pin: { lat: '22.5726', lng: '88.3639' },
    });

    const answer = await sendReport(page);
    expect(answer.title).toBe('Success!');
    expect(answer.text).toContain('Issue reported successfully');

    // The form is ready for the next report.
    await expect(page.locator('#description')).toHaveValue('');
    await expect(page.locator('#address')).toHaveValue('');
  });

  test('a report with a photo is accepted', async ({ page }) => {
    await openApp(page);
    await fillReport(page, {
      description: PHOTO_REPORT,
      address: '48 Harbour Road',
      photo: { name: 'IMG_2041.png', mimeType: 'image/png', buffer: pngPhoto(640, 480) },
    });

    const answer = await sendReport(page);
    expect(answer.title).toBe('Success!');
    expect(answer.text).toContain('Issue reported successfully');
  });

  test('the server says what is wrong with a report it will not take', async ({ page }) => {
    await openApp(page);
    await fillReport(page, { description: 'Too short', address: '1 Short Lane' });

    const answer = await sendReport(page);
    expect(answer.title).toBe('Submission Error');
    expect(answer.text).toContain('Please provide a more detailed description.');
  });

  test('a file that only claims to be a photo is refused', async ({ page }) => {
    await openApp(page);
    await fillReport(page, {
      description: 'A report whose attachment is a web page with a picture name.',
      address: '2 Example Avenue',
      photo: {
        name: 'photo.png',
        mimeType: 'image/png',
        buffer: Buffer.from('<!doctype html><script>alert(1)</script>'),
      },
    });

    const answer = await sendReport(page);
    expect(answer.title).toBe('Submission Error');
    expect(answer.text).toContain('Only .jpg, .jpeg, .png and .webp photos are supported.');
  });

  test('"Use my location" fills in the address and the pin', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 22.5726, longitude: 88.3639 });
    await openApp(page);

    await page.getByRole('button', { name: 'Use my location' }).click();
    await expect(page.locator('#address')).toHaveValue('1 Test Square, Testville');
    await expect(page.locator('#lat-display')).toHaveValue('22.5726');
    await expect(page.locator('#lng-display')).toHaveValue('88.3639');
  });

  test('the form links to the privacy page', async ({ page }) => {
    await openApp(page);
    await page.locator('form').getByRole('link', { name: 'Privacy' }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { name: 'What a demo report stores' })).toBeVisible();
  });
});
