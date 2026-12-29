import type { Database } from '@bunny.net/database-client';
import type { PageKey } from './sections';
import type {
  Availability,
  AudioTrack,
  Collection,
  CollectionItem,
  CreditPerson,
  Credits,
  Episode,
  Link,
  LiveEntry,
  PageConfig,
  Person,
  Technical,
  Theme,
  Work,
} from './types';

/** The typed entities one catalog is assembled from (see `assembleCatalog`). */
export interface CatalogParts {
  works: Work[];
  episodes: Episode[];
  links: Link[];
  collections: Collection[];
  pages: Map<PageKey, PageConfig>;
  live: LiveEntry[];
  people?: Person[];
  demoMode?: boolean;
  featuredCollectionId?: string;
}

interface PersonRow {
  id: number;
  name: string;
  biography_de: string | null;
  biography_en: string | null;
  birthday: string | null;
  deathday: string | null;
  place_of_birth: string | null;
  known_for_department: string | null;
  profile_path: string | null;
  imdb_id: string | null;
  homepage: string | null;
  tmdb_fetched_at: string | null;
}

interface WorkRow {
  id: string;
  kind: string;
  title_de: string | null;
  title_en: string | null;
  description_de: string | null;
  description_en: string | null;
  year: number | null;
  first_air_year: number | null;
  total_seasons?: number | null;
  total_episodes?: number | null;
  age_rating?: string | null;
  runtime_minutes: number | null;
  highlight: number | null;
  added_at: string;
  tmdb_type: string | null;
  tmdb_id: number | null;
  tmdb_matched_by: string | null;
  tmdb_fetched_at: string | null;
  backdrop_path: string | null;
  poster_path: string | null;
  still_path: string | null;
  trailer_provider: string | null;
  trailer_key: string | null;
  trailer_language: string | null;
  trailer_official: number | null;
}

interface EpisodeRow {
  id: string;
  series_id: string;
  season: number;
  episode: number;
  title_de: string | null;
  title_en: string | null;
  description_de: string | null;
  description_en: string | null;
  air_date: string | null;
  added_at: string | null;
  tmdb_series_id: number | null;
  tmdb_season_number: number | null;
  tmdb_episode_number: number | null;
  tmdb_fetched_at: string | null;
  backdrop_path: string | null;
  poster_path: string | null;
  still_path: string | null;
  trailer_provider: string | null;
  trailer_key: string | null;
  trailer_language: string | null;
  trailer_official: number | null;
}

interface LinkRow {
  id: string;
  broadcaster: string;
  channel: string;
  source_id: string;
  official_url: string;
  target_work_id: string | null;
  target_episode_id: string | null;
  first_seen_at: string | null;
  avail_ends_at: string | null;
  avail_declared_end: string | null;
  avail_timezone: string | null;
  avail_region_mode: string | null;
  avail_reachable: number | null;
  avail_state: string | null;
  avail_observed_at: string | null;
  quality: string | null;
}

interface CollectionRow {
  id: string;
  title_de: string | null;
  title_en: string | null;
  description_de: string | null;
  description_en: string | null;
  active_from: string | null;
  active_until: string | null;
}

interface LiveRow {
  id: string;
  broadcaster: string;
  channel: string;
  language: string | null;
  origin_country: string | null;
  official_url: string | null;
  avail_ends_at: string | null;
  avail_declared_end: string | null;
  avail_timezone: string | null;
  avail_region_mode: string | null;
  avail_reachable: number | null;
  avail_state: string | null;
  avail_observed_at: string | null;
}

interface AvailabilityColumns {
  avail_ends_at: string | null;
  avail_declared_end: string | null;
  avail_timezone: string | null;
  avail_region_mode: string | null;
  avail_reachable: number | null;
  avail_state: string | null;
  avail_observed_at: string | null;
}

function text(value: string | null): string | undefined {
  return value ?? undefined;
}

function bool(value: number | null): boolean | undefined {
  return value == null ? undefined : value === 1;
}

function localized(de: string | null, en: string | null): { de?: string; en?: string } | undefined {
  const out: { de?: string; en?: string } = {};
  if (de != null) out.de = de;
  if (en != null) out.en = en;
  return Object.keys(out).length > 0 ? out : undefined;
}

function groupByParent<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id) ?? [];
    list.push(row);
    map.set(id, list);
  }
  return map;
}

