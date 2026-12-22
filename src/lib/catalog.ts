import { parse } from 'yaml';
import type { Database } from '@bunny.net/database-client';
import { readCatalogParts, type CatalogParts } from './catalog-db';
import type {
  Availability,
  Collection,
  CollectionItem,
  Episode,
  Lang,
  Link,
  LiveEntry,
  PageConfig,
  Theme,
  Work,
} from './types';
import { localized, t } from './i18n';
import { formatExactEnd, formatTimeLeft, getTimeLeft, remainingMs, type TimeLeft } from './time';
import { imageSource, type ImageSource } from './images';
import {
  PAGE_KEYS,
  SECTION_KEYS,
  SECTION_META,
  pageMatches,
  sectionMatches,
  type PageKey,
  type SectionKey,
} from './sections';
import { collectionPath, episodePath, sectionPath, titlePath } from './routes';
import type { Viewer } from './viewer';

const FOURTEEN_DAYS = 14 * 86_400_000;

export const catalogModules = import.meta.glob('/catalog/**/*.yaml', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export interface Catalog {
  works: Work[];
  worksById: Map<string, Work>;
  episodes: Episode[];
  episodesById: Map<string, Episode>;
  episodesBySeries: Map<string, Episode[]>;
  links: Link[];
  linksByTarget: Map<string, Link[]>;
  collections: Collection[];
  collectionsById: Map<string, Collection>;
  pages: Map<PageKey, PageConfig>;
  live: LiveEntry[];
  loadedFiles: string[];
}

function slugFromId(id: string): string {
  const index = id.indexOf(':');
  return index === -1 ? id : id.slice(index + 1);
}

export function workSlug(work: Pick<Work, 'id'>): string {
  return slugFromId(work.id);
}

export function episodeSlug(episode: Pick<Episode, 'id'>): string {
  return slugFromId(episode.id);
}

function fileKind(key: string): string {
  return key.replace(/^\/?catalog\//, '').replace(/^\//, '');
}

export interface CatalogEntry {
  /** File-style identity, e.g. `movies/barbara.yaml`. Drives kind dispatch. */
  rel: string;
  data: any;
}

export function buildCatalog(rawModules: Record<string, string>): Catalog {
  const entries: CatalogEntry[] = [];
  for (const [key, raw] of Object.entries(rawModules)) {
    const rel = fileKind(key);
    let data: any;
    try {
      data = parse(raw);
    } catch (error) {
      throw new Error(`Invalid YAML in ${key}: ${(error as Error).message}`);
    }
    entries.push({ rel, data });
  }
  return buildCatalogFromEntries(entries);
}

export function buildCatalogFromEntries(entries: CatalogEntry[]): Catalog {
  const works: Work[] = [];
  const episodes: Episode[] = [];
  const links: Link[] = [];
  const collections: Collection[] = [];
  const pages = new Map<PageKey, PageConfig>();
  const live: LiveEntry[] = [];
  const loadedFiles: string[] = [];

  for (const { rel, data } of entries) {
    if (!data || typeof data !== 'object') {
      throw new Error(`Catalog entry ${rel} must be a mapping.`);
    }
    loadedFiles.push(rel);

    if (/^movies\/[^/]+\.ya?ml$/.test(rel)) {
      if (data.kind !== 'movie') throw new Error(`${rel}: kind must be "movie".`);
      works.push(data as Work);
    } else if (/^series\/[^/]+\/series\.ya?ml$/.test(rel)) {
      if (data.kind !== 'series') throw new Error(`${rel}: kind must be "series".`);
      works.push(data as Work);
    } else if (/^series\/[^/]+\/episodes\/[^/]+\.ya?ml$/.test(rel)) {
      episodes.push(data as Episode);
    } else if (/^links\/[^/]+\/[^/]+\.ya?ml$/.test(rel)) {
      const broadcasterFromPath = rel.split('/')[1];
      if (data.broadcaster !== broadcasterFromPath) {
        throw new Error(`${rel}: broadcaster "${data.broadcaster}" does not match folder "${broadcasterFromPath}".`);
      }
      links.push(data as Link);
    } else if (/^collections\/[^/]+\.ya?ml$/.test(rel)) {
      collections.push(data as Collection);
    } else if (/^pages\/[^/]+\.ya?ml$/.test(rel)) {
      const pageKey = rel.replace(/^pages\//, '').replace(/\.ya?ml$/, '');
      if (!(PAGE_KEYS as readonly string[]).includes(pageKey)) {
        throw new Error(`${rel}: unknown page key "${pageKey}".`);
      }
      pages.set(pageKey as PageKey, data as PageConfig);
    } else if (/^live\/[^/]+\/[^/]+\.ya?ml$/.test(rel)) {
      live.push(data as LiveEntry);
    } else {
      // README files or future folders: ignore, but keep the file listed above.
    }
  }

  return assembleCatalog({ works, episodes, links, collections, pages, live, loadedFiles });
}

/**
 * Build the indexed `Catalog` from plain entity arrays. Shared by the bundled
 * YAML path (`buildCatalogFromEntries`) and the DB path (`refreshCatalogFromDb`)
 * so both serve identical behavior.
 */
export function assembleCatalog(parts: CatalogParts & { loadedFiles: string[] }): Catalog {
  const { works, episodes, links, collections, pages, live, loadedFiles } = parts;

  const byId = <T extends { id: string }>(items: T[], label: string): Map<string, T> => {
    const map = new Map<string, T>();
    for (const item of items) {
      if (!item.id) throw new Error(`${label}: entry without id.`);
      if (map.has(item.id)) throw new Error(`Duplicate ${label} id: ${item.id}`);
      map.set(item.id, item);
    }
    return map;
  };

  const worksById = byId(works, 'work');
  const episodesById = byId(episodes, 'episode');
  byId(links, 'link');

  const episodesBySeries = new Map<string, Episode[]>();
  for (const episode of episodes) {
    if (!worksById.has(episode.seriesId)) {
      throw new Error(`${episode.id}: series ${episode.seriesId} does not exist.`);
    }
    const list = episodesBySeries.get(episode.seriesId) ?? [];
    list.push(episode);
    episodesBySeries.set(episode.seriesId, list);
  }
  for (const list of episodesBySeries.values()) {
    list.sort((a, b) => a.season - b.season || a.episode - b.episode);
  }

  const linksByTarget = new Map<string, Link[]>();
  for (const link of links) {
    if (link.target.kind === 'movie' && !worksById.has(link.target.id)) {
      throw new Error(`${link.id}: target movie ${link.target.id} does not exist.`);
    }
    if (link.target.kind === 'episode' && !episodesById.has(link.target.id)) {
      throw new Error(`${link.id}: target episode ${link.target.id} does not exist.`);
    }
    const list = linksByTarget.get(link.target.id) ?? [];
    list.push(link);
    linksByTarget.set(link.target.id, list);
  }

  const collectionsById = byId(collections, 'collection');

  works.sort((a, b) => a.id.localeCompare(b.id));
  episodes.sort((a, b) => a.id.localeCompare(b.id));
  links.sort((a, b) => a.id.localeCompare(b.id));
  collections.sort((a, b) => a.id.localeCompare(b.id));
  live.sort((a, b) => a.id.localeCompare(b.id));

  return {
    works,
    worksById,
    episodes,
    episodesById,
    episodesBySeries,
    links,
    linksByTarget,
    collections,
    collectionsById,
    pages,
    live,
    loadedFiles,
  };
}

let catalogCache: Catalog | null = null;
let catalogLoadedAt = 0;

/** How long one Edge Script isolate keeps the DB catalog before re-reading it. */
export const CATALOG_DB_TTL_MS = 60_000;

export function getCatalog(): Catalog {
  if (!catalogCache) {
    catalogCache = buildCatalog(catalogModules);
    catalogLoadedAt = Date.now();
  }
  return catalogCache;
}

/**
 * Rebuild the catalog from the normalized DB tables (the source of truth) at
 * most every `maxAgeMs`. Failures and an empty database never blank the site:
 * the last good catalog (or the bundled YAML) keeps serving.
 */
export async function refreshCatalogFromDb(db: Database, maxAgeMs: number = CATALOG_DB_TTL_MS): Promise<void> {
  if (catalogCache && Date.now() - catalogLoadedAt < maxAgeMs) return;
  const parts = await readCatalogParts(db);
  if (parts.works.length === 0 && parts.episodes.length === 0 && parts.links.length === 0) return;
  const loadedFiles = [
    ...parts.works.map((work) => `db:works/${work.id}`),
    ...parts.episodes.map((episode) => `db:episodes/${episode.id}`),
    ...parts.links.map((link) => `db:links/${link.id}`),
    ...parts.collections.map((collection) => `db:collections/${collection.id}`),
    ...parts.live.map((entry) => `db:live/${entry.id}`),
  ];
  catalogCache = assembleCatalog({ ...parts, loadedFiles });
  catalogLoadedAt = Date.now();
}

// ---------------------------------------------------------------------------
// Link eligibility and views
// ---------------------------------------------------------------------------

export function isRegionEligible(availability: Availability, country?: string): boolean {
  if (!country) return true;
  const mode = availability.regionMode ?? 'unknown';
  const regions = (availability.regions ?? []).map((code) => code.toUpperCase());
  if (mode === 'only') return regions.includes(country);
  if (mode === 'except') return !regions.includes(country);
  // "all" and "unknown" are kept visible; unknown is labelled as unverified where relevant.
  return true;
}

export function isLinkActive(link: Link, now: Date): boolean {
  if (link.availability.state === 'ended') return false;
  const ms = remainingMs(link.availability.endsAt, now);
  if (ms !== null && ms <= 0) return false;
  return true;
}

export function isLinkEligible(link: Link, viewer: Pick<Viewer, 'country' | 'now'>): boolean {
  return isLinkActive(link, viewer.now) && isRegionEligible(link.availability, viewer.country);
}

export interface LinkView {
  link: Link;
  timeLeft: TimeLeft | null;
  remainingMs: number | null;
  exactEnd: string | null;
  episodeLabel?: string;
  unverified: boolean;
}

function episodeLabelFor(link: Link, catalog: Catalog): string | undefined {
  if (link.target.kind !== 'episode') return undefined;
  const episode = catalog.episodesById.get(link.target.id);
  if (!episode) return undefined;
  return `S${String(episode.season).padStart(2, '0')}E${String(episode.episode).padStart(2, '0')}`;
}

export function toLinkView(
  link: Link,
  catalog: Catalog,
  viewer: Viewer,
  options: { includeEpisodeLabel?: boolean } = {},
): LinkView {
  const ms = remainingMs(link.availability.endsAt, viewer.now);
  return {
    link,
    remainingMs: ms,
    timeLeft: getTimeLeft(link.availability.endsAt, viewer.now),
    exactEnd: formatExactEnd(link.availability.endsAt, viewer.lang, link.availability.timezone),
    episodeLabel: options.includeEpisodeLabel ? episodeLabelFor(link, catalog) : undefined,
    unverified: link.availability.state === 'unverified' || link.availability.reachable === false,
  };
}

function sortLinkViewsByEnd(views: LinkView[]): LinkView[] {
  return [...views].sort((a, b) => {
    if (a.remainingMs === null && b.remainingMs === null) return 0;
    if (a.remainingMs === null) return 1;
    if (b.remainingMs === null) return -1;
    return a.remainingMs - b.remainingMs;
  });
}

function pickPrimaryLink(views: LinkView[]): LinkView | undefined {
  if (views.length === 0) return undefined;
  const known = views
    .filter((view) => view.remainingMs !== null && view.remainingMs > 0)
    .sort((a, b) => (b.remainingMs ?? 0) - (a.remainingMs ?? 0));
  return known[0] ?? views[0];
}

// ---------------------------------------------------------------------------
// Cards and rows
// ---------------------------------------------------------------------------

export interface ChannelCoverage {
  channel: string;
  broadcaster: string;
  episodeCount: number;
  episodeRange?: string;
  soonestEndsAt?: string;
  soonestTimeLeft: TimeLeft | null;
  soonestRemainingMs: number | null;
}

export interface EpisodeModalView {
  id: string;
  season: number;
  episode: number;
  code: string;
  title: string;
  airDate?: string;
  links: LinkView[];
}

export interface CardView {
  key: string;
  targetKind: 'movie' | 'series' | 'episode';
  targetId: string;
  workId: string;
  href: string;
  title: string;
  seriesTitle?: string;
  description: string;
  note?: string;
  year?: number;
  runtimeMinutes?: number;
  season?: number;
  episode?: number;
  themes: Theme[];
  workKind: 'movie' | 'series';
  workThemes: Theme[];
  originCountries: string[];
  image?: ImageSource;
  poster?: ImageSource;
  trailer?: Work['trailer'];
  channelLabels: string[];
  eligibleLinks: LinkView[];
  primaryLink?: LinkView;
  badgeLink?: LinkView;
  tableLinks?: LinkView[];
  channelCoverage?: ChannelCoverage[];
  availableEpisodeCount?: number;
  episodeViews?: EpisodeModalView[];
  leavingSoon: boolean;
  latestEndsAt?: string;
  latestTimeLeft: TimeLeft | null;
  addedAt?: string;
}

export type CardTarget =
  | { kind: 'work'; id: string }
  | { kind: 'episode'; id: string };

function rawLinksForWork(catalog: Catalog, work: Work): Link[] {
  if (work.kind === 'movie') return catalog.linksByTarget.get(work.id) ?? [];
  const episodes = catalog.episodesBySeries.get(work.id) ?? [];
  return episodes.flatMap((episode) => catalog.linksByTarget.get(episode.id) ?? []);
}

export function buildCardView(
  catalog: Catalog,
  target: CardTarget,
  viewer: Viewer,
  options: { note?: string; includeEpisodeLabel?: boolean } = {},
): CardView | null {
  const episode = target.kind === 'episode' ? catalog.episodesById.get(target.id) : undefined;
  const work = target.kind === 'work'
    ? catalog.worksById.get(target.id)
    : episode
      ? catalog.worksById.get(episode.seriesId)
      : undefined;

  if (!work || (target.kind === 'episode' && !episode)) return null;

  const rawLinks = target.kind === 'episode'
    ? catalog.linksByTarget.get(target.id) ?? []
    : rawLinksForWork(catalog, work);

  const includeEpisodeLabel = options.includeEpisodeLabel ?? (target.kind === 'work' && work.kind === 'series');
  const eligible = sortLinkViewsByEnd(
    rawLinks
      .filter((link) => isLinkEligible(link, viewer))
      .map((link) => toLinkView(link, catalog, viewer, { includeEpisodeLabel })),
  );

  const known = eligible.filter((view) => view.remainingMs !== null && view.remainingMs > 0);
  const latest = known.length > 0
    ? known.reduce((max, view) => ((view.remainingMs ?? 0) > (max.remainingMs ?? 0) ? view : max), known[0])
    : undefined;
  const latestRemaining = latest?.remainingMs ?? null;
  const leavingSoon =
    eligible.length > 0 &&
    latestRemaining !== null &&
    latestRemaining <= FOURTEEN_DAYS &&
    eligible.every((view) => view.remainingMs !== null && view.remainingMs > 0);

  const isEpisode = target.kind === 'episode' && episode !== undefined;
  const imagePath = isEpisode
    ? episode.images?.stillPath ?? work.images?.backdropPath
    : work.images?.backdropPath;
  const posterPath = isEpisode ? work.images?.posterPath : work.images?.posterPath;

  const primaryLink = pickPrimaryLink(eligible);
  const singleCountdown =
    eligible.length === 1 &&
    eligible[0].remainingMs !== null &&
    eligible[0].remainingMs > 0 &&
    eligible[0].remainingMs <= FOURTEEN_DAYS;

  const title = isEpisode
    ? localized(episode.title, viewer.lang, localized(work.title, viewer.lang))
    : localized(work.title, viewer.lang, work.id);
  const description = isEpisode
    ? localized(episode.description, viewer.lang, localized(work.description, viewer.lang))
    : localized(work.description, viewer.lang);

  const href = isEpisode
    ? episodePath(viewer.lang, workSlug(work), episode.id)
    : titlePath(viewer.lang, workSlug(work));

  // For series cards, compute per-episode eligible links and per-channel coverage
  // so partial overlap (e.g. Ep 1-4 on ARD, Ep 3-4 on ZDF) is clear in modals,
  // hover previews, and the series availability summary.
  let episodeViews: EpisodeModalView[] | undefined;
  let channelCoverage: ChannelCoverage[] | undefined;
  let availableEpisodeCount: number | undefined;

  if (!isEpisode && work.kind === 'series') {
    const seriesEps = catalog.episodesBySeries.get(work.id) ?? [];
    const views: EpisodeModalView[] = [];
    const covMap = new Map<
      string,
      {
        channel: string;
        broadcaster: string;
        codes: string[];
        soonestView?: LinkView;
      }
    >();

    for (const ep of seriesEps) {
      const epLinks = sortLinkViewsByEnd(
        (catalog.linksByTarget.get(ep.id) ?? [])
          .filter((link) => isLinkEligible(link, viewer))
          .map((link) => toLinkView(link, catalog, viewer)),
      );
      if (epLinks.length === 0) continue;
      const code = `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`;
      views.push({
        id: ep.id,
        season: ep.season,
        episode: ep.episode,
        code,
        title: localized(ep.title, viewer.lang, ep.id),
        airDate: ep.airDate,
        links: epLinks,
      });

      const seenChannelsForEp = new Set<string>();
      for (const linkView of epLinks) {
        const ch = linkView.link.channel;
        let bucket = covMap.get(ch);
        if (!bucket) {
          bucket = { channel: ch, broadcaster: linkView.link.broadcaster, codes: [] };
          covMap.set(ch, bucket);
        }
        if (!seenChannelsForEp.has(ch)) {
          seenChannelsForEp.add(ch);
          bucket.codes.push(code);
        }
        if (
          linkView.remainingMs !== null &&
          linkView.remainingMs > 0 &&
          (!bucket.soonestView ||
            bucket.soonestView.remainingMs === null ||
            linkView.remainingMs < bucket.soonestView.remainingMs)
        ) {
          bucket.soonestView = linkView;
        }
      }
    }

    episodeViews = views;
    availableEpisodeCount = views.length;
    channelCoverage = Array.from(covMap.values())
      .map((bucket) => ({
        channel: bucket.channel,
        broadcaster: bucket.broadcaster,
        episodeCount: bucket.codes.length,
        episodeRange:
          bucket.codes.length === 1
            ? bucket.codes[0]
            : `${bucket.codes[0]}–${bucket.codes[bucket.codes.length - 1]}`,
        soonestEndsAt: bucket.soonestView?.link.availability.endsAt,
        soonestTimeLeft: bucket.soonestView?.timeLeft ?? null,
        soonestRemainingMs: bucket.soonestView?.remainingMs ?? null,
      }))
      .sort((a, b) => b.episodeCount - a.episodeCount || a.channel.localeCompare(b.channel));
  }

  return {
    key: target.kind === 'episode' ? target.id : work.id,
    targetKind: isEpisode ? 'episode' : work.kind,
    targetId: isEpisode ? episode.id : work.id,
    workId: work.id,
    href,
    title,
    seriesTitle: isEpisode ? localized(work.title, viewer.lang, work.id) : undefined,
    description,
    note: options.note,
    year: isEpisode
      ? (episode.airDate ? Number(episode.airDate.slice(0, 4)) : work.firstAirYear ?? work.year)
      : work.kind === 'series'
        ? work.firstAirYear ?? work.year
        : work.year,
    runtimeMinutes: work.runtimeMinutes,
    season: isEpisode ? episode.season : undefined,
    episode: isEpisode ? episode.episode : undefined,
    themes: work.themes,
    workKind: work.kind,
    workThemes: work.themes,
    originCountries: work.originCountries ?? [],
    image: imageSource(
      imagePath,
      isEpisode ? 'still' : 'backdrop',
      '(min-width: 1280px) 340px, (min-width: 768px) 320px, 78vw',
    ) ?? undefined,
    poster: imageSource(posterPath, 'poster', '320px') ?? undefined,
    trailer: isEpisode ? episode.trailer ?? work.trailer : work.trailer,
    channelLabels: Array.from(new Set(eligible.map((view) => view.link.channel))),
    eligibleLinks: eligible,
    primaryLink,
    badgeLink: singleCountdown ? eligible[0] : undefined,
    tableLinks: eligible.length >= 2 ? eligible : undefined,
    channelCoverage,
    availableEpisodeCount,
    episodeViews,
    leavingSoon,
    latestEndsAt: latest?.link.availability.endsAt,
    latestTimeLeft: latest?.timeLeft ?? null,
    addedAt: isEpisode ? episode.addedAt ?? work.addedAt : work.addedAt,
  };
}

export function isCollectionActive(collection: Collection, now: Date): boolean {
  if (!collection.active) return true;
  const from = Date.parse(collection.active.from);
  const until = Date.parse(collection.active.until);
  if (Number.isNaN(from) || Number.isNaN(until)) return false;
  const time = now.getTime();
  return time >= from && time <= until;
}

function cardsForPage(catalog: Catalog, viewer: Viewer, page: PageKey, kind: 'all' | 'leaving' = 'all'): CardView[] {
  const cards: CardView[] = [];
  for (const work of catalog.works) {
    if (!pageMatches(page, work)) continue;
    const card = buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;
    if (kind === 'leaving' && !card.leavingSoon) continue;
    cards.push(card);
  }
  if (kind === 'leaving') {
    cards.sort((a, b) => (Date.parse(a.latestEndsAt ?? '') || 0) - (Date.parse(b.latestEndsAt ?? '') || 0));
  } else {
    cards.sort((a, b) => Date.parse(b.addedAt ?? '') - Date.parse(a.addedAt ?? ''));
  }
  return cards;
}

function collectionCards(
  catalog: Catalog,
  viewer: Viewer,
  collectionId: string,
  scope?: PageKey,
): CardView[] {
  const collection = catalog.collectionsById.get(collectionId);
  if (!collection || !isCollectionActive(collection, viewer.now)) return [];
  const cards: CardView[] = [];
  for (const item of collection.items) {
    const target: CardTarget = item.target.kind === 'episode'
      ? { kind: 'episode', id: item.target.id }
      : { kind: 'work', id: item.target.id };
    const card = buildCardView(catalog, target, viewer, {
      note: localized(item.note, viewer.lang),
      includeEpisodeLabel: false,
    });
    if (!card || card.eligibleLinks.length === 0) continue;
    if (scope && scope !== 'home' && !sectionMatches(scope, { kind: card.workKind, themes: card.workThemes })) continue;
    cards.push(card);
  }
  return cards;
}

export type RowLayout = 'landscape' | 'poster' | 'ranked';

export interface RowView {
  id: string;
  title: string;
  href?: string;
  kind: 'system' | 'collection';
  layout: RowLayout;
  cards: CardView[];
}

export const DEFAULT_HOME_ROWS = [
  'newest',
  'collection:picks',
  'leaving-soon',
  'section:movies',
  'section:series',
  'section:music',
  'section:documentary',
  'section:culture',
];

export function getPageRows(catalog: Catalog, viewer: Viewer, page: PageKey): RowView[] {
  const lang = viewer.lang;
  const config = catalog.pages.get(page);
  const specs = config?.rows ?? (page === 'home' ? DEFAULT_HOME_ROWS : ['newest', 'collection:picks', 'leaving-soon']);
  const rows: RowView[] = [];

  for (const rawSpec of specs) {
    const [spec, scopeRaw] = rawSpec.split('|');
    const scope = scopeRaw && (PAGE_KEYS as readonly string[]).includes(scopeRaw) ? (scopeRaw as PageKey) : undefined;

    if (spec === 'newest') {
      const cards = cardsForPage(catalog, viewer, scope ?? page);
      if (cards.length > 0) rows.push({ id: `${rawSpec}:${rows.length}`, title: t(lang, 'rowNewest'), kind: 'system', layout: 'landscape', cards });
    } else if (spec === 'leaving-soon') {
      const cards = cardsForPage(catalog, viewer, scope ?? page, 'leaving');
      if (cards.length > 0) rows.push({ id: `${rawSpec}:${rows.length}`, title: t(lang, 'rowLeaving'), kind: 'system', layout: 'ranked', cards });
    } else if (spec.startsWith('section:')) {
      const section = spec.slice('section:'.length) as SectionKey;
      if (!SECTION_KEYS.includes(section)) continue;
      const cards = cardsForPage(catalog, viewer, section);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: SECTION_META[section].title[lang],
          href: sectionPath(lang, section),
          kind: 'system',
          layout: 'landscape',
          cards,
        });
      }
    } else if (spec.startsWith('collection:')) {
      const collectionId = spec.slice('collection:'.length);
      const collection = catalog.collectionsById.get(collectionId);
      if (!collection) continue;
      const cards = collectionCards(catalog, viewer, collectionId, scope);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: localized(collection.title, lang, collectionId),
          href: collectionPath(lang, collectionId),
          kind: 'collection',
          layout: collectionId === 'picks' ? 'poster' : 'landscape',
          cards,
        });
      }
    }
  }

  return rows;
}

