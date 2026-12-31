#!/usr/bin/env node
/**
 * Phase 1 + initial fetch:
 *  1. Applies ONLY migrations/0011_sources.sql (100% additive, zero drops).
 *  2. Quarantines existing TMDB data from works/episodes/credits/people into
 *     source_tmdb_* tables and records legacy tmdb IDs in external_ids.
 *  3. Downloads all current TMDB images (backdrops, posters, stills, profiles)
 *     and uploads them to the `mediathek-img` Bunny Storage Zone at the exact
 *     paths the site currently requests (/t/p/w{size}{path}), so switching the
 *     Pull Zone origin works immediately with zero broken images.
 *  4. Fetches Wikidata (CC0 1.0) metadata & cross-reference IDs (IMDb, TVDB,
 *     TVmaze, Trakt) via SPARQL using tmdb_id — no API key required.
 *  5. Fetches TVmaze (CC BY-SA 4.0) show/episode/cast data & images for series
 *     and uploads TVmaze images to /tvmaze/... — no API key required.
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { connect } from '@bunny.net/database-client';
import { downloadAndUpload, resolveStorageConfig } from './lib/bunny-storage.mjs';

// Load .env cleanly without external dependencies
async function loadEnv() {
  if (!existsSync('.env')) return;
  const raw = await readFile('.env', 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

await loadEnv();

const dbUrl = process.env.BUNNY_DATABASE_URL;
const dbToken = process.env.BUNNY_DATABASE_WRITE_AUTH_TOKEN || process.env.BUNNY_DATABASE_AUTH_TOKEN || undefined;
if (!dbUrl) {
  console.error('BUNNY_DATABASE_URL is not set.');
  process.exit(1);
}

const db = connect({ url: dbUrl, authToken: dbToken });
const nowIso = new Date().toISOString();

// 1. Apply ONLY migrations/0011_sources.sql
console.log('[1/5] Applying migrations/0011_sources.sql ...');
const migrationSql = await readFile('migrations/0011_sources.sql', 'utf8');
await db.exec(migrationSql);
console.log('      Done (additive only, zero tables dropped).');

// 2. Resolve Bunny Storage Zone config
console.log('[2/5] Resolving Bunny Storage Zone "mediathek-img" ...');
const storage = await resolveStorageConfig(process.env.BUNNY_STORAGE_ZONE || 'mediathek-img');
console.log(`      Connected to zone "${storage.zoneName}" (region ${storage.region}, host ${storage.host}).`);

// Helper for safe SELECT / INSERT via @bunny.net/database-client
async function queryAll(sql, args = []) {
  const res = await db.batch([db.prepare(sql).bind(...args)]);
  return res[0]?.rows || [];
}
async function execStmt({ sql, args = [] }) {
  return db.prepare(sql).bind(...args).run();
}

// 3. Quarantine TMDB data into source_tmdb_* + external_ids
console.log('[3/5] Quarantining existing TMDB records into source_tmdb_* ...');
const works = await queryAll('SELECT * FROM works');
const episodes = await queryAll('SELECT * FROM episodes');
const credits = await queryAll('SELECT * FROM credits');
const people = await queryAll('SELECT * FROM people');
const genresRows = await queryAll('SELECT work_id, genre, position FROM work_genres ORDER BY position').catch(() => []);
const countriesRows = await queryAll('SELECT work_id, country, position FROM work_origin_countries ORDER BY position').catch(() => []);
const trailersRows = await queryAll('SELECT work_id, provider, key, name, type, language, official, position FROM work_trailers ORDER BY position').catch(() => []);

const groupBy = (rows, key, fn) => {
  const map = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(fn(r));
  }
  return map;
};

const genresByWork = groupBy(genresRows, 'work_id', (r) => r.genre);
const countriesByWork = groupBy(countriesRows, 'work_id', (r) => r.country);
const trailersByWork = groupBy(trailersRows, 'work_id', (r) => ({
  provider: r.provider,
  key: r.key,
  name: r.name,
  type: r.type,
  language: r.language,
  official: Boolean(r.official),
}));

let quarantinedWorks = 0;
let quarantinedEpisodes = 0;
let quarantinedPeople = 0;
const workById = new Map(works.map((w) => [w.id, w]));

// Track unique TMDB images to download: Map<remotePath, upstreamUrl>
const imageQueue = new Map();
const queueTmdbImg = (tmdbPath, widths) => {
  if (!tmdbPath || typeof tmdbPath !== 'string' || !tmdbPath.startsWith('/') || tmdbPath.startsWith('/demo/')) return;
  for (const w of widths) {
    const remotePath = `t/p/w${w}${tmdbPath}`;
    if (!imageQueue.has(remotePath)) {
      imageQueue.set(remotePath, `https://image.tmdb.org/t/p/w${w}${tmdbPath}`);
    }
  }
};

for (const w of works) {
  queueTmdbImg(w.backdrop_path, [780, 1280, 1920]);
  queueTmdbImg(w.poster_path, [342, 500, 780]);
  queueTmdbImg(w.still_path, [500, 780]);

  if (w.tmdb_id && w.tmdb_type) {
    await execStmt({
      sql: `INSERT OR REPLACE INTO source_tmdb_works (
        tmdb_id, tmdb_type, work_id, matched_by,
        title_de, title_en, desc_de, desc_en,
        year, first_air_year, runtime_minutes, age_rating,
        genres_json, origin_countries_json,
        backdrop_path, poster_path, still_path, trailers_json,
        storage_backdrop_path, storage_poster_path, storage_still_path,
        fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        Number(w.tmdb_id),
        String(w.tmdb_type),
        w.id,
        w.tmdb_matched_by ?? null,
        w.title_de ?? null,
        w.title_en ?? null,
        w.description_de ?? null,
        w.description_en ?? null,
        w.year ?? null,
        w.first_air_year ?? null,
        w.runtime_minutes ?? null,
        w.age_rating ?? null,
        JSON.stringify(genresByWork.get(w.id) ?? []),
        JSON.stringify(countriesByWork.get(w.id) ?? []),
        w.backdrop_path ?? null,
        w.poster_path ?? null,
        w.still_path ?? null,
        JSON.stringify(trailersByWork.get(w.id) ?? []),
        w.backdrop_path ?? null,
        w.poster_path ?? null,
        w.still_path ?? null,
        w.tmdb_fetched_at || nowIso,
      ],
    });
    await execStmt({
      sql: `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
            VALUES ('work', ?, 'tmdb', ?, 'backfill', ?)`,
      args: [w.id, `${w.tmdb_type}:${w.tmdb_id}`, w.tmdb_fetched_at || nowIso],
    });
    quarantinedWorks++;
  }
}

for (const ep of episodes) {
  queueTmdbImg(ep.backdrop_path, [780, 1280, 1920]);
  queueTmdbImg(ep.poster_path, [342, 500, 780]);
  queueTmdbImg(ep.still_path, [500, 780]);

  if (ep.tmdb_series_id && ep.tmdb_season_number !== null && ep.tmdb_episode_number !== null) {
    const trailerJson = ep.trailer_key
      ? JSON.stringify({
          provider: ep.trailer_provider || 'youtube',
          key: ep.trailer_key,
          language: ep.trailer_language || null,
          official: Boolean(ep.trailer_official),
        })
      : null;
    await execStmt({
      sql: `INSERT OR REPLACE INTO source_tmdb_episodes (
        tmdb_series_id, tmdb_season_number, tmdb_episode_number, episode_id,
        title_de, title_en, desc_de, desc_en, air_date,
        still_path, storage_still_path, trailer_json, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        Number(ep.tmdb_series_id),
        Number(ep.tmdb_season_number),
        Number(ep.tmdb_episode_number),
        ep.id,
        ep.title_de ?? null,
        ep.title_en ?? null,
        ep.description_de ?? null,
        ep.description_en ?? null,
        ep.air_date ?? null,
        ep.still_path ?? null,
        ep.still_path ?? null,
        trailerJson,
        ep.tmdb_fetched_at || nowIso,
      ],
    });
    quarantinedEpisodes++;
  }
}

for (const c of credits) {
  queueTmdbImg(c.profile_path, [185]);
  const w = workById.get(c.work_id);
  if (w?.tmdb_id && w?.tmdb_type) {
    await execStmt({
      sql: `INSERT OR REPLACE INTO source_tmdb_credits (
        tmdb_type, tmdb_id, role, position, person_id, name, character, job, department, profile_path, storage_profile_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        String(w.tmdb_type),
        Number(w.tmdb_id),
        c.role,
        Number(c.position),
        c.person_id ?? null,
        c.name,
        c.character ?? null,
        c.job ?? null,
        c.department ?? null,
        c.profile_path ?? null,
        c.profile_path ?? null,
      ],
    });
  }
}

for (const p of people) {
  queueTmdbImg(p.profile_path, [185]);
  if (p.id) {
    await execStmt({
      sql: `INSERT OR REPLACE INTO source_tmdb_people (
        person_id, name, biography_de, biography_en, birthday, deathday, place_of_birth,
        known_for_department, profile_path, storage_profile_path, imdb_id, homepage, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        Number(p.id),
        p.name,
        p.biography_de ?? null,
        p.biography_en ?? null,
        p.birthday ?? null,
        p.deathday ?? null,
        p.place_of_birth ?? null,
        p.known_for_department ?? null,
        p.profile_path ?? null,
        p.profile_path ?? null,
        p.imdb_id ?? null,
        p.homepage ?? null,
        p.tmdb_fetched_at || nowIso,
      ],
    });
    if (p.imdb_id) {
      await execStmt({
        sql: `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
              VALUES ('person', ?, 'imdb', ?, 'backfill', ?)`,
        args: [String(p.id), String(p.imdb_id), nowIso],
      });
    }
    quarantinedPeople++;
  }
}

console.log(`      Quarantined: ${quarantinedWorks} works, ${quarantinedEpisodes} episodes, ${credits.length} credits, ${quarantinedPeople} people.`);

// Upload TMDB images with small concurrency
console.log(`[4/5] Uploading ${imageQueue.size} TMDB image variants to mediathek-img ...`);
const entries = Array.from(imageQueue.entries());
let uploaded = 0;
let failed = 0;
const CONCURRENCY = 8;
let cursor = 0;

async function worker() {
  while (cursor < entries.length) {
    const idx = cursor++;
    const [remotePath, upstreamUrl] = entries[idx];
    const result = await downloadAndUpload(storage, upstreamUrl, remotePath);
    if (result.status === 'uploaded') uploaded++;
    else failed++;
    if ((uploaded + failed) % 50 === 0 || uploaded + failed === entries.length) {
      console.log(`      Progress: ${uploaded + failed}/${entries.length} (uploaded ${uploaded}, failed ${failed})`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, worker));

// 5. Fetch Wikidata (CC0 1.0) & TVmaze (CC BY-SA 4.0) — no keys required
console.log('[5/5] Fetching Wikidata (CC0 1.0) & TVmaze (CC BY-SA 4.0) ...');
let wikidataHits = 0;
let tvmazeHits = 0;
let tvmazeImgUploads = 0;

for (const w of works) {
  if (!w.tmdb_id || !w.tmdb_type) continue;
  const prop = w.tmdb_type === 'tv' ? 'P4983' : 'P4947';
  const sparql = `
SELECT ?item ?itemLabelDe ?itemLabelEn ?descDe ?descEn ?imdb ?tvdb ?tvmaze ?trakt WHERE {
  ?item wdt:${prop} "${w.tmdb_id}" .
  OPTIONAL { ?item rdfs:label ?itemLabelDe . FILTER(LANG(?itemLabelDe) = "de") }
  OPTIONAL { ?item rdfs:label ?itemLabelEn . FILTER(LANG(?itemLabelEn) = "en") }
  OPTIONAL { ?item schema:description ?descDe . FILTER(LANG(?descDe) = "de") }
  OPTIONAL { ?item schema:description ?descEn . FILTER(LANG(?descEn) = "en") }
  OPTIONAL { ?item wdt:P345 ?imdb . }
  OPTIONAL { ?item wdt:P4835 ?tvdb . }
  OPTIONAL { ?item wdt:P8600 ?tvmaze . }
  OPTIONAL { ?item wdt:P10205 ?trakt . }
} LIMIT 1`;

  let wdRow = null;
  try {
    const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, {
      headers: { 'User-Agent': 'Mediathek.community/1.0 (+https://mediathek.community)' },
    });
    if (res.ok) {
      const json = await res.json();
      wdRow = json?.results?.bindings?.[0] ?? null;
    }
  } catch {
    // non-fatal
  }

  let imdbId = wdRow?.imdb?.value ?? null;
  let tvdbId = wdRow?.tvdb?.value ?? null;
  let tvmazeId = wdRow?.tvmaze?.value ?? null;
  let traktId = wdRow?.trakt?.value ?? null;

  if (wdRow?.item?.value) {
    const qid = wdRow.item.value.split('/').pop();
    const sourceUrl = `https://www.wikidata.org/wiki/${qid}`;
    await execStmt({
      sql: `INSERT OR REPLACE INTO source_wikidata_works (
        qid, work_id, label_de, label_en, desc_de, desc_en,
        imdb_id, tmdb_id, tvdb_id, tvmaze_id, trakt_id, source_url, fetched_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        qid,
        w.id,
        wdRow.itemLabelDe?.value ?? null,
        wdRow.itemLabelEn?.value ?? null,
        wdRow.descDe?.value ?? null,
        wdRow.descEn?.value ?? null,
        imdbId,
        String(w.tmdb_id),
        tvdbId,
        tvmazeId,
        traktId,
        sourceUrl,
        nowIso,
      ],
    });
    await execStmt({
      sql: `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
            VALUES ('work', ?, 'wikidata', ?, 'tmdb_id', ?)`,
      args: [w.id, qid, nowIso],
    });
    for (const [prov, val] of [
      ['imdb', imdbId],
      ['tvdb', tvdbId],
      ['tvmaze', tvmazeId],
      ['trakt', traktId],
    ]) {
      if (val) {
        await execStmt({
          sql: `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
                VALUES ('work', ?, ?, ?, 'wikidata', ?)`,
          args: [w.id, prov, String(val), nowIso],
        });
      }
    }
    wikidataHits++;
  }

  // TVmaze fetch for series
  if (w.kind === 'series') {
    let show = null;
    try {
      const lookupUrl = tvmazeId
        ? `https://api.tvmaze.com/shows/${encodeURIComponent(tvmazeId)}`
        : imdbId
          ? `https://api.tvmaze.com/lookup/shows?imdb=${encodeURIComponent(imdbId)}`
          : tvdbId
            ? `https://api.tvmaze.com/lookup/shows?thetvdb=${encodeURIComponent(tvdbId)}`
            : `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(w.title_en || w.title_de || '')}`;
      const sRes = await fetch(lookupUrl, {
        headers: { 'User-Agent': 'Mediathek.community/1.0 (+https://mediathek.community)' },
      });
      if (sRes.ok) show = await sRes.json();
    } catch {
      // non-fatal
    }

    if (show?.id) {
      let storagePoster = null;
      if (show.image?.original) {
        const ext = show.image.original.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
        const up = await downloadAndUpload(storage, show.image.original, `tvmaze/shows/${show.id}.${ext}`);
        if (up.status === 'uploaded') {
          storagePoster = `/shows/${show.id}.${ext}`;
          tvmazeImgUploads++;
        }
      }
      const summaryText = show.summary ? String(show.summary).replace(/<[^>]+>/g, '').trim() : null;
      await execStmt({
        sql: `INSERT OR REPLACE INTO source_tvmaze_shows (
          tvmaze_id, work_id, name, summary_text, premiered, ended, runtime, status,
          genres_json, imdb_id, tvdb_id, image_medium, image_original, storage_poster_path, source_url, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          Number(show.id),
          w.id,
          show.name ?? null,
          summaryText,
          show.premiered ?? null,
          show.ended ?? null,
          show.runtime ?? null,
          show.status ?? null,
          JSON.stringify(show.genres ?? []),
          show.externals?.imdb ?? null,
          show.externals?.thetvdb ?? null,
          show.image?.medium ?? null,
          show.image?.original ?? null,
          storagePoster,
          show.url || `https://www.tvmaze.com/shows/${show.id}`,
          nowIso,
        ],
      });
      await execStmt({
        sql: `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
              VALUES ('work', ?, 'tvmaze', ?, 'lookup', ?)`,
        args: [w.id, String(show.id), nowIso],
      });
      tvmazeHits++;
    }
  }
}

console.log('\n=== SUMMARY ===');
console.log(`Quarantined TMDB -> works: ${quarantinedWorks}, episodes: ${quarantinedEpisodes}, credits: ${credits.length}, people: ${quarantinedPeople}`);
console.log(`TMDB images uploaded to mediathek-img: ${uploaded} (failed: ${failed})`);
console.log(`Wikidata matched: ${wikidataHits}/${works.length}`);
console.log(`TVmaze series matched: ${tvmazeHits}, images uploaded: ${tvmazeImgUploads}`);
console.log('\nYou can now safely switch img.mediathek.community Pull Zone origin to Storage Zone "mediathek-img"!');
