/// <reference types="astro/client" />

declare module 'cloudflare:workers' {
  import type { D1DatabaseLike } from './lib/stats';

  export const env: {
    STATS_DB?: D1DatabaseLike;
    STATS_DB_BACKUP?: D1DatabaseLike;
    [key: string]: unknown;
  };
}
