import type { Database } from '@bunny.net/database-client';
import { readCatalogFingerprint, readCatalogParts, type CatalogParts } from './catalog-db';
import { getTrendingWorkIds } from './stats';
import type {
  Availability,
  Collection,
  CollectionItem,
  Episode,
  Lang,
  Link,
  LiveEntry,
  PageConfig,
  Person,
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

/** Empty catalog returned before Bunny Database loads (no YAML fallback). */
function emptyCatalog(): Catalog {
  return assembleCatalog({
    works: [],
    episodes: [],
    links: [],
    collections: [],
    pages: new Map(),
    live: [],
    loadedFiles: [],
  });
}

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
  peopleById: Map<number, Person>;
  demoMode: boolean;
  featuredCollectionId?: string;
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

/**
 * Build the indexed `Catalog` from plain entity arrays read from Bunny Database.
 */
export function assembleCatalog(parts: CatalogParts & { loadedFiles: string[] }): Catalog {
  const { works, episodes, links, collections, pages, live, people = [], demoMode = true, featuredCollectionId, loadedFiles } = parts;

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

  const peopleById = new Map<number, Person>();
  for (const person of people) {
    if (person?.id) peopleById.set(person.id, person);
  }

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
    peopleById,
    demoMode,
    featuredCollectionId,
    loadedFiles,
  };
}

let catalogCache: Catalog | null = null;
let catalogLoadedAt = 0;
let catalogFingerprint: string | null = null;
let inFlightRefresh: Promise<void> | null = null;
let trendingWorkIdsCache: string[] = [];
const searchItemsCache = new Map<string, { at: number; items: SearchItem[] }>();

/** How long one Edge Script isolate keeps the DB catalog before re-reading it. */
export const CATALOG_DB_TTL_MS = import.meta.env.DEV ? 0 : 60_000;

export function getCatalog(): Catalog {
  return catalogCache ?? emptyCatalog();
}

export function isDemoMode(catalog: Catalog = getCatalog()): boolean {
  return catalog.demoMode;
}

/**
 * Rebuild the catalog from the normalized Bunny Database tables at most every
 * `maxAgeMs`. When warm, checks a cheap 1-query fingerprint first so unchanged
 * isolates skip the full table reload. Concurrent callers share one in-flight
 * refresh. No YAML fallback is used.
 */
