import { defineMiddleware } from 'astro:middleware';
import { refreshCatalogFromDb } from './lib/catalog';
import { getDb } from './lib/db';

/**
 * The catalog is served from the bunny.net Database (source of truth) when
 * configured, refreshed per isolate at most every minute. Failures fall back
 * to the last good catalog or the bundled YAML — a request never fails
 * because of the catalog refresh.
 */
export const onRequest = defineMiddleware(async (_context, next) => {
  const db = getDb();
  if (db) {
    await refreshCatalogFromDb(db).catch((error) => {
      console.error('Catalog refresh from DB failed:', error);
    });
  }
  return next();
});