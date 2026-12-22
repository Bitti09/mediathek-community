#!/usr/bin/env node
/**
 * Hydrate catalog works and episodes with TMDB metadata, writing straight into
 * the bunny.net Database (the only catalog source).
 *
 * Credentials are read from `.env` (or the process environment):
 *   TMDB_READ_ACCESS_TOKEN  — v4 API Read Access Token (preferred)
 *   TMDB_API_KEY            — v3 API key (alternative)
 *   BUNNY_DATABASE_URL      + BUNNY_DATABASE_AUTH_TOKEN — the catalog database
 *
 * Only editorial/visual fields are written: localized titles, descriptions,
 * year/runtime, origin countries, poster/backdrop paths, one official trailer
 * reference and the cast/crew snapshot. Broadcaster facts (links, availability,
 * technical data, themes, tags, highlight, collections) are never touched.
 *
 * Each save is one CAS-guarded batch (see scripts/lib/catalog-db-writer.mjs):
 * a concurrent admin edit makes the row write a no-op and the run reports it
 * instead of clobbering the edit.
 *
 * Usage: pnpm tmdb:sync
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '@bunny.net/database-client';
import { CATALOG_SELECTS, batchResultsToRowSets, rowsToEntities } from './lib/catalog-db-rows.mjs';
import { assertWritten, episodeStatements, newCasToken, workStatements } from './lib/catalog-db-writer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');

if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const readToken = process.env.TMDB_READ_ACCESS_TOKEN?.trim();
const apiKey = process.env.TMDB_API_KEY?.trim();
if (!readToken && !apiKey) {
  console.error('No TMDB credentials found.');
  console.error('Copy .env.example to .env and add TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY, then run `pnpm tmdb:sync` again.');
  process.exit(1);
}

const dbUrl = process.env.BUNNY_DATABASE_URL?.trim();
if (!dbUrl) {
  console.error('BUNNY_DATABASE_URL is not set — the catalog lives in the bunny.net Database.');
  console.error('Add BUNNY_DATABASE_URL (+ BUNNY_DATABASE_AUTH_TOKEN) to .env, then run `pnpm tmdb:sync` again.');
  process.exit(1);
}
const db = connect({ url: dbUrl, authToken: process.env.BUNNY_DATABASE_AUTH_TOKEN?.trim() || undefined });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;

async function tmdb(endpoint, params = {}) {
  const url = new URL(`https://api.themoviedb.org/3${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  if (!readToken && apiKey) url.searchParams.set('api_key', apiKey);

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      ...(readToken ? { Authorization: `Bearer ${readToken}` } : {}),
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const hint = response.status === 401 ? ' Check that your TMDB key/token is valid.' : '';
    throw new Error(`TMDB ${response.status} for ${endpoint}.${hint} ${body.slice(0, 160)}`.trim());
  }
  return response.json();
}

function textOrKeep(value, existing) {
  return typeof value === 'string' && value.trim() ? value.trim() : existing;
}

function pickTrailer(resultsByLanguage) {
  const candidates = [];
  const seen = new Set();
  for (const [queryLanguage, results] of resultsByLanguage) {
    for (const video of results ?? []) {
      if (video.site !== 'YouTube' || !video.key) continue;
      const type = String(video.type ?? '').toLowerCase();
      if (!['trailer', 'teaser'].includes(type)) continue;
      if (seen.has(video.key)) continue;
      seen.add(video.key);
      const lang = video.iso_639_1 ?? '';
      let score = 0;
      if (video.official) score += 100;
      if (type === 'trailer') score += 20;
      if (lang === 'de') score += 8;
      else if (lang === 'en') score += 6;
      else if (lang === queryLanguage) score += 3;
      candidates.push({ video, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0]?.video;
  if (!best) return null;
  return {
    provider: 'youtube',
    key: best.key,
    ...(best.iso_639_1 ? { language: best.iso_639_1 } : {}),
    official: Boolean(best.official),
  };
}

function yearOf(date) {
  if (typeof date !== 'string' || date.length < 4) return undefined;
  const year = Number(date.slice(0, 4));
  return Number.isFinite(year) && year > 1800 ? year : undefined;
}

const CREW_PRIORITY = [
  'Director', 'Creator', 'Series Composition', 'Screenplay', 'Writer', 'Story',
  'Executive Producer', 'Producer', 'Director of Photography', 'Editor',
  'Original Music Composer', 'Music', 'Production Design', 'Costume Design',
  'Visual Effects Supervisor', 'Casting',
];

function crewRank(job) {
  const index = CREW_PRIORITY.indexOf(job);
  return index === -1 ? 999 : index;
}

/**
 * Normalise TMDB credits into a compact snapshot:
 *  - cast: up to 10 people in billing order (character from flat credits or the
 *    most frequent aggregate role for TV series)
 *  - crew: up to 10 people, one primary job per person, key roles first
 */
