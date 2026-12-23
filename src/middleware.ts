import { defineMiddleware } from 'astro:middleware';
import { refreshCatalogFromDb } from './lib/catalog';
import { getDb } from './lib/db';

const SKIP_REFRESH_PREFIXES = ['/api/hit', '/_image', '/favicon'];
const NO_STORE_PATHS = new Set(['/', '/api/hit', '/api/suggest']);
const NO_STORE_PREFIXES = ['/de/schlage-vor', '/en/suggest'];

function isNoStorePath(pathname: string): boolean {
  if (NO_STORE_PATHS.has(pathname)) return true;
  if (pathname.startsWith('/api/')) return true;
  return NO_STORE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * The catalog is served exclusively from the bunny.net Database, refreshed per
 * isolate at most every minute. If a refresh fails after a successful load,
 * the last good in-memory catalog keeps serving; there is no YAML fallback.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const skipRefresh = SKIP_REFRESH_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  if (!skipRefresh) {
    const db = getDb();
    if (db) {
      await refreshCatalogFromDb(db).catch((error) => {
        console.error('Catalog refresh from DB failed:', error);
      });
    }
  }

  const response = await next();

  // Only set CDN edge caching on public GET/HEAD HTML catalog pages
  const method = context.request.method;
  const contentType = response.headers.get('content-type') ?? '';
  if (method === 'GET' || method === 'HEAD') {
    if (isNoStorePath(pathname)) {
      if (!response.headers.has('cache-control')) {
        response.headers.set('cache-control', 'no-store, no-cache, must-revalidate');
      }
    } else if (response.status === 200 && contentType.includes('text/html') && !response.headers.has('cache-control')) {
      response.headers.set('cache-control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
      response.headers.append('vary', 'CDN-RequestCountryCode');
    }
  }

  return response;
});