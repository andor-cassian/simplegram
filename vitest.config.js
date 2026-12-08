import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

export default defineConfig({
  plugins: [
    cloudflareTest({
      // Тесты не обращаются к аккаунту Cloudflare: Workers AI в них подменяется заглушкой (TEST-05).
      remoteBindings: false,
      wrangler: { configPath: './src/workers/simplegram/wrangler.toml' },
    }),
  ],
  test: {
    include: ['src/**/*.test.js'],
  },
});
