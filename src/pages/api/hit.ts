import type { APIRoute } from 'astro';
import { getCatalog } from '../../lib/catalog';
import { isLang } from '../../lib/i18n';
import {
  classifyDevice,
  getStatsDb,
  isLikelyBotOrPrefetch,
  normalizeReferrerHost,
  recordStatHit,
  validateStatTarget,
  type StatEvent,
} from '../../lib/stats';
import { resolveViewerCountry } from '../../lib/viewer';

export const prerender = false;

const NO_STORE_HEADERS = {
  'cache-control': 'no-store, no-cache, must-revalidate',
};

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

export const POST: APIRoute = async ({ request, locals }) => {
  if (!isSameOrigin(request) || isLikelyBotOrPrefetch(request)) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (!text || text.length > 2048) {
      return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
    }
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const event: StatEvent | null = body.event === 'view' || body.event === 'watch' ? body.event : null;
  if (!event) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const catalog = getCatalog();
  const validated = validateStatTarget(catalog, body.targetType, body.targetId, event, body.channel);
  if (!validated) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const db = getStatsDb();
  if (!db) {
    return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
  }

  const lang = isLang(typeof body.lang === 'string' ? body.lang : undefined) ? (body.lang as 'de' | 'en') : 'de';
  const siteHost = new URL(request.url).hostname;
  const referrerHost = event === 'view' ? normalizeReferrerHost(body.referrer, siteHost) : undefined;
  const { country } = resolveViewerCountry(request as Request & { cf?: { country?: string } }, {
    dev: import.meta.env.DEV,
    fallback: import.meta.env.GEO_FALLBACK_COUNTRY as string | undefined,
  });
  const device = event === 'view' ? classifyDevice(request) : undefined;

  const task = recordStatHit(db, {
    event,
    targetType: validated.targetType,
    targetId: validated.targetId,
    channel: validated.channel,
    lang,
    referrerHost,
    country: event === 'view' ? (country ?? 'XX') : undefined,
    device,
  }).catch((error) => {
    console.error('Failed to record anonymous stat hit:', error);
  });

  const cfContext = (locals as { cfContext?: { waitUntil?: (p: Promise<unknown>) => void } })?.cfContext;
  if (cfContext?.waitUntil) {
    cfContext.waitUntil(task);
  } else {
    await task;
  }

  return new Response(null, { status: 204, headers: NO_STORE_HEADERS });
};
