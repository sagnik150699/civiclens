import { expect, test } from '@playwright/test';

import { fillReport, openApp, sendReport, STAFF, waitForApp } from './helpers';

/**
 * The limits a visitor meets. Runs last: it uses up the day's reports and the
 * sign-in tries of the one address the whole suite comes from.
 */
test.describe.configure({ mode: 'serial' });

test('one visitor can send only so many reports a day', async ({ page }) => {
  await openApp(page);

  let accepted = 0;
  let refusal = '';
  for (let attempt = 0; attempt < 8 && !refusal; attempt += 1) {
    await fillReport(page, {
      description: `Overflowing bin next to the park entrance, report number ${attempt + 1}.`,
      address: '7 Park Lane',
      category: 'Trash Overflow',
    });
    const answer = await sendReport(page);
    if (answer.title === 'Success!') accepted += 1;
    else refusal = answer.text;
  }

  expect(refusal).toContain("You have reached today's limit for demo reports.");
  // Earlier specs already sent some of the day's reports from this address.
  expect(accepted).toBeGreaterThan(0);
  expect(accepted).toBeLessThanOrEqual(5);
});

test('wrong sign-ins soon lock the sign-in, even for the right password', async ({ page }) => {
  const attempt = async (password: string): Promise<string> => {
    await page.goto('/login');
    await waitForApp(page);
    await page.locator('#username').fill(STAFF.username);
    await page.locator('#password').fill(password);
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    const message = page.getByText(/Invalid username or password\.|Too many sign-in attempts\./).first();
    await expect(message).toBeVisible();
    return (await message.textContent()) ?? '';
  };

  let wrongTries = 0;
  let answer = '';
  while (wrongTries < 8 && !answer.includes('Too many sign-in attempts')) {
    answer = await attempt(`wrong-password-${wrongTries}`);
    wrongTries += 1;
  }
  expect(answer).toContain('Too many sign-in attempts');
  expect(wrongTries).toBeLessThanOrEqual(6);

  expect(await attempt(STAFF.password)).toContain('Too many sign-in attempts');
  await expect(page).toHaveURL(/\/login$/);
});
