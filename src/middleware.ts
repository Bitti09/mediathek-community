import { defineMiddleware } from 'astro:middleware';
import { refreshCatalogFromDb } from './lib/catalog';
import { getDb } from './lib/db';

/**
 * The catalog is served from the bunny.net Database (the only source) and is
 * refreshed per isolate at most every minute. A refresh failure keeps the last
 * good catalog — a request never fails because of the refresh.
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