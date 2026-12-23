import { type Database, type Statement } from '@bunny.net/database-client';
import type { Catalog } from './catalog';
import { getDb } from './db';
import { SECTION_KEYS } from './sections';
import type { Lang } from './types';

export type StatEvent = 'view' | 'watch';
export type StatTargetType = 'work' | 'section' | 'collection' | 'live' | 'page';
export type DeviceCategory = 'desktop' | 'mobile' | 'tablet';

export interface StatHitInput {
  event: StatEvent;
  targetType: StatTargetType;
  targetId: string;
  channel: string;
  lang: Lang;
  referrerHost?: string;
  country?: string;
  device?: DeviceCategory;
  day?: string;
}

/**
 * Anonymous stats tables live in the shared bunny.net Database (SQLite-compatible).
 * Returns null when no credentials are configured — every consumer must keep
 * working without stats.
 */
export function getStatsDb(): Database | null {
  return getDb();
}

/**
 * The Year-in-Review page ("Das war XXXX" / "This was XXXX") is active only
 * during December in production, or at any time while running in dev mode.
 */
export function isYearReviewActive(now: Date = new Date()): boolean {
  if (import.meta.env.DEV) return true;
  return now.getUTCMonth() === 11;
}

export function utcDayString(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

const BOT_UA_PATTERN =
  /bot|crawler|spider|slurp|mediapartners|facebookexternalhit|whatsapp|telegrambot|discordbot|slackbot|linkedinbot|preview|headless|phantom|puppeteer|playwright|lighthouse|pagespeed|curl|wget|python-requests|go-http-client|java\/|axios|node-fetch|undici/i;

/** In-memory filter only — headers are never persisted or logged. */
export function isLikelyBotOrPrefetch(request: Request): boolean {
  const purpose = (request.headers.get('sec-purpose') || request.headers.get('purpose') || '').toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('prerender')) return true;

  const ua = request.headers.get('user-agent') || '';
  if (!ua || ua.length < 12) return true;
  if (BOT_UA_PATTERN.test(ua)) return true;
  return false;
}

