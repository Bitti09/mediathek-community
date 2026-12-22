import type { Lang } from './types';

export type CountrySource = 'edge' | 'fallback' | 'none';

export interface Viewer {
  lang: Lang;
  /** ISO 3166-1 alpha-2, or undefined for the generic view. */
  country?: string;
  countrySource: CountrySource;
  now: Date;
}

function normalizeCountry(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return undefined;
  // Hosts use XX for unknown; Cloudflare also uses T1 for Tor.
  if (code === 'XX' || code === 'T1') return undefined;
  return code;
}

/**
 * Determine the viewer's country inside a request.
 *
 * Both supported edge hosts put the request's IP country on the request:
 * - Cloudflare Workers: `request.cf.country`
 * - bunny.net Edge Scripting: the `CDN-RequestCountryCode` header
 *
 * In local dev / preview no edge host is present, so GEO_FALLBACK_COUNTRY
 * (default "DE" during `astro dev`) is used. Never set a fallback in production
 * unless you explicitly want unknown-country visitors to see one region.
 */
export function resolveViewerCountry(
  request: Request & { cf?: { country?: string } },
  options: { dev: boolean; fallback?: string; now?: Date } = { dev: false },
): { country?: string; source: CountrySource } {
  const edgeCountry =
    normalizeCountry(request.cf?.country) ??
    normalizeCountry(request.headers.get('CDN-RequestCountryCode'));
  if (edgeCountry) return { country: edgeCountry, source: 'edge' };

  const fallback = normalizeCountry(options.fallback) ?? (options.dev ? 'DE' : undefined);
  if (fallback) return { country: fallback, source: 'fallback' };
  return { source: 'none' };
}

export function makeViewer(
  lang: Lang,
  request: Request & { cf?: { country?: string } },
  options: { dev: boolean; fallback?: string; now?: Date } = { dev: false },
): Viewer {
  const { country, source } = resolveViewerCountry(request, options);
  return { lang, country, countrySource: source, now: options.now ?? new Date() };
}

/**
 * Build the viewer for an Astro request. The fallback is only used where
 * the edge host does not supply a country (local dev / preview); keep
 * GEO_FALLBACK_COUNTRY unset in production for the generic fallback there.
 */
export function viewerFromRequest(lang: Lang, request: Request): Viewer {
  return makeViewer(lang, request as Request & { cf?: { country?: string } }, {
    dev: import.meta.env.DEV,
    fallback: import.meta.env.GEO_FALLBACK_COUNTRY as string | undefined,
  });
}
