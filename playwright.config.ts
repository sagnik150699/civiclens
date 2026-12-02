import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: a real browser against the site running locally in the
 * Workers runtime, in "e2e" mode. In that mode the staff sign-in uses made-up
 * details and the bot check is off, so a run needs no secrets. The local
 * database and photo storage start empty on every run.
 */
const SITE_PORT = 9143;

export default defineConfig({
  testDir: './e2e',
  // One worker: the specs share one local database (reports, daily limits).
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${SITE_PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'site',
      testMatch: /(pages|agents)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'reports',
      testMatch: /(report|staff)\.spec\.ts/,
      dependencies: ['site'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Runs last: it uses up the day's reports and the sign-in tries.
      name: 'limits',
      testMatch: /limits\.spec\.ts/,
      dependencies: ['reports'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: `npx vite dev --mode e2e --port ${SITE_PORT} --strictPort`,
      url: `http://localhost:${SITE_PORT}/robots.txt`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
