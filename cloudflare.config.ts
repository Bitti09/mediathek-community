import { bindings, defineConfig, triggers } from 'cf/config';

const statsDbId = process.env.D1_STATS_ID?.trim();
const backupDbId = process.env.D1_STATS_BACKUP_ID?.trim();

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
        ...(statsDbId ? { id: statsDbId } : {}),
        jurisdiction: 'eu',
      }),
      STATS_DB_BACKUP: bindings.d1({
        name: 'mediathek-stats-backup',
        ...(backupDbId ? { id: backupDbId } : {}),
        jurisdiction: 'eu',
      }),
    },
    triggers: [
      // Sync prod D1 daily aggregate stats to EU backup D1 every hour on the hour.
      triggers.scheduled({ schedule: '0 * * * *' }),
    ],
  },
});
