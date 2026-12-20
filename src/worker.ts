import { handle } from '@astrojs/cloudflare/handler';
import type { D1DatabaseLike } from './lib/stats';
import { syncStatsToBackup } from './lib/stats-sync';

interface WorkerEnv {
  STATS_DB?: D1DatabaseLike;
  STATS_DB_BACKUP?: D1DatabaseLike;
  [key: string]: unknown;
}

interface ScheduledControllerLike {
  cron: string;
  scheduledTime: number;
}

interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContextLike): Promise<Response> {
    return handle(request, env as never, ctx as never);
  },

  async scheduled(_controller: ScheduledControllerLike, env: WorkerEnv, ctx: ExecutionContextLike): Promise<void> {
    ctx.waitUntil(
      syncStatsToBackup(env.STATS_DB, env.STATS_DB_BACKUP).catch((error) => {
        console.error('Hourly D1 backup sync failed:', error);
      }),
    );
  },
};