/** Coarse device category derived in memory; full User-Agent is never stored. */
export function classifyDevice(request: Request): DeviceCategory {
  const chMobile = request.headers.get('sec-ch-ua-mobile');
  const ua = request.headers.get('user-agent') || '';
  if (/ipad|tablet|playbook|silk|kindle|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (chMobile === '?1' || /mobile|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) return 'mobile';
  return 'desktop';
}

/** Extract bare external referrer hostname only (strips paths & query strings). */
export function normalizeReferrerHost(raw: unknown, siteHostname: string): string {
  if (typeof raw !== 'string') return 'direct';
  const trimmed = raw.trim();
  if (!trimmed) return 'direct';

  let host = '';
  try {
    const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'direct';
    host = parsed.hostname.toLowerCase();
  } catch {
    return 'direct';
  }

  host = host.replace(/^www\./, '');
  const own = siteHostname.toLowerCase().replace(/^www\./, '');
  if (!host || host === own || host.endsWith(`.${own}`) || host === 'localhost' || host === '127.0.0.1') {
    return 'direct';
  }
  if (!/^[a-z0-9.-]{2,120}$/.test(host) || !host.includes('.')) return 'direct';
  return host;
}

const VALID_PAGE_IDS = new Set([
  'page:home',
  'page:search',
  'page:suggest',
  'page:about',
  'page:imprint',
  'page:privacy',
  'page:year',
]);

/**
 * Strict catalog allowlist validation so arbitrary or spam slugs can never
 * bloat or pollute the stats tables.
 */
export function validateStatTarget(
  catalog: Catalog,
  targetType: unknown,
  targetId: unknown,
  event: StatEvent,
  rawChannel: unknown,
): { targetType: StatTargetType; targetId: string; channel: string } | null {
  if (typeof targetType !== 'string' || typeof targetId !== 'string') return null;
  const id = targetId.trim();
  if (!id || id.length > 160) return null;

  let valid = false;
  if (targetType === 'work') {
    valid = catalog.worksById.has(id);
  } else if (targetType === 'section') {
    valid = id.startsWith('section:') && (SECTION_KEYS as readonly string[]).includes(id.slice('section:'.length));
  } else if (targetType === 'collection') {
    valid = id.startsWith('collection:') && catalog.collectionsById.has(id.slice('collection:'.length));
  } else if (targetType === 'live') {
    valid = id === 'live:directory' || catalog.live.some((entry) => entry.id === id);
  } else if (targetType === 'page') {
    valid = VALID_PAGE_IDS.has(id);
  }
  if (!valid) return null;

  let channel = '';
  if (event === 'watch') {
    if (typeof rawChannel !== 'string' || !rawChannel.trim()) return null;
    const candidate = rawChannel.trim();
    const knownChannels = new Set([
      ...catalog.links.map((link) => link.channel),
      ...catalog.live.map((entry) => entry.channel),
    ]);
    if (!knownChannels.has(candidate)) return null;
    channel = candidate;
  }

  return {
    targetType: targetType as StatTargetType,
    targetId: id,
    channel,
  };
}

export async function recordStatHit(db: Database, hit: StatHitInput): Promise<void> {
  const day = hit.day ?? utcDayString();
  const statements: Statement[] = [
    db
      .prepare(
        `INSERT INTO daily_stats (day, event, target_type, target_id, channel, lang, count)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT (day, event, target_type, target_id, channel, lang)
         DO UPDATE SET count = count + 1`,
      )
      .bind(day, hit.event, hit.targetType, hit.targetId, hit.channel, hit.lang),
  ];

  // Record coarse referrer, country, and device totals on page views in separate tables.
  if (hit.event === 'view') {
    if (hit.referrerHost) {
      statements.push(
        db
          .prepare(
            `INSERT INTO daily_referrers (day, host, count)
             VALUES (?, ?, 1)
             ON CONFLICT (day, host)
             DO UPDATE SET count = count + 1`,
          )
          .bind(day, hit.referrerHost),
      );
    }
    if (hit.country) {
      statements.push(
        db
          .prepare(
            `INSERT INTO daily_countries (day, country, count)
             VALUES (?, ?, 1)
             ON CONFLICT (day, country)
             DO UPDATE SET count = count + 1`,
          )
          .bind(day, hit.country),
      );
    }
    if (hit.device) {
      statements.push(
        db
          .prepare(
            `INSERT INTO daily_devices (day, device, count)
             VALUES (?, ?, 1)
             ON CONFLICT (day, device)
             DO UPDATE SET count = count + 1`,
          )
          .bind(day, hit.device),
      );
    }
  }

  await db.batch(statements);
}

// ---------------------------------------------------------------------------
// Rollup queries: Daily, Monthly, Yearly ("This was XXXX")
// ---------------------------------------------------------------------------

export interface RankedTargetStat {
  targetId: string;
  views: number;
  watches: number;
}

export interface MonthlyBucket {
  month: number; // 1..12
  views: number;
  watches: number;
}

export interface YearInReviewStats {
  year: number;
  totalViews: number;
  totalWatches: number;
  distinctWorksViewed: number;
  monthly: MonthlyBucket[];
  topWorks: RankedTargetStat[];
  topChannels: { channel: string; watches: number }[];
  topSections: { sectionId: string; views: number }[];
  topReferrers: { host: string; count: number }[];
  topCountries: { country: string; count: number }[];
  devices: { device: string; count: number }[];
  languages: { lang: Lang; views: number }[];
  availableYears: number[];
}

export function emptyYearStats(year: number): YearInReviewStats {
  return {
    year,
    totalViews: 0,
    totalWatches: 0,
    distinctWorksViewed: 0,
    monthly: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, views: 0, watches: 0 })),
    topWorks: [],
    topChannels: [],
    topSections: [],
    topReferrers: [],
    topCountries: [],
    devices: [],
    languages: [],
    availableYears: [],
  };
}