function availabilityFrom(row: AvailabilityColumns, regions: string[]): Availability {
  const out: Availability = {};
  const endsAt = text(row.avail_ends_at);
  const declaredEnd = text(row.avail_declared_end);
  const timezone = text(row.avail_timezone);
  const regionMode = text(row.avail_region_mode) as Availability['regionMode'];
  const reachable = bool(row.avail_reachable);
  const state = text(row.avail_state) as Availability['state'];
  const observedAt = text(row.avail_observed_at);
  if (endsAt !== undefined) out.endsAt = endsAt;
  if (declaredEnd !== undefined) out.declaredEnd = declaredEnd;
  if (timezone !== undefined) out.timezone = timezone;
  if (regionMode !== undefined) out.regionMode = regionMode;
  if (regions.length > 0) out.regions = regions;
  if (reachable !== undefined) out.reachable = reachable;
  if (state !== undefined) out.state = state;
  if (observedAt !== undefined) out.observedAt = observedAt;
  return out;
}

function trailerFrom(
  provider: string | null,
  key: string | null,
  language: string | null,
  official: number | null,
): Work['trailer'] {
  if (provider == null || key == null) return undefined;
  const out: NonNullable<Work['trailer']> = { provider, key };
  const lang = text(language);
  const isOfficial = bool(official);
  if (lang !== undefined) out.language = lang;
  if (isOfficial !== undefined) out.official = isOfficial;
  return out;
}

function imagesFrom(
  backdrop: string | null,
  poster: string | null,
  still: string | null,
): Work['images'] {
  const out: NonNullable<Work['images']> = {};
  const backdropPath = text(backdrop);
  const posterPath = text(poster);
  const stillPath = text(still);
  if (backdropPath !== undefined) out.backdropPath = backdropPath;
  if (posterPath !== undefined) out.posterPath = posterPath;
  if (stillPath !== undefined) out.stillPath = stillPath;
  return Object.keys(out).length > 0 ? out : undefined;
}

interface ThemeRow {
  work_id: string;
  theme: string;
}

interface TagRow {
  work_id: string;
  tag: string;
}

interface GenreRow {
  work_id: string;
  genre: string;
}

interface WorkTrailerRow {
  work_id: string;
  position: number;
  provider: string;
  key: string;
  name: string | null;
  type: string | null;
  language: string | null;
  official: number | null;
}

interface CountryRow {
  work_id: string;
  country: string;
}

interface BroadcasterSeriesRow {
  work_id: string;
  broadcaster: string;
  series_id: string;
}

interface CreditRow {
  work_id: string;
  role: string;
  position: number;
  person_id: number | null;
  name: string;
  character: string | null;
  job: string | null;
  department: string | null;
  profile_path: string | null;
}

function creditFrom(row: CreditRow): CreditPerson {
  const out: Record<string, unknown> = { name: row.name };
  if (row.person_id != null) out.id = row.person_id;
  const character = text(row.character);
  const job = text(row.job);
  const department = text(row.department);
  const profilePath = text(row.profile_path);
  if (character !== undefined) out.character = character;
  if (job !== undefined) out.job = job;
  if (department !== undefined) out.department = department;
  if (profilePath !== undefined) out.profilePath = profilePath;
  // `id` is optional at runtime (TitlePage filters people without one); the
  // domain type assumes TMDB always supplies it.
  return out as unknown as CreditPerson;
}

const ACTIVE_LINKS_SUBQUERY = "SELECT id FROM links WHERE avail_state IS NULL OR avail_state != 'ended'";

/**
 * Cheap single-query fingerprint covering every entity table's row count and
 * latest `updated_at`. Lets warm isolates skip the full 20-table reload when
 * nothing has changed.
 */
export async function readCatalogFingerprint(db: Database): Promise<string> {
  const rows = await db
    .prepare<{ tbl: string; cnt: number; max_u: string | null }>(
      `SELECT 'w' AS tbl, COUNT(*) AS cnt, MAX(updated_at) AS max_u FROM works
       UNION ALL SELECT 'e', COUNT(*), MAX(updated_at) FROM episodes
       UNION ALL SELECT 'l', COUNT(*), MAX(updated_at) FROM links
       UNION ALL SELECT 'c', COUNT(*), MAX(updated_at) FROM collections
       UNION ALL SELECT 'p', COUNT(*), MAX(updated_at) FROM pages
       UNION ALL SELECT 'v', COUNT(*), MAX(updated_at) FROM live_entries`,
    )
    .all();
  return (rows ?? []).map((r) => `${r.tbl}:${r.cnt}:${r.max_u ?? ''}`).join('|');
}

