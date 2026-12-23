import { connect, type Database } from '@bunny.net/database-client';
import { readRuntimeEnv } from './runtime-env';

let cachedReadDb: Database | null | undefined;
let cachedWriteDb: Database | null | undefined;

function connectWithToken(tokenEnvName: string): Database | null {
  try {
    const url = readRuntimeEnv('BUNNY_DATABASE_URL');
    if (!url) return null;
    const authToken = readRuntimeEnv(tokenEnvName) || undefined;
    return connect({ url, authToken });
  } catch {
    return null;
  }
}

/**
 * Read-only bunny.net Database connection used by catalog reads, trending, and
 * Year-in-Review pages (`BUNNY_DATABASE_AUTH_TOKEN`).
 */
export function getDb(): Database | null {
  if (cachedReadDb === undefined) {
    cachedReadDb = connectWithToken('BUNNY_DATABASE_AUTH_TOKEN');
  }
  return cachedReadDb;
}

/**
 * Read-write bunny.net Database connection reserved exclusively for the
 * anonymous hit counter (`POST /api/hit`) via `BUNNY_DATABASE_WRITE_AUTH_TOKEN`.
 */
export function getHitWriteDb(): Database | null {
  if (cachedWriteDb === undefined) {
    const writeToken = readRuntimeEnv('BUNNY_DATABASE_WRITE_AUTH_TOKEN');
    cachedWriteDb = writeToken ? connectWithToken('BUNNY_DATABASE_WRITE_AUTH_TOKEN') : null;
  }
  return cachedWriteDb;
}