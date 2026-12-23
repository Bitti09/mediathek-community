import type { Database } from '@bunny.net/database-client';
import { workSlug, type Catalog } from './catalog';
import { getHitWriteDb } from './db';
import { searchPath, titlePath } from './routes';
import type { Lang } from './types';

/**
 * Suggestion form ("Ein Titel fehlt?" / "Missing a title?").
 *
 * Pure DB intake: a submission becomes one `suggestions` row (status
 * `pending`), reviewed in the admin Studio. GDPR posture: the typed form
 * fields are the only data stored — no IP address, no user agent, no account
 * and no cookie ever lands in the row. Duplicate checks run server-side
 * against the catalog and earlier pending suggestions.
 */

export interface SuggestInput {
  title: string;
  channel: string;
  url: string;
  note: string;
  contact: string;
  lang: Lang;
  date: string;
}

export type SuggestDuplicate = { kind: 'catalog' | 'suggestion'; href: string };

const LIMITS = { title: 200, channel: 80, url: 500, note: 2000, contact: 160 };

/** The form is active as soon as a writable suggestions DB is available. */
export function isSuggestConfigured(): boolean {
  return getHitWriteDb() !== null;
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Canonical form for comparing official links: no scheme, no host case, no trailing slash. */
export function normalizeUrl(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.host.toLowerCase().replace(/^www\./, '')}${path}${url.search}`.toLowerCase();
  } catch {
    return '';
  }
}

/** Parse and validate raw form fields (plain strings from a POST body). */
export function parseSuggestInput(raw: Record<string, unknown>, lang: Lang, date: string): SuggestInput | null {
  const text = (key: keyof typeof LIMITS): string =>
    typeof raw[key] === 'string' ? raw[key].trim().slice(0, LIMITS[key]) : '';

  const title = text('title');
  if (title.length < 2) return null;

  const url = text('url');
  if (url && !normalizeUrl(url)) return null;

  const contact = text('contact');
  if (contact && !/^\S+@\S+\.\S+$/.test(contact)) return null;

  return {
    title,
    channel: text('channel'),
    url,
    note: text('note'),
    contact,
    lang,
    date,
  };
}

/**
 * Is the entry already in the catalog? Checks official URLs against every
 * catalog link and the title against every work's German and English titles.
 */
export function findCatalogDuplicate(
  catalog: Catalog,
  input: Pick<SuggestInput, 'title' | 'url' | 'lang'>,
): SuggestDuplicate | null {
  const normalizedUrl = input.url ? normalizeUrl(input.url) : '';
  if (normalizedUrl) {
    for (const link of catalog.links) {
      if (normalizeUrl(link.officialUrl) !== normalizedUrl) continue;
      const work =
        link.target.kind === 'movie' || link.target.kind === 'episode'
          ? catalog.worksById.get(link.target.id) ?? catalog.worksById.get(link.target.id.split(':')[0])
          : undefined;
      return {
        kind: 'catalog',
        href: work ? titlePath(input.lang, workSlug(work)) : `${searchPath(input.lang)}?q=${encodeURIComponent(input.title)}`,
      };
    }
  }

  const normalizedTitle = normalizeText(input.title);
  if (normalizedTitle) {
    for (const work of catalog.works) {
      const titles = Object.values(work.title ?? {});
      if (titles.some((candidate) => normalizeText(candidate) === normalizedTitle)) {
        return { kind: 'catalog', href: titlePath(input.lang, workSlug(work)) };
      }
    }
  }

  return null;
}

/**
 * Has this entry already been suggested? Looks at pending suggestions in the
 * database by normalized URL (preferred) or normalized title. Fails open:
 * when the database cannot be reached we let the suggestion through and rely
 * on maintainer review.
 */
export async function findExistingSuggestion(
  input: Pick<SuggestInput, 'title' | 'url'> & { lang?: Lang },
): Promise<SuggestDuplicate | null> {
  const db = getHitWriteDb();
  if (!db) return null;
  const normalizedUrl = input.url ? normalizeUrl(input.url) : '';
  const normalizedTitle = normalizeText(input.title);

  try {
    let row: { id?: string } | null = null;
    if (normalizedUrl) {
      row = await db
        .prepare("SELECT id FROM suggestions WHERE status = 'pending' AND url_norm = ? LIMIT 1")
        .bind(normalizedUrl)
        .first();
    }
    if (!row && normalizedTitle) {
      row = await db
        .prepare("SELECT id FROM suggestions WHERE status = 'pending' AND title_norm = ? LIMIT 1")
        .bind(normalizedTitle)
        .first();
    }
    if (!row?.id) return null;
    const lang = input.lang ?? 'de';
    return { kind: 'suggestion', href: `${searchPath(lang)}?q=${encodeURIComponent(input.title)}` };
  } catch {
    return null;
  }
}

/** Store one pending suggestion row. Returns the new row id, or null on failure. */
export async function createSuggestion(input: SuggestInput): Promise<string | null> {
  const db: Database | null = getHitWriteDb();
  if (!db) return null;
  const id = `sug_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = new Date().toISOString();
  try {
    const result = await db
      .prepare(
        `INSERT INTO suggestions
          (id, status, title, title_norm, channel, official_url, url_norm, note, contact, lang, submitted_at, updated_at)
         VALUES (?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.title,
        normalizeText(input.title),
        input.channel,
        input.url,
        input.url ? normalizeUrl(input.url) : '',
        input.note,
        input.contact || null,
        input.lang,
        now,
        now,
      )
      .run();
    return result?.rowsAffected === 1 ? id : null;
  } catch {
    return null;
  }
}
