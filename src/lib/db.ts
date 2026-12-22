import { connect, type Database } from '@bunny.net/database-client';
import { readRuntimeEnv } from './runtime-env';

let cachedDb: Database | null | undefined;

/**
 * Shared bunny.net Database connection (catalog + anonymous stats). Returns
 * null when no credentials are configured — every consumer must keep working
 * without it (catalog falls back to the bundled YAML, stats stay off).
 */
export function getDb(): Database | null {
  if (cachedDb !== undefined) return cachedDb;
  try {
    const url = readRuntimeEnv('BUNNY_DATABASE_URL');
    if (!url) {
      cachedDb = null;
      return null;
    }
    const authToken = readRuntimeEnv('BUNNY_DATABASE_AUTH_TOKEN') || undefined;
    cachedDb = connect({ url, authToken });
    return cachedDb;
  } catch {
    cachedDb = null;
    return null;
  }
}