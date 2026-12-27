import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

export default defineConfig({
  plugins: [
    cloudflareTest({
      // Тесты не обращаются к аккаунту Cloudflare: Workers AI в них подменяется заглушкой (TEST-05).
      remoteBindings: false,
      wrangler: { configPath: './src/workers/simplegram/wrangler.toml' },
      // На сайте это секреты (SEC-01); здесь — значения для подставных пользователей и Google.
      miniflare: {
        bindings: {
          ADMIN_EMAILS: 'boss@example.com, Admin@Example.com',
          CHECK_TOKEN: 'test-check-key',
          GOOGLE_CLIENT_ID: 'test-client',
          GOOGLE_CLIENT_SECRET: 'test-client-value',
        },
      },
    }),
  ],
  test: {
    include: ['src/**/*.test.js'],
  },
});
