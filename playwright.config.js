import { defineConfig, devices } from '@playwright/test';

const PORT = 8787;

export default defineConfig({
  testDir: 'src/tests',
  testMatch: ['acceptance/**/*.spec.js', 'e2e/**/*.spec.js'],
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'dot',
  retries: 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'en-US',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `npx wrangler dev --config src/workers/simplegram/wrangler.toml --local --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
