import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './src/workers/simplegram/wrangler.toml' },
    }),
  ],
  test: {
    include: ['src/**/*.test.js'],
  },
});
