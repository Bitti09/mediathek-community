/**
 * Row <-> entity mapping for the normalized catalog schema
 * (migrations/0002_catalog.sql). Shared by every component that touches the
 * catalog database:
 *
 *   - the site loader (src/lib/catalog-db.ts) rebuilds domain entities from rows;
 *   - the admin Studio DB store (admin/lib/store-db.mjs) writes entities as rows;
 *   - the GitHub intake bot (scripts/github/intake.mjs) writes rows directly.
 *
 * Pure module: no imports, no I/O. The domain shapes are the YAML catalog
 * entities (src/lib/types.ts); the SQL side is exactly the schema columns.
 */

/** @param {string | null} value */
function text(value) {
  return value ?? undefined;
}

/** @param {number | null} value */
function bool(value) {
  return value == null ? undefined : value === 1;
}

/** @param {unknown} value */
function toSqlBool(value) {
  return value === undefined ? null : value ? 1 : 0;
}

/** @param {unknown} value */
function toSqlText(value) {
  return value === undefined ? null : value;
}

/** @param {string | null} de @param {string | null} en */
function localized(de, en) {
  const out = {};
  if (de != null) out.de = de;
  if (en != null) out.en = en;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** @param {Record<string, unknown> | undefined} value */
function localizedPair(value) {
  return [toSqlText(value?.de), toSqlText(value?.en)];
}

/**
 * @template T
 * @param {T[]} rows
 * @param {(row: T) => string} key
 * @returns {Map<string, T[]>}
 */
export function groupByParent(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id) ?? [];
    list.push(row);
    map.set(id, list);
  }
  return map;
}