function collectCredits(type, de, en) {
  const source = type === 'tv'
    ? (de.aggregate_credits ?? en.aggregate_credits ?? de.credits ?? en.credits)
    : (de.credits ?? en.credits);
  if (!source || typeof source !== 'object') return null;

  const castRaw = Array.isArray(source.cast) ? source.cast : [];
  const crewRaw = Array.isArray(source.crew) ? source.crew : [];

  const cast = castRaw
    .filter((p) => p && typeof p.id === 'number' && p.name)
    .slice()
    .sort((a, b) => (a.order ?? 9999) - (b.order ?? 9999))
    .slice(0, 10)
    .map((p) => {
      const roles = Array.isArray(p.roles)
        ? p.roles.slice().sort((a, b) => (b.episode_count ?? 0) - (a.episode_count ?? 0))
        : [];
      const character = (typeof p.character === 'string' && p.character.trim())
        ? p.character.trim()
        : (roles.find((role) => role?.character)?.character ?? '').trim();
      return {
        id: p.id,
        name: p.name,
        ...(character ? { character: character.slice(0, 160) } : {}),
      };
    });

  const crewCandidates = [];
  for (const p of crewRaw) {
    if (!p || typeof p.id !== 'number' || !p.name) continue;
    if (Array.isArray(p.jobs) && p.jobs.length > 0) {
      const jobs = p.jobs
        .filter((entry) => entry && entry.job)
        .slice()
        .sort((a, b) => crewRank(a.job) - crewRank(b.job) || (b.episode_count ?? 0) - (a.episode_count ?? 0));
      const best = jobs[0];
      if (!best || crewRank(best.job) === 999) continue;
      crewCandidates.push({ id: p.id, name: p.name, job: best.job, department: p.department, rank: crewRank(best.job) });
    } else if (p.job) {
      const rank = crewRank(p.job);
      if (rank === 999) continue;
      crewCandidates.push({ id: p.id, name: p.name, job: p.job, department: p.department, rank });
    }
  }
  crewCandidates.sort((a, b) => a.rank - b.rank);
  const seen = new Set();
  const crew = [];
  for (const person of crewCandidates) {
    if (seen.has(person.id)) continue;
    seen.add(person.id);
    const entry = { id: person.id, name: person.name, job: person.job };
    if (person.department) entry.department = person.department;
    crew.push(entry);
    if (crew.length >= 10) break;
  }

  if (cast.length === 0 && crew.length === 0) return null;
  return {
    ...(cast.length > 0 ? { cast } : {}),
    ...(crew.length > 0 ? { crew } : {}),
  };
}

async function saveWork(data, expectedUpdatedAt, label) {
  const statements = workStatements(db, data, expectedUpdatedAt, {
    token: newCasToken(),
    ts: new Date().toISOString(),
    actor: 'tmdb-sync',
    action: 'tmdb-sync',
    detail: 'TMDB metadata hydration',
  });
  const results = await db.batch(statements);
  assertWritten(results[0], `✗ ${label}: work changed concurrently (admin edit?) — skipped, rerun tmdb:sync.`);
}

async function saveEpisode(data, expectedUpdatedAt, label) {
  const statements = episodeStatements(db, data, expectedUpdatedAt, {
    token: newCasToken(),
    ts: new Date().toISOString(),
    actor: 'tmdb-sync',
    action: 'tmdb-sync',
    detail: 'TMDB metadata hydration',
  });
  const results = await db.batch(statements);
  assertWritten(results[0], `✗ ${label}: episode changed concurrently (admin edit?) — skipped, rerun tmdb:sync.`);
}