export async function getTrendingWorkIds(
  db: Database,
  days = 14,
  limit = 10,
  minWorks = 3,
): Promise<string[]> {
  const fromDate = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const res = await db
    .prepare(
      `SELECT target_id AS targetId,
              SUM(CASE WHEN event = 'view' THEN count ELSE 0 END) AS views,
              SUM(CASE WHEN event = 'watch' THEN count ELSE 0 END) AS watches
       FROM daily_stats
       WHERE day >= ? AND target_type = 'work'
       GROUP BY target_id
       HAVING (views + watches * 2) > 0
       ORDER BY (views + watches * 2) DESC, views DESC
       LIMIT ?`,
    )
    .bind(fromDate, limit)
    .all<{ targetId: string; views: number; watches: number }>();

  const rows = res ?? [];
  if (rows.length < minWorks) return [];
  return rows.map((row) => row.targetId);
}

export async function getYearInReviewStats(db: Database, year: number): Promise<YearInReviewStats> {
  const from = `${year}-01-01`;
  const to = `${year + 1}-01-01`;

  const [
    totalsRes,
    distinctWorksRes,
    monthlyRes,
    topWorksRes,
    channelsRes,
    sectionsRes,
    langsRes,
    referrersRes,
    countriesRes,
    devicesRes,
    yearsRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT event, SUM(count) AS total
         FROM daily_stats
         WHERE day >= ? AND day < ?
         GROUP BY event`,
      )
      .bind(from, to)
      .all<{ event: string; total: number }>(),
    db
      .prepare(
        `SELECT COUNT(DISTINCT target_id) AS total
         FROM daily_stats
         WHERE day >= ? AND day < ? AND target_type = 'work'`,
      )
      .bind(from, to)
      .first<{ total: number }>(),
    db
      .prepare(
        `SELECT CAST(substr(day, 6, 2) AS INTEGER) AS month, event, SUM(count) AS total
         FROM daily_stats
         WHERE day >= ? AND day < ?
         GROUP BY month, event
         ORDER BY month ASC`,
      )
      .bind(from, to)
      .all<{ month: number; event: string; total: number }>(),
    db
      .prepare(
        `SELECT target_id AS targetId,
                SUM(CASE WHEN event = 'view' THEN count ELSE 0 END) AS views,
                SUM(CASE WHEN event = 'watch' THEN count ELSE 0 END) AS watches
         FROM daily_stats
         WHERE day >= ? AND day < ? AND target_type = 'work'
         GROUP BY target_id
         ORDER BY (views + watches * 2) DESC, views DESC
         LIMIT 10`,
      )
      .bind(from, to)
      .all<{ targetId: string; views: number; watches: number }>(),
    db
      .prepare(
        `SELECT channel, SUM(count) AS watches
         FROM daily_stats
         WHERE day >= ? AND day < ? AND event = 'watch' AND channel != ''
         GROUP BY channel
         ORDER BY watches DESC
         LIMIT 10`,
      )
      .bind(from, to)
      .all<{ channel: string; watches: number }>(),
    db
      .prepare(
        `SELECT target_id AS sectionId, SUM(count) AS views
         FROM daily_stats
         WHERE day >= ? AND day < ? AND event = 'view' AND target_type = 'section'
         GROUP BY target_id
         ORDER BY views DESC`,
      )
      .bind(from, to)
      .all<{ sectionId: string; views: number }>(),
    db
      .prepare(
        `SELECT lang, SUM(count) AS views
         FROM daily_stats
         WHERE day >= ? AND day < ? AND event = 'view'
         GROUP BY lang
         ORDER BY views DESC`,
      )
      .bind(from, to)
      .all<{ lang: string; views: number }>(),
    db
      .prepare(
        `SELECT host, SUM(count) AS count
         FROM daily_referrers
         WHERE day >= ? AND day < ?
         GROUP BY host
         ORDER BY count DESC
         LIMIT 8`,
      )
      .bind(from, to)
      .all<{ host: string; count: number }>(),
    db
      .prepare(
        `SELECT country, SUM(count) AS count
         FROM daily_countries
         WHERE day >= ? AND day < ?
         GROUP BY country
         ORDER BY count DESC
         LIMIT 8`,
      )
      .bind(from, to)
      .all<{ country: string; count: number }>(),
    db
      .prepare(
        `SELECT device, SUM(count) AS count
         FROM daily_devices
         WHERE day >= ? AND day < ?
         GROUP BY device
         ORDER BY count DESC`,
      )
      .bind(from, to)
      .all<{ device: string; count: number }>(),
    db
      .prepare(
        `SELECT DISTINCT CAST(substr(day, 1, 4) AS INTEGER) AS year
         FROM daily_stats
         ORDER BY year DESC`,
      )
      .all<{ year: number }>(),
  ]);

  const result = emptyYearStats(year);

  for (const row of totalsRes) {
    if (row.event === 'view') result.totalViews = Number(row.total ?? 0);
    if (row.event === 'watch') result.totalWatches = Number(row.total ?? 0);
  }
  result.distinctWorksViewed = Number(distinctWorksRes?.total ?? 0);

  for (const row of monthlyRes) {
    const bucket = result.monthly[row.month - 1];
    if (!bucket) continue;
    if (row.event === 'view') bucket.views = Number(row.total ?? 0);
    if (row.event === 'watch') bucket.watches = Number(row.total ?? 0);
  }

  result.topWorks = (topWorksRes).map((r) => ({
    targetId: r.targetId,
    views: Number(r.views ?? 0),
    watches: Number(r.watches ?? 0),
  }));
  result.topChannels = (channelsRes).map((r) => ({
    channel: r.channel,
    watches: Number(r.watches ?? 0),
  }));
  result.topSections = (sectionsRes).map((r) => ({
    sectionId: r.sectionId,
    views: Number(r.views ?? 0),
  }));
  result.topReferrers = (referrersRes).map((r) => ({
    host: r.host,
    count: Number(r.count ?? 0),
  }));
  result.topCountries = (countriesRes).map((r) => ({
    country: r.country,
    count: Number(r.count ?? 0),
  }));
  result.devices = (devicesRes).map((r) => ({
    device: r.device,
    count: Number(r.count ?? 0),
  }));
  result.languages = (langsRes)
    .filter((r) => r.lang === 'de' || r.lang === 'en')
    .map((r) => ({ lang: r.lang as Lang, views: Number(r.views ?? 0) }));
  result.availableYears = (yearsRes)
    .map((r) => Number(r.year))
    .filter((y) => Number.isFinite(y) && y >= 2024 && y <= 2100);

  return result;
}

export async function getDailyTotals(db: Database, day: string): Promise<{ views: number; watches: number }> {
  const res = await db
    .prepare(`SELECT event, SUM(count) AS total FROM daily_stats WHERE day = ? GROUP BY event`)
    .bind(day)
    .all<{ event: string; total: number }>();
  let views = 0;
  let watches = 0;
  for (const row of res) {
    if (row.event === 'view') views = Number(row.total ?? 0);
    if (row.event === 'watch') watches = Number(row.total ?? 0);
  }
  return { views, watches };
}

export async function getMonthlyTotals(
  db: Database,
  year: number,
  month: number,
): Promise<{ views: number; watches: number }> {
  const mm = String(month).padStart(2, '0');
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? '01' : String(month + 1).padStart(2, '0');
  const res = await db
    .prepare(`SELECT event, SUM(count) AS total FROM daily_stats WHERE day >= ? AND day < ? GROUP BY event`)
    .bind(`${year}-${mm}-01`, `${nextYear}-${nextMonth}-01`)
    .all<{ event: string; total: number }>();
  let views = 0;
  let watches = 0;
  for (const row of res) {
    if (row.event === 'view') views = Number(row.total ?? 0);
    if (row.event === 'watch') watches = Number(row.total ?? 0);
  }
  return { views, watches };
}