function availabilityFrom(row, regions) {
  const out = {};
  const endsAt = text(row.avail_ends_at);
  const declaredEnd = text(row.avail_declared_end);
  const timezone = text(row.avail_timezone);
  const regionMode = text(row.avail_region_mode);
  const reachable = bool(row.avail_reachable);
  const state = text(row.avail_state);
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

function trailerFrom(provider, key, language, official) {
  if (provider == null || key == null) return undefined;
  const out = { provider, key };
  const lang = text(language);
  const isOfficial = bool(official);
  if (lang !== undefined) out.language = lang;
  if (isOfficial !== undefined) out.official = isOfficial;
  return out;
}

function imagesFrom(backdrop, poster, still) {
  const out = {};
  const backdropPath = text(backdrop);
  const posterPath = text(poster);
  const stillPath = text(still);
  if (backdropPath !== undefined) out.backdropPath = backdropPath;
  if (posterPath !== undefined) out.posterPath = posterPath;
  if (stillPath !== undefined) out.stillPath = stillPath;
  return Object.keys(out).length > 0 ? out : undefined;
}

function creditFrom(row) {
  const out = { name: row.name };
  if (row.person_id != null) out.id = row.person_id;
  const character = text(row.character);
  const job = text(row.job);
  const department = text(row.department);
  const profilePath = text(row.profile_path);
  if (character !== undefined) out.character = character;
  if (job !== undefined) out.job = job;
  if (department !== undefined) out.department = department;
  if (profilePath !== undefined) out.profilePath = profilePath;
  return out;
}

/**
 * Rebuild the domain entities from raw row sets. `rowSets` keys are the plain
 * table names; each value is the rows of one table in schema order.
 *
 * @returns {{ works: any[], episodes: any[], links: any[], collections: any[], pages: Map<string, string[]>, live: any[] }}
 */
export function rowsToEntities(rowSets) {
  const themesByWork = groupByParent(rowSets.work_themes ?? [], (r) => r.work_id);
  const tagsByWork = groupByParent(rowSets.work_tags ?? [], (r) => r.work_id);
  const countriesByWork = groupByParent(rowSets.work_origin_countries ?? [], (r) => r.work_id);
  const broadcasterSeriesByWork = groupByParent(rowSets.work_broadcaster_series ?? [], (r) => r.work_id);
  const creditsByWork = groupByParent(rowSets.credits ?? [], (r) => r.work_id);
  const linkRegionsByLink = groupByParent(rowSets.link_regions ?? [], (r) => r.link_id);
  const linkAudioByLink = groupByParent(rowSets.link_audio ?? [], (r) => r.link_id);
  const linkSubtitlesByLink = groupByParent(rowSets.link_subtitles ?? [], (r) => r.link_id);
  const itemsByCollection = groupByParent(rowSets.collection_items ?? [], (r) => r.collection_id);
  const rowsByPage = groupByParent(rowSets.page_rows ?? [], (r) => r.page_key);
  const topicsByLive = groupByParent(rowSets.live_topics ?? [], (r) => r.live_id);
  const regionsByLive = groupByParent(rowSets.live_regions ?? [], (r) => r.live_id);

  const works = (rowSets.works ?? []).map((row) => {
    const work = {
      id: row.id,
      kind: row.kind,
      title: localized(row.title_de, row.title_en) ?? {},
      themes: (themesByWork.get(row.id) ?? []).map((r) => r.theme),
      originCountries: (countriesByWork.get(row.id) ?? []).map((r) => r.country),
      addedAt: row.added_at,
      _updatedAt: row.updated_at ?? null,
    };
    const description = localized(row.description_de, row.description_en);
    const year = row.year ?? undefined;
    const firstAirYear = row.first_air_year ?? undefined;
    const runtimeMinutes = row.runtime_minutes ?? undefined;
    const highlight = row.highlight ?? undefined;
    const tags = (tagsByWork.get(row.id) ?? []).map((r) => r.tag);
    const images = imagesFrom(row.backdrop_path, row.poster_path, row.still_path);
    const trailer = trailerFrom(row.trailer_provider, row.trailer_key, row.trailer_language, row.trailer_official);
    if (description !== undefined) work.description = description;
    if (year !== undefined) work.year = year;
    if (firstAirYear !== undefined) work.firstAirYear = firstAirYear;
    if (runtimeMinutes !== undefined) work.runtimeMinutes = runtimeMinutes;
    if (highlight !== undefined) work.highlight = highlight;
    if (tags.length > 0) work.tags = tags;
    if (row.tmdb_type != null && row.tmdb_id != null) {
      work.tmdb = {
        type: row.tmdb_type,
        id: row.tmdb_id,
        matchedBy: text(row.tmdb_matched_by),
        fetchedAt: text(row.tmdb_fetched_at),
      };
    }
    if (images !== undefined) work.images = images;
    if (trailer !== undefined) work.trailer = trailer;

    const creditRows = creditsByWork.get(row.id) ?? [];
    if (creditRows.length > 0) {
      work.credits = {
        cast: creditRows.filter((r) => r.role === 'cast').map(creditFrom),
        crew: creditRows.filter((r) => r.role === 'crew').map(creditFrom),
      };
    }

    const broadcasterSeriesRows = broadcasterSeriesByWork.get(row.id) ?? [];
    if (broadcasterSeriesRows.length > 0) {
      work.broadcasterSeriesIds = {};
      for (const r of broadcasterSeriesRows) work.broadcasterSeriesIds[r.broadcaster] = r.series_id;
    }
    return work;
  });

  const episodes = (rowSets.episodes ?? []).map((row) => {
    const episode = {
      id: row.id,
      seriesId: row.series_id,
      season: row.season,
      episode: row.episode,
      title: localized(row.title_de, row.title_en) ?? {},
      _updatedAt: row.updated_at ?? null,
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

  const links = (rowSets.links ?? []).map((row) => {
    const regions = (linkRegionsByLink.get(row.id) ?? []).map((r) => r.code);
    const audio = (linkAudioByLink.get(row.id) ?? []).map((r) => {
      const track = { language: r.language, kind: r.kind };
      const sourceTag = text(r.source_tag);
      if (sourceTag !== undefined) track.sourceTag = sourceTag;
      return track;
    });
    const subtitles = (linkSubtitlesByLink.get(row.id) ?? []).map((r) => r.language);
    const technical = {};
    const quality = text(row.quality);
    if (quality !== undefined) technical.quality = quality;
    if (audio.length > 0) technical.audio = audio;
    if (subtitles.length > 0) technical.subtitles = subtitles;

    const link = {
      id: row.id,
      broadcaster: row.broadcaster,
      channel: row.channel,
      sourceId: row.source_id,
      officialUrl: row.official_url,
      target: row.target_work_id
        ? { kind: 'movie', id: row.target_work_id }
        : { kind: 'episode', id: row.target_episode_id },
      availability: availabilityFrom(row, regions),
      _updatedAt: row.updated_at ?? null,
    };
    const firstSeenAt = text(row.first_seen_at);
    if (firstSeenAt !== undefined) link.firstSeenAt = firstSeenAt;
    if (Object.keys(technical).length > 0) link.technical = technical;
    return link;
  });

  const collections = (rowSets.collections ?? []).map((row) => {
    const collection = {
      id: row.id,
      title: localized(row.title_de, row.title_en) ?? {},
      items: (itemsByCollection.get(row.id) ?? []).map((r) => {
        const item = {
          target: r.target_work_id
            ? { kind: 'work', id: r.target_work_id }
            : { kind: 'episode', id: r.target_episode_id },
        };
        const note = localized(r.note_de, r.note_en);
        if (note !== undefined) item.note = note;
        return item;
      }),
      _updatedAt: row.updated_at ?? null,
    };
    const description = localized(row.description_de, row.description_en);
    if (description !== undefined) collection.description = description;
    if (row.active_from != null && row.active_until != null) {
      collection.active = { from: row.active_from, until: row.active_until };
    }
    return collection;
  });

  const pages = new Map();
  for (const row of rowSets.pages ?? []) {
    pages.set(row.key, {
      rows: (rowsByPage.get(row.key) ?? []).map((r) => r.row_key),
      _updatedAt: row.updated_at ?? null,
    });
  }

  const live = (rowSets.live_entries ?? []).map((row) => {
    const regions = (regionsByLive.get(row.id) ?? []).map((r) => r.code);
    const entry = {
      id: row.id,
      broadcaster: row.broadcaster,
      channel: row.channel,
      officialUrl: row.official_url,
      availability: availabilityFrom(row, regions),
      _updatedAt: row.updated_at ?? null,
    };
    const topics = (topicsByLive.get(row.id) ?? []).map((r) => r.topic);
    const language = text(row.language);
    const originCountry = text(row.origin_country);
    if (topics.length > 0) entry.topics = topics;
    if (language !== undefined) entry.language = language;
    if (originCountry !== undefined) entry.originCountry = originCountry;
    return entry;
  });

  return { works, episodes, links, collections, pages, live };
}

/** The 18 SELECTs the site loader batches, in the order `readCatalogParts` reads them. */
export const CATALOG_SELECTS = [
  'SELECT * FROM works',
  'SELECT * FROM work_themes ORDER BY work_id, position',
  'SELECT * FROM work_tags ORDER BY work_id, position',
  'SELECT * FROM work_origin_countries ORDER BY work_id, position',
  'SELECT * FROM work_broadcaster_series ORDER BY work_id, position',
  'SELECT * FROM credits ORDER BY work_id, role, position',
  'SELECT * FROM episodes',
  'SELECT * FROM links',
  'SELECT * FROM link_regions ORDER BY link_id, position',
  'SELECT * FROM link_audio ORDER BY link_id, position',
  'SELECT * FROM link_subtitles ORDER BY link_id, position',
  'SELECT * FROM collections',
  'SELECT * FROM collection_items ORDER BY collection_id, position',
  'SELECT * FROM pages',
  'SELECT * FROM page_rows ORDER BY page_key, position',
  'SELECT * FROM live_entries',
  'SELECT * FROM live_topics ORDER BY live_id, position',
  'SELECT * FROM live_regions ORDER BY live_id, position',
];

/** Map ordered batch results (one per CATALOG_SELECTS entry) to rowSets for rowsToEntities. */
export function batchResultsToRowSets(results) {
  const keys = [
    'works', 'work_themes', 'work_tags', 'work_origin_countries', 'work_broadcaster_series', 'credits',
    'episodes', 'links', 'link_regions', 'link_audio', 'link_subtitles',
    'collections', 'collection_items', 'pages', 'page_rows',
    'live_entries', 'live_topics', 'live_regions',
  ];
  const rowSets = {};
  keys.forEach((key, i) => {
    rowSets[key] = results[i]?.rows ?? [];
  });
  return rowSets;
}

// ---------------------------------------------------------------------------
// Entity -> rows (the inverse direction). Each builder returns the parent row
// plus its child rows; writers turn them into INSERT/UPDATE statements.
// Position columns are the array indices.
// ---------------------------------------------------------------------------

/** @param {any} work */
export function workRowSets(work) {
  const [titleDe, titleEn] = localizedPair(work.title);
  const [descriptionDe, descriptionEn] = localizedPair(work.description);
  const row = {
    id: work.id,
    kind: work.kind,
    title_de: titleDe,
    title_en: titleEn,
    description_de: descriptionDe,
    description_en: descriptionEn,
    year: toSqlText(work.year),
    first_air_year: toSqlText(work.firstAirYear),
    runtime_minutes: toSqlText(work.runtimeMinutes),
    highlight: toSqlText(work.highlight),
    added_at: work.addedAt,
    tmdb_type: toSqlText(work.tmdb?.type),
    tmdb_id: toSqlText(work.tmdb?.id),
    tmdb_matched_by: toSqlText(work.tmdb?.matchedBy),
    tmdb_fetched_at: toSqlText(work.tmdb?.fetchedAt),
    backdrop_path: toSqlText(work.images?.backdropPath),
    poster_path: toSqlText(work.images?.posterPath),
    still_path: toSqlText(work.images?.stillPath),
    trailer_provider: toSqlText(work.trailer?.provider),
    trailer_key: toSqlText(work.trailer?.key),
    trailer_language: toSqlText(work.trailer?.language),
    trailer_official: toSqlBool(work.trailer?.official),
    updated_at: null, // set by the writer (CAS timestamp)
  };
  return {
    work: row,
    work_themes: (work.themes ?? []).map((theme, position) => ({ work_id: work.id, theme, position })),
    work_tags: (work.tags ?? []).map((tag, position) => ({ work_id: work.id, tag, position })),
    work_origin_countries: (work.originCountries ?? []).map((country, position) => ({ work_id: work.id, country, position })),
    work_broadcaster_series: Object.entries(work.broadcasterSeriesIds ?? {}).map(([broadcaster, seriesId], position) => ({
      work_id: work.id,
      broadcaster,
      series_id: seriesId,
      position,
    })),
    credits: [
      ...(work.credits?.cast ?? []).map((person, position) => creditRow(work.id, 'cast', person, position)),
      ...(work.credits?.crew ?? []).map((person, position) => creditRow(work.id, 'crew', person, position)),
    ],
  };
}

function creditRow(workId, role, person, position) {
  return {
    work_id: workId,
    role,
    position,
    person_id: toSqlText(person.id),
    name: person.name,
    character: role === 'cast' ? toSqlText(person.character) : null,
    job: role === 'crew' ? toSqlText(person.job) : null,
    department: role === 'crew' ? toSqlText(person.department) : null,
    profile_path: toSqlText(person.profilePath),
  };
}

/** @param {any} episode */
export function episodeRow(episode) {
  const [titleDe, titleEn] = localizedPair(episode.title);
  const [descriptionDe, descriptionEn] = localizedPair(episode.description);
  return {
    id: episode.id,
    series_id: episode.seriesId,
    season: episode.season,
    episode: episode.episode,
    title_de: titleDe,
    title_en: titleEn,
    description_de: descriptionDe,
    description_en: descriptionEn,
    air_date: toSqlText(episode.airDate),
    added_at: toSqlText(episode.addedAt),
    tmdb_series_id: toSqlText(episode.tmdb?.seriesId),
    tmdb_season_number: toSqlText(episode.tmdb?.seasonNumber),
    tmdb_episode_number: toSqlText(episode.tmdb?.episodeNumber),
    tmdb_fetched_at: toSqlText(episode.tmdb?.fetchedAt),
    backdrop_path: toSqlText(episode.images?.backdropPath),
    poster_path: toSqlText(episode.images?.posterPath),
    still_path: toSqlText(episode.images?.stillPath),
    trailer_provider: toSqlText(episode.trailer?.provider),
    trailer_key: toSqlText(episode.trailer?.key),
    trailer_language: toSqlText(episode.trailer?.language),
    trailer_official: toSqlBool(episode.trailer?.official),
    updated_at: null,
  };
}

/** @param {any} link */
export function linkRowSets(link) {
  const availability = link.availability ?? {};
  const row = {
    id: link.id,
    broadcaster: link.broadcaster,
    channel: link.channel,
    source_id: link.sourceId,
    official_url: link.officialUrl,
    target_work_id: link.target?.kind === 'movie' ? link.target.id : null,
    target_episode_id: link.target?.kind === 'episode' ? link.target.id : null,
    first_seen_at: toSqlText(link.firstSeenAt),
    avail_ends_at: toSqlText(availability.endsAt),
    avail_declared_end: toSqlText(availability.declaredEnd),
    avail_timezone: toSqlText(availability.timezone),
    avail_region_mode: toSqlText(availability.regionMode),
    avail_reachable: toSqlBool(availability.reachable),
    avail_state: toSqlText(availability.state),
    avail_observed_at: toSqlText(availability.observedAt),
    quality: toSqlText(link.technical?.quality),
    updated_at: null,
  };
  return {
    link: row,
    link_regions: (availability.regions ?? []).map((code, position) => ({ link_id: link.id, code, position })),
    link_audio: (link.technical?.audio ?? []).map((track, position) => ({
      link_id: link.id,
      position,
      language: track.language,
      kind: track.kind,
      source_tag: toSqlText(track.sourceTag),
    })),
    link_subtitles: (link.technical?.subtitles ?? []).map((language, position) => ({ link_id: link.id, language, position })),
  };
}

/** @param {any} collection */
export function collectionRowSets(collection) {
  const [titleDe, titleEn] = localizedPair(collection.title);
  const [descriptionDe, descriptionEn] = localizedPair(collection.description);
  const row = {
    id: collection.id,
    title_de: titleDe,
    title_en: titleEn,
    description_de: descriptionDe,
    description_en: descriptionEn,
    active_from: toSqlText(collection.active?.from),
    active_until: toSqlText(collection.active?.until),
    updated_at: null,
  };
  return {
    collection: row,
    collection_items: (collection.items ?? []).map((item, position) => {
      const [noteDe, noteEn] = localizedPair(item.note);
      return {
        collection_id: collection.id,
        position,
        target_work_id: item.target?.kind === 'work' ? item.target.id : null,
        target_episode_id: item.target?.kind === 'episode' ? item.target.id : null,
        note_de: noteDe,
        note_en: noteEn,
      };
    }),
  };
}

/** @param {any} live */
export function liveRowSets(live) {
  const availability = live.availability ?? {};
  return {
    live_entry: {
      id: live.id,
      broadcaster: live.broadcaster,
      channel: live.channel,
      language: toSqlText(live.language),
      origin_country: toSqlText(live.originCountry),
      official_url: live.officialUrl,
      avail_ends_at: toSqlText(availability.endsAt),
      avail_declared_end: toSqlText(availability.declaredEnd),
      avail_timezone: toSqlText(availability.timezone),
      avail_region_mode: toSqlText(availability.regionMode),
      avail_reachable: toSqlBool(availability.reachable),
      avail_state: toSqlText(availability.state),
      avail_observed_at: toSqlText(availability.observedAt),
      updated_at: null,
    },
    live_topics: (live.topics ?? []).map((topic, position) => ({ live_id: live.id, topic, position })),
    live_regions: (availability.regions ?? []).map((code, position) => ({ live_id: live.id, code, position })),
  };
}

/** page_rows for one page key. */
export function pageRowRows(pageKey, rows) {
  return (rows ?? []).map((rowKey, position) => ({ page_key: pageKey, position, row_key: rowKey }));
}
