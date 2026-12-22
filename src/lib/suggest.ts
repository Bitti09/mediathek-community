import { workSlug, type Catalog } from './catalog';
import { searchPath, titlePath } from './routes';
import { readRuntimeEnv } from './runtime-env';
import type { Lang } from './types';

/**
 * Suggestion form ("Ein Titel fehlt?" / "Missing a title?").
 *
 * GDPR posture: the form fields are the only data collected. No IP address,
 * no user agent, no account and no cookie ever lands in the suggestion or in
 * the created GitHub issue. Duplicate checks run server-side so the visitor's
 * browser never talks to GitHub directly.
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

export type SuggestDuplicate = { kind: 'catalog' | 'issue'; href: string };

const LIMITS = { title: 200, channel: 80, url: 500, note: 2000, contact: 160 };

export function isSuggestConfigured(): boolean {
  return Boolean(readRuntimeEnv('SUGGEST_GITHUB_REPO') && readRuntimeEnv('SUGGEST_GITHUB_TOKEN'));
}

function clip(value: string, max: number): string {
  return value.length > max ? value.slice(0, max) : value;
}

function normalizeText(value: string): string {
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

function githubHeaders(): Record<string, string> {
  return {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${readRuntimeEnv('SUGGEST_GITHUB_TOKEN')}`,
    'user-agent': 'mediathek-community-suggestions (https://mediathek.community)',
    'x-github-api-version': '2022-11-28',
  };
}

/**
 * Has this entry been submitted before? Searches the repo's issues for the
 * official URL (preferred) or the title. Fails open: when GitHub cannot be
 * reached we let the suggestion through and rely on maintainer triage.
 */
export async function findExistingSuggestion(input: Pick<SuggestInput, 'title' | 'url'>): Promise<SuggestDuplicate | null> {
  const repo = readRuntimeEnv('SUGGEST_GITHUB_REPO');
  if (!repo) return null;
  const needleRaw = input.url || input.title;
  const needle = needleRaw.trim().replace(/"/g, '');
  if (needle.length < 4) return null;

  try {
    const query = `repo:${repo} is:issue in:title,body "${needle}"`;
    const res = await fetch(`https://api.github.com/search/issues?q=${encodeURIComponent(query)}&per_page=1`, {
      headers: githubHeaders(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: Array<{ html_url?: string }> };
    const hit = data.items?.[0]?.html_url;
    return hit ? { kind: 'issue', href: hit } : null;
  } catch {
    return null;
  }
}

function quoteBlock(value: string): string {
  const clipped = clip(value.trim(), LIMITS.note);
  return clipped
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n');
}

/**
 * Create the suggestion as a GitHub issue. The token decides the creator:
 * a bot account's token makes the bot the author; a GitHub App's installation
 * token makes it `app-name[bot]`.
 */
export async function createSuggestionIssue(input: SuggestInput): Promise<string | null> {
  const body = [
    '## Vorschlag aus dem Formular',
    '',
    `**Titel**`,
    '',
    quoteBlock(input.title),
    '',
    `**Sender**`,
    '',
    quoteBlock(input.channel || '—'),
    '',
    `**Offizieller Link**`,
    '',
    quoteBlock(input.url || '—'),
    '',
    `**Kontakt (freiwillig)**`,
    '',
    quoteBlock(input.contact || '—'),
    '',
    `**Hinweis**`,
    '',
    quoteBlock(input.note || '—'),
    '',
    '---',
    `Eingereicht am ${input.date} über das Formular (Sprache: ${input.lang}).`,
    'Gespeichert sind ausschließlich die Formularfelder — keine IP-Adresse, kein Nutzerkonto.',
  ].join('\n');

  const payload = {
    title: `Vorschlag: ${clip(input.title.replace(/\s+/g, ' '), 100)}`,
    body,
    labels: ['intake:pending', 'quelle:formular'],
  };

  try {
    const repo = readRuntimeEnv('SUGGEST_GITHUB_REPO');
    let res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: 'POST',
      headers: { ...githubHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.status === 422) {
      // Labels may not exist in the repo yet; retry without them.
      res = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: { ...githubHeaders(), 'content-type': 'application/json' },
        body: JSON.stringify({ ...payload, labels: [] }),
      });
    }
    if (!res.ok) return null;
    const data = (await res.json()) as { html_url?: string };
    return data.html_url ?? null;
  } catch {
    return null;
  }
}