/**
 * Read every catalog table and rebuild the domain entities. The result feeds
 * `assembleCatalog`, so serving from the DB behaves exactly like the bundled
 * YAML. All reads happen in one batched transaction (with a fallback only if
 * optional migration tables are missing).
 */
export async function readCatalogParts(db: Database): Promise<CatalogParts> {
  const baseStatements = [
    db.prepare<WorkRow>('SELECT * FROM works'),
    db.prepare<ThemeRow>('SELECT * FROM work_themes ORDER BY work_id, position'),
    db.prepare<TagRow>('SELECT * FROM work_tags ORDER BY work_id, position'),
    db.prepare<CountryRow>('SELECT * FROM work_origin_countries ORDER BY work_id, position'),
    db.prepare<BroadcasterSeriesRow>('SELECT * FROM work_broadcaster_series ORDER BY work_id, position'),
    db.prepare<CreditRow>('SELECT * FROM credits ORDER BY work_id, role, position'),
    db.prepare<EpisodeRow>('SELECT * FROM episodes'),
    db.prepare<LinkRow>("SELECT * FROM links WHERE avail_state IS NULL OR avail_state != 'ended'"),
    db.prepare<{ link_id: string; code: string }>(
      `SELECT * FROM link_regions WHERE link_id IN (${ACTIVE_LINKS_SUBQUERY}) ORDER BY link_id, position`,
    ),
    db.prepare<{ link_id: string; language: string; kind: string; source_tag: string | null }>(
      `SELECT * FROM link_audio WHERE link_id IN (${ACTIVE_LINKS_SUBQUERY}) ORDER BY link_id, position`,
    ),
    db.prepare<{ link_id: string; language: string }>(
      `SELECT * FROM link_subtitles WHERE link_id IN (${ACTIVE_LINKS_SUBQUERY}) ORDER BY link_id, position`,
    ),
    db.prepare<CollectionRow>('SELECT * FROM collections'),
    db.prepare<{
      collection_id: string;
      target_work_id: string | null;
      target_episode_id: string | null;
      note_de: string | null;
      note_en: string | null;
    }>('SELECT * FROM collection_items ORDER BY collection_id, position'),
    db.prepare<{ key: string }>('SELECT * FROM pages'),
    db.prepare<{ page_key: string; row_key: string }>('SELECT * FROM page_rows ORDER BY page_key, position'),
    db.prepare<LiveRow>('SELECT * FROM live_entries'),
    db.prepare<{ live_id: string; topic: string }>('SELECT * FROM live_topics ORDER BY live_id, position'),
    db.prepare<{ live_id: string; code: string }>('SELECT * FROM live_regions ORDER BY live_id, position'),
  ];

  let results;
  let genreRows: GenreRow[] = [];
  let trailerRows: WorkTrailerRow[] = [];
  try {
    results = await db.batch([
      ...baseStatements,
      db.prepare<GenreRow>('SELECT work_id, genre FROM work_genres ORDER BY work_id, position'),
      db.prepare<WorkTrailerRow>(
        'SELECT work_id, position, provider, key, name, type, language, official FROM work_trailers ORDER BY work_id, position',
      ),
    ]);
    genreRows = (results[18]?.rows as GenreRow[]) ?? [];
    trailerRows = (results[19]?.rows as WorkTrailerRow[]) ?? [];
  } catch {
    // Optional tables (work_genres / work_trailers) may not be migrated yet.
    results = await db.batch(baseStatements);
    try {
      genreRows = (await db.prepare<GenreRow>('SELECT work_id, genre FROM work_genres ORDER BY work_id, position').all()) ?? [];
    } catch {}
    try {
      trailerRows = (
        await db.prepare<WorkTrailerRow>(
          'SELECT work_id, position, provider, key, name, type, language, official FROM work_trailers ORDER BY work_id, position',
        ).all()
      ) ?? [];
    } catch {}
  }

  const [
    worksResult,
    themesResult,
    tagsResult,
    countriesResult,
    broadcasterSeriesResult,
    creditsResult,
    episodesResult,
    linksResult,
    linkRegionsResult,
    linkAudioResult,
    linkSubtitlesResult,
    collectionsResult,
    collectionItemsResult,
    pagesResult,
    pageRowsResult,
    liveResult,
    liveTopicsResult,
    liveRegionsResult,
  ] = results as unknown as [
    { rows: WorkRow[] },
    { rows: ThemeRow[] },
    { rows: TagRow[] },
    { rows: CountryRow[] },
    { rows: BroadcasterSeriesRow[] },
    { rows: CreditRow[] },
    { rows: EpisodeRow[] },
    { rows: LinkRow[] },
    { rows: { link_id: string; code: string }[] },
    { rows: { link_id: string; language: string; kind: string; source_tag: string | null }[] },
    { rows: { link_id: string; language: string }[] },
    { rows: CollectionRow[] },
    {
      rows: {
        collection_id: string;
        target_work_id: string | null;
        target_episode_id: string | null;
        note_de: string | null;
        note_en: string | null;
      }[];
    },
    { rows: { key: string }[] },
    { rows: { page_key: string; row_key: string }[] },
    { rows: LiveRow[] },
    { rows: { live_id: string; topic: string }[] },
    { rows: { live_id: string; code: string }[] },
  ];

  const themesByWork = groupByParent(themesResult.rows, (r) => r.work_id);
  const tagsByWork = groupByParent(tagsResult.rows, (r) => r.work_id);
  const countriesByWork = groupByParent(countriesResult.rows, (r) => r.work_id);
  const broadcasterSeriesByWork = groupByParent(broadcasterSeriesResult.rows, (r) => r.work_id);
  const creditsByWork = groupByParent(creditsResult.rows, (r) => r.work_id);
  const linkRegionsByLink = groupByParent(linkRegionsResult.rows, (r) => r.link_id);
  const linkAudioByLink = groupByParent(linkAudioResult.rows, (r) => r.link_id);
  const linkSubtitlesByLink = groupByParent(linkSubtitlesResult.rows, (r) => r.link_id);
  const itemsByCollection = groupByParent(collectionItemsResult.rows, (r) => r.collection_id);
  const rowsByPage = groupByParent(pageRowsResult.rows, (r) => r.page_key);
  const topicsByLive = groupByParent(liveTopicsResult.rows, (r) => r.live_id);
  const regionsByLive = groupByParent(liveRegionsResult.rows, (r) => r.live_id);
  const genresByWork = groupByParent(genreRows, (r) => r.work_id);
  const trailersByWork = groupByParent(trailerRows, (r) => r.work_id);

  const works: Work[] = worksResult.rows.map((row) => {
    const work: Work = {
      id: row.id,
      kind: row.kind as Work['kind'],
      title: localized(row.title_de, row.title_en) ?? {},
      themes: (themesByWork.get(row.id) ?? []).map((r) => r.theme as Theme),
      originCountries: (countriesByWork.get(row.id) ?? []).map((r) => r.country),
      addedAt: row.added_at,
    };
    const description = localized(row.description_de, row.description_en);
    const year = row.year ?? undefined;
    if (row.total_seasons != null) work.totalSeasons = row.total_seasons;
    if (row.total_episodes != null) work.totalEpisodes = row.total_episodes;
    if (row.age_rating) work.ageRating = row.age_rating;
    const firstAirYear = row.first_air_year ?? undefined;
    const runtimeMinutes = row.runtime_minutes ?? undefined;
    const highlight = row.highlight ?? undefined;
    const tags = (tagsByWork.get(row.id) ?? []).map((r) => r.tag);
    const genres = (genresByWork.get(row.id) ?? []).map((r) => r.genre);
    const images = imagesFrom(row.backdrop_path, row.poster_path, row.still_path);
    const trailer = trailerFrom(row.trailer_provider, row.trailer_key, row.trailer_language, row.trailer_official);
    if (description !== undefined) work.description = description;
    if (year !== undefined) work.year = year;
    if (firstAirYear !== undefined) work.firstAirYear = firstAirYear;
    if (runtimeMinutes !== undefined) work.runtimeMinutes = runtimeMinutes;
    if (highlight !== undefined) work.highlight = highlight;
    if (genres.length > 0) work.genres = genres;
    if (tags.length > 0) work.tags = tags;
    if (row.tmdb_type != null && row.tmdb_id != null) {
      work.tmdb = {
        type: row.tmdb_type as 'movie' | 'tv',
        id: row.tmdb_id,
        matchedBy: text(row.tmdb_matched_by),
        fetchedAt: text(row.tmdb_fetched_at),
      };
    }
    if (images !== undefined) work.images = images;
    const workTrailers = (trailersByWork.get(row.id) ?? []).map((t) => ({
      provider: t.provider || 'youtube',
      key: t.key,
      ...(t.name ? { name: t.name } : {}),
      ...(t.type ? { type: t.type } : {}),
      ...(t.language ? { language: t.language } : {}),
      ...(t.official === 1 ? { official: true } : {}),
    }));
    if (workTrailers.length > 0) {
      work.trailers = workTrailers;
      work.trailer = workTrailers[0];
    } else if (trailer !== undefined) {
      work.trailer = trailer;
      work.trailers = [trailer];
    }

    const creditRows = creditsByWork.get(row.id) ?? [];
    if (creditRows.length > 0) {
      const credits: Credits = {
        cast: creditRows.filter((r) => r.role === 'cast').map(creditFrom),
        crew: creditRows.filter((r) => r.role === 'crew').map(creditFrom),
      };
      work.credits = credits;
    }

    const broadcasterSeriesRows = broadcasterSeriesByWork.get(row.id) ?? [];
    if (broadcasterSeriesRows.length > 0) {
      const broadcasterSeriesIds: Record<string, string> = {};
      for (const r of broadcasterSeriesRows) broadcasterSeriesIds[r.broadcaster] = r.series_id;
      work.broadcasterSeriesIds = broadcasterSeriesIds;
    }
    return work;
  });

  const episodes: Episode[] = episodesResult.rows.map((row) => {
    const episode: Episode = {
      id: row.id,
      seriesId: row.series_id,
      season: row.season,
      episode: row.episode,
      title: localized(row.title_de, row.title_en) ?? {},
    };
    const description = localized(row.description_de, row.description_en);
    const airDate = text(row.air_date);
    const addedAt = text(row.added_at);
    if (description !== undefined) episode.description = description;
    if (airDate !== undefined) episode.airDate = airDate;
    if (addedAt !== undefined) episode.addedAt = addedAt;
    if (row.tmdb_series_id != null && row.tmdb_season_number != null && row.tmdb_episode_number != null) {
      episode.tmdb = {
        type: 'tv',
        seriesId: row.tmdb_series_id,
        seasonNumber: row.tmdb_season_number,
        episodeNumber: row.tmdb_episode_number,
        fetchedAt: text(row.tmdb_fetched_at),
      };
    }
    const images = imagesFrom(row.backdrop_path, row.poster_path, row.still_path);
    const trailer = trailerFrom(row.trailer_provider, row.trailer_key, row.trailer_language, row.trailer_official);
    if (images !== undefined) episode.images = images;
    if (trailer !== undefined) episode.trailer = trailer;
    return episode;
  });

  const links: Link[] = linksResult.rows.map((row) => {
    const regions = (linkRegionsByLink.get(row.id) ?? []).map((r) => r.code);
    const audio: AudioTrack[] = (linkAudioByLink.get(row.id) ?? []).map((r) => {
      const track: AudioTrack = { language: r.language, kind: r.kind as AudioTrack['kind'] };
      const sourceTag = text(r.source_tag);
      if (sourceTag !== undefined) track.sourceTag = sourceTag;
      return track;
    });
    const subtitles = (linkSubtitlesByLink.get(row.id) ?? []).map((r) => r.language);
    const technical: Technical = {};
    const quality = text(row.quality) as Technical['quality'];
    if (quality !== undefined) technical.quality = quality;
    if (audio.length > 0) technical.audio = audio;
    if (subtitles.length > 0) technical.subtitles = subtitles;

    const link: Link = {
      id: row.id,
      broadcaster: row.broadcaster,
      channel: row.channel,
      sourceId: row.source_id,
      officialUrl: row.official_url,
      target: row.target_work_id
        ? { kind: 'movie', id: row.target_work_id }
        : { kind: 'episode', id: row.target_episode_id as string },
      availability: availabilityFrom(row, regions),
    };
    const firstSeenAt = text(row.first_seen_at);
    if (firstSeenAt !== undefined) link.firstSeenAt = firstSeenAt;
    if (Object.keys(technical).length > 0) link.technical = technical;
    return link;
  });

  const collections: Collection[] = collectionsResult.rows.map((row) => {
    const collection: Collection = {
      id: row.id,
      title: localized(row.title_de, row.title_en) ?? {},
      items: (itemsByCollection.get(row.id) ?? []).map((r): CollectionItem => {
        const item: CollectionItem = {
          target: r.target_work_id
            ? { kind: 'work', id: r.target_work_id }
            : { kind: 'episode', id: r.target_episode_id as string },
        };
        const note = localized(r.note_de, r.note_en);
        if (note !== undefined) item.note = note;
        return item;
      }),
    };
    const description = localized(row.description_de, row.description_en);
    if (description !== undefined) collection.description = description;
    if (row.active_from != null && row.active_until != null) {
      collection.active = { from: row.active_from, until: row.active_until };
    }
    return collection;
  });

  const pages = new Map<PageKey, PageConfig>();
  for (const row of pagesResult.rows) {
    pages.set(row.key as PageKey, {
      rows: (rowsByPage.get(row.key) ?? []).map((r) => r.row_key),
    });
  }

  const live: LiveEntry[] = liveResult.rows.map((row) => {
    const regions = (regionsByLive.get(row.id) ?? []).map((r) => r.code);
    const entry: LiveEntry = {
      id: row.id,
      broadcaster: row.broadcaster,
      channel: row.channel,
      officialUrl: row.official_url as string,
      availability: availabilityFrom(row, regions),
    };
    const topics = (topicsByLive.get(row.id) ?? []).map((r) => r.topic);
    const language = text(row.language);
    const originCountry = text(row.origin_country);
    if (topics.length > 0) entry.topics = topics;
    if (language !== undefined) entry.language = language;
    if (originCountry !== undefined) entry.originCountry = originCountry;
    return entry;
  });

  let people: Person[] = [];
  try {
    const peopleRows = await db.prepare<PersonRow>('SELECT * FROM people').all();
    people = (peopleRows ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      biography: localized(row.biography_de, row.biography_en),
      birthday: row.birthday ?? undefined,
      deathday: row.deathday ?? undefined,
      placeOfBirth: row.place_of_birth ?? undefined,
      knownForDepartment: row.known_for_department ?? undefined,
      profilePath: row.profile_path ?? undefined,
      imdbId: row.imdb_id ?? undefined,
      homepage: row.homepage ?? undefined,
      tmdbFetchedAt: row.tmdb_fetched_at ?? undefined,
    }));
  } catch {
    // Table may not be migrated yet; PersonPage falls back to credit info cleanly.
  }

  let demoMode = true;
  let collectionCovers: Record<string, { kind: 'work' | 'episode'; id: string }> = {};
  let featuredCollectionId: string | undefined;
  try {
    const metaRows = await db
      .prepare<{ key: string; value: string }>('SELECT key, value FROM catalog_meta WHERE key IN (?, ?, ?)')
      .bind('demo_mode', 'collection_covers', 'featured_collection')
      .all();
    for (const row of metaRows ?? []) {
      if (row.key === 'demo_mode' && row.value !== undefined && row.value !== null) {
        demoMode = !['false', '0', 'off', 'no'].includes(String(row.value).trim().toLowerCase());
      } else if (row.key === 'collection_covers' && row.value) {
        try {
          const parsed = JSON.parse(String(row.value));
          if (parsed && typeof parsed === 'object') collectionCovers = parsed;
        } catch {
          // Ignore malformed JSON
        }
      } else if (row.key === 'featured_collection' && row.value) {
        const val = String(row.value).trim();
        if (val) featuredCollectionId = val;
      }
    }
  } catch {
    // Default safely if catalog_meta cannot be read yet.
  }

  for (const collection of collections) {
    const cover = collectionCovers[collection.id];
    if (cover && typeof cover.id === 'string' && cover.id) {
      collection.coverTarget = {
        kind: cover.kind === 'episode' ? 'episode' : 'work',
        id: cover.id,
      };
    }
  }

  return { works, episodes, links, collections, pages, live, people, demoMode, featuredCollectionId };
}