export async function refreshCatalogFromDb(db: Database, maxAgeMs: number = CATALOG_DB_TTL_MS): Promise<void> {
  if (catalogCache && Date.now() - catalogLoadedAt < maxAgeMs) return;
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = (async () => {
    try {
      if (catalogCache && catalogFingerprint !== null) {
        const [nextFingerprint, trendingIds] = await Promise.all([
          readCatalogFingerprint(db).catch(() => null),
          getTrendingWorkIds(db, 14, MAX_ROW_CARDS, 3).catch(() => trendingWorkIdsCache),
        ]);
        trendingWorkIdsCache = trendingIds;
        if (nextFingerprint !== null && nextFingerprint === catalogFingerprint) {
          catalogLoadedAt = Date.now();
          return;
        }
      }

      const [parts, trendingIds, nextFingerprint] = await Promise.all([
        readCatalogParts(db),
        getTrendingWorkIds(db, 14, MAX_ROW_CARDS, 3).catch(() => [] as string[]),
        readCatalogFingerprint(db).catch(() => null),
      ]);
      const loadedFiles = [
        ...parts.works.map((work) => `db:works/${work.id}`),
        ...parts.episodes.map((episode) => `db:episodes/${episode.id}`),
        ...parts.links.map((link) => `db:links/${link.id}`),
        ...parts.collections.map((collection) => `db:collections/${collection.id}`),
        ...parts.live.map((entry) => `db:live/${entry.id}`),
      ];
      catalogCache = assembleCatalog({ ...parts, loadedFiles });
      trendingWorkIdsCache = trendingIds;
      catalogFingerprint = nextFingerprint;
      catalogLoadedAt = Date.now();
      searchItemsCache.clear();
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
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
  return isLinkActive(link, viewer.now);
}

/** Collect deduplicated, sorted ISO country codes from active links' availability. */
export function collectAvailableCountries(views: LinkView[]): string[] {
  const codes = new Set<string>();
  for (const view of views) {
    const mode = view.link.availability.regionMode ?? 'unknown';
    if (mode === 'only') {
      for (const region of view.link.availability.regions ?? []) {
        const code = region.trim().toUpperCase();
        if (code && code !== 'XX') codes.add(code);
      }
    }
  }
  return Array.from(codes).sort();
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
  trailers?: Work['trailers'];
  channelLabels: string[];
  availableCountries: string[];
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
  // so partial overlap across broadcasters (e.g. Ep 1-4 vs Ep 3-4) is clear in modals,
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
    trailers: isEpisode
      ? (episode.trailer ? [episode.trailer] : work.trailers)
      : (work.trailers && work.trailers.length > 0 ? work.trailers : (work.trailer ? [work.trailer] : undefined)),
    channelLabels: Array.from(new Set(eligible.map((view) => view.link.channel))),
    availableCountries: collectAvailableCountries(eligible),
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

export const MAX_ROW_CARDS = 10;

export const DEFAULT_HOME_ROWS = [
  'trending',
  'newest',
  'leaving-soon',
  'section:movies',
  'section:series',
  'section:documentary',
  'section:music',
  'section:culture',
];

export function getPageRows(catalog: Catalog, viewer: Viewer, page: PageKey): RowView[] {
  const lang = viewer.lang;
  const config = catalog.pages.get(page);
  const specs = config?.rows ?? (page === 'home' ? DEFAULT_HOME_ROWS : ['newest', 'leaving-soon']);
  const rows: RowView[] = [];

  for (const rawSpec of specs) {
    const [spec, scopeRaw] = rawSpec.split('|');
    const scope = scopeRaw && (PAGE_KEYS as readonly string[]).includes(scopeRaw) ? (scopeRaw as PageKey) : undefined;

    if (spec === 'trending') {
      const targetPage = scope ?? page;
      const cards: CardView[] = [];
      for (const workId of trendingWorkIdsCache) {
        const work = catalog.worksById.get(workId);
        if (!work || !pageMatches(targetPage, work)) continue;
        const card = buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
        if (card && card.eligibleLinks.length > 0) cards.push(card);
        if (cards.length >= MAX_ROW_CARDS) break;
      }
      if (cards.length >= 3) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: lang === 'de' ? 'Aktuell beliebt' : 'Trending now',
          kind: 'system',
          layout: 'landscape',
          cards,
        });
      }
    } else if (spec === 'newest') {
      const cards = cardsForPage(catalog, viewer, scope ?? page).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `${rawSpec}:${rows.length}`,
          title: t(lang, 'rowNewest'),
          kind: 'system',
          layout: 'landscape',
          cards,
        });
      }
    } else if (spec === 'leaving-soon') {
      const cards = cardsForPage(catalog, viewer, scope ?? page, 'leaving').slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) rows.push({ id: `${rawSpec}:${rows.length}`, title: t(lang, 'rowLeaving'), kind: 'system', layout: 'ranked', cards });
    } else if (spec.startsWith('section:')) {
      const section = spec.slice('section:'.length) as SectionKey;
      if (!SECTION_KEYS.includes(section)) continue;
      const cards = cardsForPage(catalog, viewer, section).slice(0, MAX_ROW_CARDS);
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
      const cards = collectionCards(catalog, viewer, collectionId, scope).slice(0, MAX_ROW_CARDS);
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

  if (page === 'home' && catalog.featuredCollectionId) {
    const featuredId = catalog.featuredCollectionId;
    const alreadyInRows = specs.some((s) => s === `collection:${featuredId}` || s.startsWith(`collection:${featuredId}|`));
    const featuredCol = !alreadyInRows ? catalog.collectionsById.get(featuredId) : undefined;
    if (featuredCol && isCollectionActive(featuredCol, viewer.now)) {
      const cards = collectionCards(catalog, viewer, featuredId).slice(0, MAX_ROW_CARDS);
      if (cards.length > 0) {
        rows.push({
          id: `collection:${featuredId}:${rows.length}`,
          title: localized(featuredCol.title, lang, featuredId),
          href: collectionPath(lang, featuredId),
          kind: 'collection',
          layout: featuredId === 'picks' ? 'poster' : 'landscape',
          cards,
        });
      }
    }
  }

  return rows;
}