export function getHeroCards(catalog: Catalog, viewer: Viewer, page: PageKey): CardView[] {
  const highlighted = catalog.works
    .filter((work) => pageMatches(page, work) && typeof work.highlight === 'number' && work.highlight > 0)
    .sort((a, b) => (a.highlight ?? 0) - (b.highlight ?? 0) || Date.parse(b.addedAt) - Date.parse(a.addedAt));

  const cards: CardView[] = [];
  for (const work of highlighted) {
    const card = buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
    if (card && card.eligibleLinks.length > 0) cards.push(card);
    if (cards.length >= 5) break;
  }

  if (cards.length === 0 && page !== 'home') {
    const fallback = cardsForPage(catalog, viewer, page)[0];
    if (fallback) cards.push(fallback);
  }
  return cards;
}

export function getCollectionView(
  catalog: Catalog,
  viewer: Viewer,
  id: string,
): { collection: Collection; cards: CardView[] } | null {
  const collection = catalog.collectionsById.get(id);
  if (!collection || !isCollectionActive(collection, viewer.now)) return null;
  return { collection, cards: collectionCards(catalog, viewer, id) };
}

// ---------------------------------------------------------------------------
// Title / detail helpers
// ---------------------------------------------------------------------------

export function getWorkBySlug(catalog: Catalog, slug: string): Work | undefined {
  return catalog.worksById.get(`movie:${slug}`) ?? catalog.worksById.get(`series:${slug}`);
}

