import { deflateSync } from 'node:zlib';

import { expect, type Page } from '@playwright/test';

/** The made-up staff account of the "e2e" mode (see cloudflare.config.ts). */
export const STAFF = { username: 'e2e-staff', password: 'e2e-not-a-real-password' } as const;

export const SITE_URL = 'https://civiclens.codingliquids.com';

/** The two reports report.spec.ts stores and staff.spec.ts then works on. */
export const PLAIN_REPORT = 'Streetlight has been out for a week at the corner near the school gate.';
export const PHOTO_REPORT = 'Deep pothole in the left lane, right before the bus stop shelter.';

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A real PNG picture of one colour, as a phone or a file picker would hand over. */
export function pngPhoto(width = 96, height = 64, [red, green, blue] = [200, 60, 60]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([red, green, blue], 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Opens a page with the outside services it would call (map pictures, address
 * lookup) answered locally, so a run touches nothing but the local site.
 */
export async function openApp(page: Page, path = '/'): Promise<void> {
  await page.route('https://nominatim.openstreetmap.org/**', (route) =>
    route.fulfill({ json: { display_name: '1 Test Square, Testville' } })
  );
  await page.route(/^https:\/\/([a-z]\.)?tile\.openstreetmap\.org\//, (route) =>
    route.fulfill({ contentType: 'image/png', body: pngPhoto(1, 1, [230, 230, 230]) })
  );
  await page.goto(path);
  await waitForApp(page);
}

/**
 * Waits until React has taken over the server-rendered page. Typing into a
 * field before that point is lost when the page hydrates.
 */
export async function waitForApp(page: Page): Promise<void> {
  // Not the hidden fields a form with a server action starts with: React never
  // takes those over, so they say nothing about the rest of the page.
  await expect(page.locator(FIRST_FIELD).first()).toBeVisible();
  await page.waitForFunction((selector) => {
    const field = document.querySelector(selector);
    return Boolean(field) && Object.keys(field as object).some((key) => key.startsWith('__reactProps$'));
  }, FIRST_FIELD);
}

const FIRST_FIELD = 'form input:not([type="hidden"]), form textarea';

export type ReportInput = {
  category?: string;
  description: string;
  address: string;
  photo?: { name: string; mimeType: string; buffer: Buffer };
  pin?: { lat: string; lng: string };
};

/** Fills the public report form. */
export async function fillReport(page: Page, report: ReportInput): Promise<void> {
  await page.locator('#category').click();
  await page.getByRole('option', { name: report.category ?? 'Pothole', exact: true }).click();
  await page.locator('#description').fill(report.description);
  await page.locator('#address').fill(report.address);
  if (report.pin) {
    await page.locator('#lat-display').fill(report.pin.lat);
    await page.locator('#lng-display').fill(report.pin.lng);
  }
  if (report.photo) await page.locator('#photo').setInputFiles(report.photo);
}

/** Sends the form and returns the title and text of the dialog that answers it. */
export async function sendReport(page: Page): Promise<{ title: string; text: string }> {
  await page.getByRole('button', { name: /Send Report to Civic Team/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const title = (await dialog.getByRole('heading').textContent()) ?? '';
  const text = (await dialog.locator('p').first().textContent()) ?? '';
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  return { title, text };
}

/** Signs in through the sign-in page and lands on the dashboard. */
export async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await waitForApp(page);
  await page.locator('#username').fill(STAFF.username);
  await page.locator('#password').fill(STAFF.password);
  await page.getByRole('button', { name: 'Login', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Admin Dashboard' })).toBeVisible();
}

/** The dashboard row of the report with this description. */
export function reportRow(page: Page, description: string) {
  return page.getByRole('row').filter({ hasText: description });
}

/**
 * The pop-up message that answers a staff action. Matched by its exact text:
 * the page also announces it to screen readers in a second, hidden element.
 */
export function toast(page: Page, text: string) {
  return page.getByText(text, { exact: true });
}
