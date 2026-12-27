import { defineConfig, devices } from '@playwright/test';
import { sessionFile } from './src/tests/support/browser-session.js';

const PORT = 8787;

export default defineConfig({
  testDir: 'src/tests',
  testMatch: ['acceptance/**/*.spec.js', 'e2e/**/*.spec.js'],
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'dot',
  retries: 0,
  globalSetup: './src/tests/support/browser-session.js',
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'en-US',
    // Страницы открываются от имени админа: ему доступны и чат, и админка.
    storageState: sessionFile('admin'),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `node scripts/local-server.js --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
