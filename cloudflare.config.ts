import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'mediathek-community',
    // Minimum compatibility date for @astrojs/cloudflare v15 is 2026-08-04.
    compatibilityDate: '2026-09-23',
  },
});
