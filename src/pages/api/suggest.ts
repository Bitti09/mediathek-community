import type { APIRoute } from 'astro';
import { getCatalog, isDemoMode } from '../../lib/catalog';
import { isLang } from '../../lib/i18n';
import { suggestPath } from '../../lib/routes';
import {
  createSuggestion,
  findCatalogDuplicate,
  findExistingSuggestion,
  isSuggestConfigured,
  parseSuggestInput,
} from '../../lib/suggest';

export const prerender = false;

const NO_STORE_HEADERS = {
  'cache-control': 'no-store, no-cache, must-revalidate',
};

/**
 * Abuse prevention only: request counts live in memory for ten minutes and
 * are never persisted or logged. No cookie, no fingerprint, no storage.
 */
const RATE_LIMIT = { windowMs: 10 * 60 * 1000, max: 5 };
const recentSubmissions = new Map<string, number[]>();

function isRateLimited(key: string, now: number): boolean {
  const times = (recentSubmissions.get(key) ?? []).filter((t) => now - t < RATE_LIMIT.windowMs);
  times.push(now);
  recentSubmissions.set(key, times);
  return times.length > RATE_LIMIT.max;
}

function isSameOrigin(request: Request): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;

  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

function redirectWith(lang: 'de' | 'en', params: Record<string, string>): Response {
  const target = new URL(suggestPath(lang), 'https://mediathek.community');
  for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
  return new Response(null, { status: 303, headers: { location: target.pathname + target.search, ...NO_STORE_HEADERS } });
}

async function checkDuplicate(input: { title: string; url: string; lang: 'de' | 'en' }): Promise<{ duplicate: boolean; kind: string; href: string }> {
  const catalogHit = findCatalogDuplicate(getCatalog(), input);
  if (catalogHit) return { duplicate: true, kind: catalogHit.kind, href: catalogHit.href };
  const suggestionHit = await findExistingSuggestion(input);
  if (suggestionHit) return { duplicate: true, kind: suggestionHit.kind, href: suggestionHit.href };
  return { duplicate: false, kind: '', href: '' };
}

/** GET /api/suggest?probe=1&title=…&url=… — pre-submit duplicate check. */
export const GET: APIRoute = async ({ request, url }) => {
  if (url.searchParams.get('probe') !== '1' || !isSameOrigin(request)) {
    return new Response(null, { status: 404, headers: NO_STORE_HEADERS });
  }

  const raw = {
    title: url.searchParams.get('title') ?? '',
    channel: '',
    url: url.searchParams.get('url') ?? '',
    note: '',
    contact: '',
  };
  const lang = isLang(url.searchParams.get('lang') ?? undefined) ? (url.searchParams.get('lang') as 'de' | 'en') : 'de';
  const input = parseSuggestInput(raw, lang, '');
  if (!input || isDemoMode() || !isSuggestConfigured()) {
    return new Response(JSON.stringify({ duplicate: false, kind: '', href: '' }), {
      headers: { 'content-type': 'application/json', ...NO_STORE_HEADERS },
    });
  }

  const result = await checkDuplicate(input);
  return new Response(JSON.stringify(result), {
    headers: { 'content-type': 'application/json', ...NO_STORE_HEADERS },
  });
};

export const POST: APIRoute = async ({ request, url, clientAddress }) => {
  const langFromQuery = isLang(url.searchParams.get('lang') ?? undefined) ? (url.searchParams.get('lang') as 'de' | 'en') : null;

  if (!isSameOrigin(request)) {
    return redirectWith(langFromQuery ?? 'de', { fehler: '1' });
  }

  const form = await request.formData().catch(() => null);
  if (!form) return redirectWith(langFromQuery ?? 'de', { fehler: '1' });

  // Honeypot: humans never see this field. Pretend success, store nothing.
  const honeypot = form.get('website');
  if (typeof honeypot === 'string' && honeypot.trim()) {
    return redirectWith(langFromQuery ?? 'de', { ok: '1' });
  }

  const lang = isLang(typeof form.get('lang') === 'string' ? (form.get('lang') as string) : undefined)
    ? (form.get('lang') as 'de' | 'en')
    : (langFromQuery ?? 'de');

  if (isRateLimited(clientAddress || 'unknown', Date.now())) {
    return redirectWith(lang, { fehler: '1' });
  }

  const input = parseSuggestInput(
    {
      title: form.get('title'),
      channel: form.get('channel'),
      url: form.get('url'),
      note: form.get('note'),
      contact: form.get('contact'),
    },
    lang,
    new Date().toISOString().slice(0, 10),
  );
  if (!input) return redirectWith(lang, { fehler: '1' });

  if (isDemoMode() || !isSuggestConfigured()) {
    return redirectWith(lang, { nichtkonfiguriert: '1' });
  }

  const existing = await checkDuplicate(input);
  if (existing.duplicate) {
    return redirectWith(lang, { doppelt: '1', art: existing.kind, href: existing.href });
  }

  const suggestionId = await createSuggestion(input);
  if (!suggestionId) return redirectWith(lang, { fehler: '1' });

  return redirectWith(lang, { ok: '1' });
};