async function syncWork(work) {
  const tmdbRef = work.tmdb;
  if (!tmdbRef || typeof tmdbRef.id !== 'number') return;

  const type = tmdbRef.type === 'tv' ? 'tv' : 'movie';
  const now = new Date().toISOString();
  try {
    const appendToResponse = type === 'tv' ? 'videos,aggregate_credits,credits' : 'videos,credits';
    const de = await tmdb(`/${type}/${tmdbRef.id}`, { language: 'de-DE', append_to_response: appendToResponse });
    await sleep(35);
    const en = await tmdb(`/${type}/${tmdbRef.id}`, { language: 'en-US', append_to_response: appendToResponse });

    const deTitle = type === 'movie' ? de.title : de.name;
    const enTitle = type === 'movie' ? en.title : en.name;
    const deOriginal = type === 'movie' ? de.original_title : de.original_name;
    const enOriginal = type === 'movie' ? en.original_title : en.original_name;

    work.title = {
      de: textOrKeep(deTitle || deOriginal, work.title?.de),
      en: textOrKeep(enTitle || enOriginal, work.title?.en),
    };
    if (work.title.de === undefined) delete work.title.de;
    if (work.title.en === undefined) delete work.title.en;

    const deOverview = textOrKeep(de.overview, work.description?.de);
    const enOverview = textOrKeep(en.overview, work.description?.en);
    if (deOverview || enOverview) {
      work.description = {};
      if (deOverview) work.description.de = deOverview;
      if (enOverview) work.description.en = enOverview;
    }

    const year = type === 'movie' ? yearOf(de.release_date) ?? yearOf(en.release_date) : yearOf(de.first_air_date) ?? yearOf(en.first_air_date);
    if (type === 'movie') {
      if (year) work.year = year;
      if (de.runtime || en.runtime) work.runtimeMinutes = de.runtime || en.runtime;
      delete work.firstAirYear;
    } else {
      if (year) work.firstAirYear = year;
      const runtime = de.episode_run_time?.[0] ?? en.episode_run_time?.[0];
      if (runtime) work.runtimeMinutes = runtime;
      delete work.year;
    }

    const countries = (de.origin_country?.length ? de.origin_country : en.origin_country) ?? [];
    if (countries.length > 0) work.originCountries = countries.map((code) => String(code).toUpperCase());

    const poster = de.poster_path || en.poster_path;
    const backdrop = de.backdrop_path || en.backdrop_path;
    if (poster || backdrop) {
      work.images = work.images ?? {};
      if (poster) work.images.posterPath = poster;
      if (backdrop) work.images.backdropPath = backdrop;
    }

    const trailer = pickTrailer([
      ['de', de.videos?.results],
      ['en', en.videos?.results],
    ]);
    if (trailer) work.trailer = trailer;

    const credits = collectCredits(type, de, en);
    if (credits) work.credits = credits;

    work.tmdb = { ...work.tmdb, fetchedAt: now };

    await saveWork(work, work._updatedAt, work.id);
    console.log(`✓ ${work.id} — ${work.title?.de || work.title?.en || ''}`);
  } catch (error) {
    failed += 1;
    console.error(`✗ ${work.id}: ${error.message}`);
  }
}

async function syncEpisode(episode) {
  const ref = episode.tmdb;
  if (!ref || typeof ref.seriesId !== 'number' || typeof ref.seasonNumber !== 'number' || typeof ref.episodeNumber !== 'number') return;

  const now = new Date().toISOString();
  try {
    const endpoint = `/tv/${ref.seriesId}/season/${ref.seasonNumber}/episode/${ref.episodeNumber}`;
    const de = await tmdb(endpoint, { language: 'de-DE' });
    await sleep(35);
    const en = await tmdb(endpoint, { language: 'en-US' });

    episode.title = {
      de: textOrKeep(de.name, episode.title?.de),
      en: textOrKeep(en.name, episode.title?.en),
    };
    if (episode.title.de === undefined) delete episode.title.de;
    if (episode.title.en === undefined) delete episode.title.en;

    const deOverview = textOrKeep(de.overview, episode.description?.de);
    const enOverview = textOrKeep(en.overview, episode.description?.en);
    if (deOverview || enOverview) {
      episode.description = {};
      if (deOverview) episode.description.de = deOverview;
      if (enOverview) episode.description.en = enOverview;
    }

    if (de.air_date || en.air_date) episode.airDate = de.air_date || en.air_date;
    const still = de.still_path || en.still_path;
    if (still) {
      episode.images = episode.images ?? {};
      episode.images.stillPath = still;
    }
    episode.tmdb = { ...episode.tmdb, fetchedAt: now };

    await saveEpisode(episode, episode._updatedAt, episode.id);
    console.log(`✓ ${episode.id} — ${episode.title?.de || episode.title?.en || ''}`);
  } catch (error) {
    failed += 1;
    console.error(`✗ ${episode.id}: ${error.message}`);
  }
}

const results = await db.batch(CATALOG_SELECTS.map((sql) => db.prepare(sql)));
const parts = rowsToEntities(batchResultsToRowSets(results));
const works = parts.works.filter((work) => work.tmdb && typeof work.tmdb.id === 'number');
const episodes = parts.episodes.filter((episode) => episode.tmdb && typeof episode.tmdb.seriesId === 'number');

console.log(`Syncing ${works.length} works and ${episodes.length} episodes with TMDB…`);
for (const work of works) {
  await syncWork(work);
  await sleep(35);
}
for (const episode of episodes) {
  await syncEpisode(episode);
  await sleep(35);
}

if (failed > 0) {
  console.error(`\nDone with ${failed} failed request set(s). Check the messages above.`);
  process.exit(1);
}
console.log('\nTMDB sync complete. Run `pnpm validate` and rebuild the site.');
