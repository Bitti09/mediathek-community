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
  // Edge hosts use XX for unknown.
  if (code === 'XX') return undefined;
  return code;
}

/**
 * Determine the viewer's country inside a request.
 *
 * bunny.net Edge Scripting supplies the visitor's country in the
 * `CDN-RequestCountryCode` header. During local dev (`astro dev`), where no
 * edge host is present, `'DE'` is used as a convenience fallback.
 */
export function resolveViewerCountry(
  request: Request,
  options: { dev: boolean; fallback?: string; now?: Date } = { dev: false },
): { country?: string; source: CountrySource } {
  const edgeCountry = normalizeCountry(request.headers.get('CDN-RequestCountryCode'));
  if (edgeCountry) return { country: edgeCountry, source: 'edge' };

  const fallback = normalizeCountry(options.fallback) ?? (options.dev ? 'DE' : undefined);
  if (fallback) return { country: fallback, source: 'fallback' };
  return { source: 'none' };
}

export function makeViewer(
  lang: Lang,
  request: Request,
  options: { dev: boolean; fallback?: string; now?: Date } = { dev: false },
): Viewer {
  const { country, source } = resolveViewerCountry(request, options);
  return { lang, country, countrySource: source, now: options.now ?? new Date() };
}

/**
 * Build the viewer for an Astro request. In production bunny.net always sends
 * `CDN-RequestCountryCode`; local dev falls back to `'DE'`.
 */
export function viewerFromRequest(lang: Lang, request: Request): Viewer {
  return makeViewer(lang, request, {
    dev: import.meta.env.DEV,
  });
}