export function getHeroCards(catalog: Catalog, viewer: Viewer, page: PageKey): CardView[] {
  // Primary source: collection:picks (keeps picks exclusively in the hero slider)
  if (page === 'home' && catalog.collectionsById.has('picks')) {
    const pickCards = collectionCards(catalog, viewer, 'picks', page).slice(0, 5);
    if (pickCards.length > 0) return pickCards;
  }

  const highlighted = catalog.works
    .filter((work) => pageMatches(page, work) && Boolean(work.highlight))
    .sort((a, b) => Date.parse(b.addedAt) - Date.parse(a.addedAt));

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

function resolveCollectionTargetImage(
  catalog: Catalog,
  target: { kind: 'work' | 'episode'; id: string } | undefined,
): { backdropPath?: string; posterPath?: string } | null {
  if (!target?.id) return null;
  if (target.kind === 'episode') {
    const ep = catalog.episodesById.get(target.id);
    const series = ep ? catalog.worksById.get(ep.seriesId) : undefined;
    const backdropPath = ep?.images?.backdropPath ?? ep?.images?.stillPath ?? series?.images?.backdropPath;
    const posterPath = ep?.images?.posterPath ?? series?.images?.posterPath;
    return backdropPath || posterPath ? { backdropPath, posterPath } : null;
  }
  const work = catalog.worksById.get(target.id);
  if (!work?.images) return null;
  const { backdropPath, posterPath } = work.images;
  return backdropPath || posterPath ? { backdropPath, posterPath } : null;
}

export function getCollectionCoverImage(
  catalog: Catalog,
  collection: Collection,
): { backdropPath?: string; posterPath?: string } | null {
  const explicit = resolveCollectionTargetImage(catalog, collection.coverTarget);
  if (explicit) return explicit;
  for (const item of collection.items ?? []) {
    const img = resolveCollectionTargetImage(catalog, item.target);
    if (img) return img;
  }
  return null;
}

export interface CollectionSummaryView {
  collection: Collection;
  itemCount: number;
  cover: { backdropPath?: string; posterPath?: string } | null;
}

export function getCollectionsIndexView(catalog: Catalog, viewer: Viewer): CollectionSummaryView[] {
  return catalog.collections
    .filter((c) => isCollectionActive(c, viewer.now))
    .map((collection) => ({
      collection,
      itemCount: collectionCards(catalog, viewer, collection.id).length,
      cover: getCollectionCoverImage(catalog, collection),
    }));
}

export function getCollectionView(
  catalog: Catalog,
  viewer: Viewer,
  id: string,
): { collection: Collection; cards: CardView[]; cover: { backdropPath?: string; posterPath?: string } | null } | null {
  const collection = catalog.collectionsById.get(id);
  if (!collection || !isCollectionActive(collection, viewer.now)) return null;
  return {
    collection,
    cards: collectionCards(catalog, viewer, id),
    cover: getCollectionCoverImage(catalog, collection),
  };
}

// ---------------------------------------------------------------------------
// Title / detail helpers
// ---------------------------------------------------------------------------

export interface PersonCreditCard {
  card: CardView;
  role: 'cast' | 'crew';
  label: string;
}

/**
 * Look up a person by TMDB ID and return all eligible catalog titles they
 * appear in. Works even when the `people` table row has not been enriched yet
 * (falls back to name/profilePath from `credits`).
 */
export function getPersonView(
  catalog: Catalog,
  viewer: Viewer,
  personId: number,
): { person: Person; credits: PersonCreditCard[] } | null {
  const stored = catalog.peopleById.get(personId);
  const credits: PersonCreditCard[] = [];
  let fallbackName = '';
  let fallbackProfile: string | undefined;

  for (const work of catalog.works) {
    const castHit = work.credits?.cast?.find((p) => p.id === personId);
    const crewHit = work.credits?.crew?.find((p) => p.id === personId);
    if (!castHit && !crewHit) continue;

    if (!fallbackName) fallbackName = castHit?.name || crewHit?.name || '';
    if (!fallbackProfile) fallbackProfile = castHit?.profilePath || crewHit?.profilePath;

    const card = buildCardView(catalog, { kind: 'work', id: work.id }, viewer);
    if (!card || card.eligibleLinks.length === 0) continue;

    if (castHit) {
      credits.push({
        card,
        role: 'cast',
        label: castHit.character
          ? `${viewer.lang === 'de' ? 'als' : 'as'} ${castHit.character}`
          : (viewer.lang === 'de' ? 'Besetzung' : 'Cast'),
      });
    } else if (crewHit) {
      credits.push({
        card,
        role: 'crew',
        label: crewHit.job || crewHit.department || 'Crew',
      });
    }
  }

  if (!stored && credits.length === 0 && !fallbackName) return null;

  const person: Person = stored ?? {
    id: personId,
    name: fallbackName || `#${personId}`,
    profilePath: fallbackProfile,
    knownForDepartment: credits.some((c) => c.role === 'cast') ? 'Acting' : undefined,
  };
  return { person, credits };
}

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
  const workGenres = new Set(work.genres ?? []);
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
    for (const genre of candidate.genres ?? []) {
      if (workGenres.has(genre)) score += 3;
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
  genres: string[];
  channels: string[];
  audioLanguages: string[];
  subtitleLanguages: string[];
  qualities: string[];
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
  const canCache = catalog === catalogCache && CATALOG_DB_TTL_MS > 0;
  const cacheKey = `${viewer.lang}:${viewer.country ?? 'none'}`;
  if (canCache) {
    const cached = searchItemsCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CATALOG_DB_TTL_MS) return cached.items;
  }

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
      genres: work.genres ?? [],
      channels: Array.from(new Set(card.eligibleLinks.map((view) => view.link.channel))),
      audioLanguages: Array.from(
        new Set(
          card.eligibleLinks.flatMap((view) =>
            (view.link.technical?.audio ?? []).map((track) => track.language.toLowerCase()),
          ),
        ),
      ).sort(),
      subtitleLanguages: Array.from(
        new Set(
          card.eligibleLinks.flatMap((view) =>
            (view.link.technical?.subtitles ?? []).map((code) => code.toLowerCase()),
          ),
        ),
      ).sort(),
      qualities: Array.from(
        new Set(
          card.eligibleLinks
            .map((view) => view.link.technical?.quality)
            .filter((q): q is NonNullable<typeof q> => Boolean(q)),
        ),
      ),
      image: card.image?.src,
      leavingSoon: card.leavingSoon,
      latestEndsAt: card.latestEndsAt,
      latestTimeLeftText: card.latestTimeLeft ? formatTimeLeft(card.latestTimeLeft, viewer.lang) : undefined,
      castIds: uniqueIds(cast),
      crewIds: uniqueIds(crew),
      peopleNames,
    });
  }
  if (canCache) {
    searchItemsCache.set(cacheKey, { at: Date.now(), items });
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
