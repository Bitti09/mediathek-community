import type { Database } from '@bunny.net/database-client';
import { readCatalogFingerprint, readCatalogParts, type CatalogParts } from './catalog-db';
import {
  THEME_LABELS,
  collectAvailableCountries,
  isLinkActive,
  isLinkEligible,
  isLiveEntryEligible,
  isRegionEligible,
  themeLabel,
} from './catalog-eligibility';
import {
  getPersonViewFromCatalog,
  getRelatedCardsFromCatalog,
  type PersonCreditCard,
} from './catalog-detail';
import {
  DEFAULT_HOME_ROWS,
  MAX_ROW_CARDS,
  getCollectionCoverImage,
  getCollectionsIndexViewFromCatalog,
  getCollectionViewFromCatalog,
  getHeroCardsFromCatalog,
  getPageRowsFromCatalog,
  isCollectionActive,
  type CollectionSummaryView,
  type RowLayout,
  type RowView,
} from './catalog-rows';
import {
  buildSearchItemsFromCatalog,
  clearSearchItemsCache,
  type SearchItem,
} from './catalog-search';
import { getTrendingWorkIds } from './stats';
import type {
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
import { formatExactEnd, formatTimeLeft, getTimeLeft, remainingMs, SOON_MS, type TimeLeft } from './time';
import { imageSource, type ImageSource } from './images';
import type { PageKey } from './sections';
import { episodePath, titlePath } from './routes';
import type { Viewer } from './viewer';

const FOURTEEN_DAYS = SOON_MS;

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
const DEFAULT_ENABLED_SOURCES = ['wikidata', 'tvmaze', 'tvdb', 'trakt', 'tmdb'];
let enabledSourcesCache: string[] = [...DEFAULT_ENABLED_SOURCES];
let trendingWorkIdsCache: string[] = [];

async function readEnabledSources(db: Database): Promise<string[]> {
  try {
    const res = await db.batch([
      db.prepare('SELECT provider FROM source_config WHERE enabled = 1 ORDER BY priority ASC, provider ASC'),
    ]);
    const rows = res[0]?.rows ?? [];
    return rows.map((r: any) => String(r.provider)).filter(Boolean);
  } catch {
    return [...DEFAULT_ENABLED_SOURCES];
  }
}

export function getEnabledSources(): string[] {
  return enabledSourcesCache;
}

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
        const [nextFingerprint, trendingIds, enabledSources] = await Promise.all([
          readCatalogFingerprint(db).catch(() => null),
          getTrendingWorkIds(db, 14, MAX_ROW_CARDS, 3).catch(() => trendingWorkIdsCache),
          readEnabledSources(db),
        ]);
        trendingWorkIdsCache = trendingIds;
        enabledSourcesCache = enabledSources;
        if (nextFingerprint !== null && nextFingerprint === catalogFingerprint) {
          catalogLoadedAt = Date.now();
          return;
        }
      }

      const [parts, trendingIds, nextFingerprint, enabledSources] = await Promise.all([
        readCatalogParts(db),
        getTrendingWorkIds(db, 14, MAX_ROW_CARDS, 3).catch(() => [] as string[]),
        readCatalogFingerprint(db).catch(() => null),
        readEnabledSources(db),
      ]);
      enabledSourcesCache = enabledSources;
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
      clearSearchItemsCache();
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

// ---------------------------------------------------------------------------
// Link eligibility and views (re-exported from ./catalog-eligibility)
// ---------------------------------------------------------------------------
export {
  THEME_LABELS,
  collectAvailableCountries,
  isLinkActive,
  isLinkEligible,
  isLiveEntryEligible,
  isRegionEligible,
  themeLabel,
};

export interface LinkView {
  link: Link;
  timeLeft: TimeLeft | null;
  remainingMs: number | null;
  exactEnd: string | null;
  episodeLabel?: string;
  unverified: boolean;
  regionEligible: boolean;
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
    regionEligible: isRegionEligible(link.availability, viewer.country),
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
  const inRegion = views.filter((view) => view.regionEligible);
  const pool = inRegion.length > 0 ? inRegion : views;
  const known = pool
    .filter((view) => view.remainingMs !== null && view.remainingMs > 0)
    .sort((a, b) => (b.remainingMs ?? 0) - (a.remainingMs ?? 0));
  return known[0] ?? pool[0];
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
  primaryRegionEligible: boolean;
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
    primaryRegionEligible: primaryLink ? primaryLink.regionEligible : true,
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

// ---------------------------------------------------------------------------
// Rows, hero & collections (re-exported from ./catalog-rows)
// ---------------------------------------------------------------------------
export {
  DEFAULT_HOME_ROWS,
  MAX_ROW_CARDS,
  getCollectionCoverImage,
  isCollectionActive,
  type CollectionSummaryView,
  type RowLayout,
  type RowView,
};

export function getPageRows(catalog: Catalog, viewer: Viewer, page: PageKey): RowView[] {
  return getPageRowsFromCatalog(catalog, viewer, page, trendingWorkIdsCache, buildCardView);
}

export function getHeroCards(catalog: Catalog, viewer: Viewer, page: PageKey): CardView[] {
  return getHeroCardsFromCatalog(catalog, viewer, page, buildCardView);
}

export function getCollectionsIndexView(catalog: Catalog, viewer: Viewer): CollectionSummaryView[] {
  return getCollectionsIndexViewFromCatalog(catalog, viewer, buildCardView);
}

export function getCollectionView(
  catalog: Catalog,
  viewer: Viewer,
  id: string,
): { collection: Collection; cards: CardView[]; cover: { backdropPath?: string; posterPath?: string } | null } | null {
  return getCollectionViewFromCatalog(catalog, viewer, id, buildCardView);
}

// ---------------------------------------------------------------------------
// Title / detail helpers (re-exported from ./catalog-detail)
// ---------------------------------------------------------------------------
export type { PersonCreditCard };

export function getPersonView(
  catalog: Catalog,
  viewer: Viewer,
  personId: number,
): { person: Person; credits: PersonCreditCard[] } | null {
  return getPersonViewFromCatalog(catalog, viewer, personId, buildCardView);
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
  return getRelatedCardsFromCatalog(catalog, viewer, work, buildCardView, limit);
}

// ---------------------------------------------------------------------------
// Live directory & search index (re-exported from ./catalog-search)
// ---------------------------------------------------------------------------

export function getEligibleLive(catalog: Catalog, viewer: Viewer): LiveEntry[] {
  return catalog.live.filter((entry) => isLiveEntryEligible(entry, viewer));
}

export type { SearchItem };

export function buildSearchItems(catalog: Catalog, viewer: Viewer): SearchItem[] {
  return buildSearchItemsFromCatalog(
    catalog,
    viewer,
    buildCardView,
    catalog === catalogCache ? CATALOG_DB_TTL_MS : 0,
  );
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
