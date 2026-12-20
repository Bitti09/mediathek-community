import { bindings, defineConfig, triggers } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'mediathek-community',
    entrypoint: './src/worker.ts',
    domains: ['mediathek.community'],
    // Minimum compatibility date for @astrojs/cloudflare v15 is 2026-08-04.
    compatibilityDate: '2026-09-23',
    env: {
      STATS_DB: bindings.d1({
        name: 'mediathek-stats',
        jurisdiction: 'eu',
      }),
      STATS_DB_BACKUP: bindings.d1({
        name: 'mediathek-stats-backup',
        jurisdiction: 'eu',
      }),
    },
    triggers: [
      // Sync prod D1 daily aggregate stats to EU backup D1 every hour on the hour.
      triggers.scheduled({ schedule: '0 * * * *' }),
    ],
  },
});
