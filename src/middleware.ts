import { defineMiddleware } from 'astro:middleware';
import { refreshCatalogFromDb } from './lib/catalog';
import { getDb } from './lib/db';
import { isOutOfScope } from './lib/geo-scope';
import { THEME_ACCENT_SCRIPT } from './lib/theme-script';
import { resolveViewerCountry } from './lib/viewer';

const SKIP_REFRESH_PREFIXES = ['/api/hit', '/_image', '/favicon'];
const NO_STORE_PATHS = new Set(['/', '/api/hit', '/api/suggest']);
const NO_STORE_PREFIXES = ['/de/schlage-vor', '/en/suggest'];
const CACHEABLE_API_PATHS = new Set(['/api/search-index']);

/** CSP hash of the one inline executable script (see `theme-script.ts`). */
const THEME_ACCENT_HASH: Promise<string> = crypto.subtle
  .digest('SHA-256', new TextEncoder().encode(THEME_ACCENT_SCRIPT))
  .then((digest) => {
    const bytes = new Uint8Array(digest);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `'sha256-${btoa(binary)}'`;
  });

const CONTENT_SECURITY_POLICY = (scriptHash: string): string => [
  "default-src 'self'",
  `script-src 'self' ${scriptHash}`,
  // Inline stylesheets (build.inlineStylesheets), component <style> blocks, and
  // style="" attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://img.mediathek.community",
  "font-src 'self' data:",
  "connect-src 'self'",
  'frame-src https://www.youtube-nocookie.com',
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  'upgrade-insecure-requests',
].join('; ');

async function securityHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy':
      'accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=()',
    'cross-origin-opener-policy': 'same-origin',
  };
  // The hash-based CSP only fits production: `astro dev` injects inline Vite
  // module scripts that no static hash can cover.
  if (!import.meta.env.DEV) {
    headers['content-security-policy'] = CONTENT_SECURITY_POLICY(await THEME_ACCENT_HASH);
  }
  return headers;
}

function isNoStorePath(pathname: string): boolean {
  if (CACHEABLE_API_PATHS.has(pathname)) return false;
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
  const isCatalogPage = pathname.startsWith('/de/') || pathname.startsWith('/en/');
  const { country } = resolveViewerCountry(context.request, { dev: import.meta.env.DEV });
  const skipOutOfScope = isCatalogPage && isOutOfScope(country);
  const skipRefresh = skipOutOfScope || SKIP_REFRESH_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  if (!skipRefresh) {
    const db = getDb();
    if (db) {
      await refreshCatalogFromDb(db).catch((error) => {
        console.error('Catalog refresh from DB failed:', error);
      });
    }
  }

  const response = await next();

  // Security headers on every response (HTML, API, images alike).
  for (const [name, value] of Object.entries(await securityHeaders())) {
    response.headers.set(name, value);
  }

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
    }
  }

  return response;
});