export function getSeriesEpisodes(catalog: Catalog, seriesId: string): Episode[] {
  return catalog.episodesBySeries.get(seriesId) ?? [];
}

export function getEligibleLinkViews(
  catalog: Catalog,
  links: Link[],
  viewer: Viewer,
  options: { includeEpisodeLabel?: boolean } = {},
): LinkView[] {
  return links
    .filter((link) => isLinkEligible(link, viewer))
    .map((link) => toLinkView(link, catalog, viewer, options));
}

export function getWorkCard(
  catalog: Catalog,
  viewer: Viewer,
  work: Work,
): CardView | null {
  return buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
}

export function getEpisodeCard(
  catalog: Catalog,
  viewer: Viewer,
  episode: Episode,
): CardView | null {
  return buildCardView(catalog, { kind: 'episode', id: episode.id }, viewer);
}

export function getRelatedCards(
  catalog: Catalog,
  viewer: Viewer,
  work: Work,
  limit = 8,
): CardView[] {
  const workThemes = new Set(work.themes);
  const workCountries = new Set(work.originCountries ?? []);
  const workPeople = new Set([
    ...(work.credits?.cast ?? []).map((p) => p.id),
    ...(work.credits?.crew ?? []).map((p) => p.id),
  ]);

  const scored: { card: CardView; score: number }[] = [];
  for (const candidate of catalog.works) {
    if (candidate.id === work.id) continue;
    const card = buildCardView(catalog, { kind: 'work', id: candidate.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;

    let score = 0;
    for (const theme of candidate.themes) {
      if (workThemes.has(theme)) score += 4;
    }
    if (candidate.kind === work.kind) score += 2;
    for (const country of candidate.originCountries ?? []) {
      if (workCountries.has(country)) score += 1.5;
    }
    const candidatePeople = [
      ...(candidate.credits?.cast ?? []).map((p) => p.id),
      ...(candidate.credits?.crew ?? []).map((p) => p.id),
    ];
    for (const id of candidatePeople) {
      if (workPeople.has(id)) score += 6;
    }
    scored.push({ card, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Date.parse(b.card.addedAt ?? '') - Date.parse(a.card.addedAt ?? ''),
  );

  return scored.slice(0, limit).map((entry) => entry.card);
}

// ---------------------------------------------------------------------------
// Live directory
// ---------------------------------------------------------------------------

export function isLiveEntryEligible(entry: LiveEntry, viewer: Pick<Viewer, 'country'>): boolean {
  if (entry.availability.state === 'ended') return false;
  return isRegionEligible(entry.availability, viewer.country);
}

export function getEligibleLive(catalog: Catalog, viewer: Viewer): LiveEntry[] {
  return catalog.live.filter((entry) => isLiveEntryEligible(entry, viewer));
}

// ---------------------------------------------------------------------------
// Search index (per viewer country, only eligible works)
// ---------------------------------------------------------------------------

export interface SearchItem {
  id: string;
  href: string;
  kind: 'movie' | 'series';
  title: string;
  originalTitle?: string;
  year?: number;
  description: string;
  themes: string[];
  channels: string[];
  image?: string;
  leavingSoon: boolean;
  latestEndsAt?: string;
  latestTimeLeftText?: string;
  /** TMDB person ids, used for person-filtered searches from cast/crew boxes. */
  castIds: number[];
  crewIds: number[];
  /** All credit names; included in the free-text search index. */
  peopleNames: string[];
}

export function buildSearchItems(catalog: Catalog, viewer: Viewer): SearchItem[] {
  const items: SearchItem[] = [];
  for (const work of catalog.works) {
    const card = buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;
    const cast = work.credits?.cast ?? [];
    const crew = work.credits?.crew ?? [];
    const uniqueIds = (people: { id: number }[]) =>
      Array.from(new Set(people.map((person) => Number(person.id)).filter((id) => Number.isFinite(id))));
    const peopleNames = Array.from(new Set([...cast, ...crew].map((person) => person.name).filter(Boolean)));
    items.push({
      id: work.id,
      href: card.href,
      kind: work.kind,
      title: card.title,
      year: card.year,
      description: card.description,
      themes: work.themes.map((theme) => THEME_LABELS[theme][viewer.lang]),
      channels: Array.from(new Set(card.eligibleLinks.map((view) => view.link.channel))),
      image: card.image?.src,
      leavingSoon: card.leavingSoon,
      latestEndsAt: card.latestEndsAt,
      latestTimeLeftText: card.latestTimeLeft ? formatTimeLeft(card.latestTimeLeft, viewer.lang) : undefined,
      castIds: uniqueIds(cast),
      crewIds: uniqueIds(crew),
      peopleNames,
    });
  }
  return items;
}

export const THEME_LABELS: Record<Theme, Record<Lang, string>> = {
  documentary: { de: 'Dokumentation', en: 'Documentary' },
  music: { de: 'Musik', en: 'Music' },
  culture: { de: 'Kultur', en: 'Culture' },
};

export function themeLabel(theme: Theme, lang: Lang): string {
  return THEME_LABELS[theme]?.[lang] ?? theme;
}

// ---------------------------------------------------------------------------
// Formatting helpers used by components
// ---------------------------------------------------------------------------

export function formatCardTimeLeft(view: LinkView, lang: Lang): string {
  return formatTimeLeft(view.timeLeft, lang) || t(lang, 'tableUnknown');
}

export function findCollectionItemTarget(item: CollectionItem): CardTarget {
  return item.target.kind === 'episode'
    ? { kind: 'episode', id: item.target.id }
    : { kind: 'work', id: item.target.id };
}
