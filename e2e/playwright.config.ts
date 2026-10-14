import { defineConfig, devices } from '@playwright/test';

/** Needs the app with the demo seed: `docker compose up -d --build`. */
export default defineConfig({
  testDir: 'tests',
  forbidOnly: Boolean(process.env.CI),
  // They share one database, and one of them changes it.
  workers: 1,
  reporter: process.env.CI ? [['github'], ['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.WEB_ORIGIN ?? 'http://localhost:5180',
    trace: 'retain-on-failure',
  },
});
