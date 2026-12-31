#!/usr/bin/env node
/**
 * Fetch TheTVDB (v4) and Trakt metadata into isolated source_* tables,
 * download top TVDB poster/backdrop artworks into Bunny Storage Zone
 * `mediathek-img/tvdb/...`, and populate external_ids.
 *
 * Reads credentials from .env and falls back to admin/.env (never logs values).
 */
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { connect } from '@bunny.net/database-client';
import { downloadAndUpload, resolveStorageConfig } from './lib/bunny-storage.mjs';

async function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  const raw = await readFile(filePath, 'utf8');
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
    if (!(key in process.env) && val) process.env[key] = val;
  }
}

await loadEnvFile('.env');
await loadEnvFile('admin/.env');

const dbUrl = process.env.BUNNY_DATABASE_URL;
const dbToken = process.env.BUNNY_DATABASE_WRITE_AUTH_TOKEN || process.env.BUNNY_DATABASE_AUTH_TOKEN || undefined;
const tvdbKey = process.env.TVDB_API_KEY || '';
const traktClientId = process.env.TRAKT_CLIENT_ID || '';

if (!dbUrl) throw new Error('BUNNY_DATABASE_URL is not set.');
if (!tvdbKey && !traktClientId) throw new Error('Neither TVDB_API_KEY nor TRAKT_CLIENT_ID is set.');

const db = connect({ url: dbUrl, authToken: dbToken });
const storage = await resolveStorageConfig(process.env.BUNNY_STORAGE_ZONE || 'mediathek-img');
const nowIso = new Date().toISOString();

async function queryAll(sql, args = []) {
  const res = await db.batch([db.prepare(sql).bind(...args)]);
  return res[0]?.rows || [];
}
async function execStmt(sql, args = []) {
  return db.prepare(sql).bind(...args).run();
}

const works = await queryAll('SELECT * FROM works');
const extRows = await queryAll("SELECT entity_id, provider, external_id FROM external_ids WHERE entity_kind = 'work'");
const extByWork = new Map();
for (const r of extRows) {
  if (!extByWork.has(r.entity_id)) extByWork.set(r.entity_id, {});
  extByWork.get(r.entity_id)[r.provider] = r.external_id;
}

// TheTVDB v4 login
let tvdbToken = null;
if (tvdbKey) {
  console.log('[TVDB] Logging into TheTVDB API v4 ...');
  const loginRes = await fetch('https://api4.thetvdb.com/v4/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ apikey: tvdbKey }),
  });
  if (!loginRes.ok) {
    throw new Error(`TVDB login failed (${loginRes.status}): ${await loginRes.text()}`);
  }
  const loginJson = await loginRes.json();
  tvdbToken = loginJson?.data?.token || null;
  if (!tvdbToken) throw new Error('TVDB login returned no token.');
  console.log('[TVDB] Authenticated.');
}

async function tvdbGet(path) {
  const res = await fetch(`https://api4.thetvdb.com/v4${path}`, {
    headers: {
      Authorization: `Bearer ${tvdbToken}`,
      accept: 'application/json',
    },
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json?.data ?? null;
}

async function traktGet(path) {
  const res = await fetch(`https://api.trakt.tv${path}`, {
    headers: {
      'Content-Type': 'application/json',
      'trakt-api-version': '2',
      'trakt-api-key': traktClientId,
      'User-Agent': 'Mediathek.community/1.0 (+https://mediathek.community)',
    },
  });
  if (!res.ok) return null;
  return await res.json();
}

function parseYoutubeKey(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('youtube.com')) return u.searchParams.get('v');
    if (u.hostname === 'youtu.be') return u.pathname.slice(1) || null;
  } catch {}
  return null;
}

function extFromUrl(url) {
  const clean = String(url).split('?')[0].toLowerCase();
  if (clean.endsWith('.png')) return 'png';
  if (clean.endsWith('.webp')) return 'webp';
  return 'jpg';
}

let tvdbMatched = 0;
let tvdbImgUploaded = 0;
let tvdbTrailersSaved = 0;
let traktMatched = 0;

for (const w of works) {
  const ext = extByWork.get(w.id) || {};
  const isSeries = w.kind === 'series';
  let tvdbId = ext.tvdb ? Number(ext.tvdb) : null;
  const imdbId = ext.imdb || null;

  // --- Trakt ---
  if (traktClientId) {
    let traktItem = null;
    try {
      const lookupPath = imdbId
        ? `/search/imdb/${encodeURIComponent(imdbId)}?type=${isSeries ? 'show' : 'movie'}`
        : w.tmdb_id
          ? `/search/tmdb/${encodeURIComponent(w.tmdb_id)}?type=${isSeries ? 'show' : 'movie'}`
          : `/search/${isSeries ? 'show' : 'movie'}?query=${encodeURIComponent(w.title_en || w.title_de || '')}`;
      const hits = await traktGet(lookupPath);
      const first = Array.isArray(hits) ? hits[0] : null;
      const obj = isSeries ? first?.show : first?.movie;
      if (obj?.ids?.trakt) {
        const slug = obj.ids.slug || obj.ids.trakt;
        traktItem = await traktGet(`/${isSeries ? 'shows' : 'movies'}/${encodeURIComponent(slug)}?extended=full`);
      }
    } catch {}

    if (traktItem?.ids?.trakt) {
      const tType = isSeries ? 'show' : 'movie';
      if (!tvdbId && traktItem.ids.tvdb) tvdbId = Number(traktItem.ids.tvdb);
      await execStmt(
        `INSERT OR REPLACE INTO source_trakt_works (
          trakt_id, trakt_type, slug, work_id, title, overview, year, runtime,
          rating, votes, genres_json, certification, imdb_id, tvdb_id, tmdb_id, source_url, fetched_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(traktItem.ids.trakt),
          tType,
          traktItem.ids.slug ?? null,
          w.id,
          traktItem.title ?? null,
          traktItem.overview ?? null,
          traktItem.year ?? null,
          traktItem.runtime ?? null,
          traktItem.rating ?? null,
          traktItem.votes ?? null,
          JSON.stringify(traktItem.genres ?? []),
          traktItem.certification ?? null,
          traktItem.ids.imdb ?? null,
          traktItem.ids.tvdb ? Number(traktItem.ids.tvdb) : null,
          traktItem.ids.tmdb ? Number(traktItem.ids.tmdb) : null,
          `https://trakt.tv/${isSeries ? 'shows' : 'movies'}/${traktItem.ids.slug || traktItem.ids.trakt}`,
          nowIso,
        ],
      );
      await execStmt(
        `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
         VALUES ('work', ?, 'trakt', ?, 'api', ?)`,
        [w.id, String(traktItem.ids.trakt), nowIso],
      );
      if (traktItem.ids.tvdb) {
        await execStmt(
          `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
           VALUES ('work', ?, 'tvdb', ?, 'trakt', ?)`,
          [w.id, String(traktItem.ids.tvdb), nowIso],
        );
      }
      if (traktItem.ids.imdb) {
        await execStmt(
          `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
           VALUES ('work', ?, 'imdb', ?, 'trakt', ?)`,
          [w.id, String(traktItem.ids.imdb), nowIso],
        );
      }
      traktMatched++;
    }
  }

  // --- TheTVDB v4 ---
  if (tvdbToken) {
    const tvdbType = isSeries ? 'series' : 'movie';
    if (!tvdbId && imdbId) {
      const found = await tvdbGet(`/search/remoteid/${encodeURIComponent(imdbId)}`);
      const hit = Array.isArray(found) ? found.find((r) => (isSeries ? r.series : r.movie)) : null;
      tvdbId = hit ? Number((isSeries ? hit.series : hit.movie).id) : null;
    }
    if (!tvdbId) {
      const q = encodeURIComponent(w.title_en || w.title_de || '');
      const yearParam = w.year ? `&year=${w.year}` : '';
      const found = await tvdbGet(`/search?query=${q}&type=${tvdbType}${yearParam}`);
      const first = Array.isArray(found) ? found[0] : null;
      if (first?.tvdb_id) tvdbId = Number(first.tvdb_id);
    }

    if (tvdbId && Number.isFinite(tvdbId)) {
      const detail = await tvdbGet(`/${isSeries ? 'series' : 'movies'}/${tvdbId}/extended?short=false`);
      if (detail) {
        const transDe = await tvdbGet(`/${isSeries ? 'series' : 'movies'}/${tvdbId}/translations/deu`);
        const transEn = await tvdbGet(`/${isSeries ? 'series' : 'movies'}/${tvdbId}/translations/eng`);
        const genres = Array.isArray(detail.genres) ? detail.genres.map((g) => g.name).filter(Boolean) : [];
        const ageRating = Array.isArray(detail.contentRatings)
          ? (detail.contentRatings.find((r) => r.country === 'deu') ?? detail.contentRatings[0])?.name ?? null
          : null;
        const remoteImdb = Array.isArray(detail.remoteIds)
          ? detail.remoteIds.find((r) => r.sourceName === 'IMDB')?.id ?? imdbId
          : imdbId;

        await execStmt(
          `INSERT OR REPLACE INTO source_tvdb_works (
            tvdb_id, tvdb_type, work_id, name_de, name_en, overview_de, overview_en,
            year, runtime, age_rating, genres_json, imdb_id, source_url, fetched_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tvdbId,
            tvdbType,
            w.id,
            transDe?.name ?? null,
            transEn?.name ?? detail.name ?? null,
            transDe?.overview ?? null,
            transEn?.overview ?? detail.overview ?? null,
            detail.year ? Number(detail.year) : null,
            detail.runtime ? Number(detail.runtime) : null,
            ageRating,
            JSON.stringify(genres),
            remoteImdb ?? null,
            `https://thetvdb.com/dereferrer/${tvdbType}/${tvdbId}`,
            nowIso,
          ],
        );
        await execStmt(
          `INSERT OR REPLACE INTO external_ids (entity_kind, entity_id, provider, external_id, matched_by, verified_at)
           VALUES ('work', ?, 'tvdb', ?, 'api', ?)`,
          [w.id, String(tvdbId), nowIso],
        );

        // Save best poster & backdrop artworks and upload to Bunny Storage
        const artworks = Array.isArray(detail.artworks) ? detail.artworks : [];
        const posterTypes = isSeries ? new Set([2]) : new Set([14]);
        const backdropTypes = isSeries ? new Set([3]) : new Set([15]);

        const pickBest = (types) =>
          artworks
            .filter((a) => types.has(Number(a.type)) && a.image)
            .sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0))[0] ?? null;

        const bestPoster = pickBest(posterTypes) ?? (detail.image ? { id: tvdbId * 10 + 1, type: 14, image: detail.image, score: 0, language: null } : null);
        const bestBackdrop = pickBest(backdropTypes);

        for (const [kind, art] of [['poster', bestPoster], ['backdrop', bestBackdrop]]) {
          if (!art?.image) continue;
          const imgUrl = art.image.startsWith('http') ? art.image : `https://artworks.thetvdb.com${art.image}`;
          const extName = extFromUrl(imgUrl);
          const remotePath = `tvdb/${kind}s/${tvdbId}.${extName}`;
          const up = await downloadAndUpload(storage, imgUrl, remotePath);
          const storagePath = up.status === 'uploaded' ? `/${kind}s/${tvdbId}.${extName}` : null;
          if (up.status === 'uploaded') tvdbImgUploaded++;
          await execStmt(
            `INSERT OR REPLACE INTO source_tvdb_artworks (
              tvdb_artwork_id, tvdb_type, tvdb_id, kind, language, image_url, storage_path, score, fetched_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              Number(art.id) || (tvdbId * 10 + (kind === 'poster' ? 1 : 2)),
              tvdbType,
              tvdbId,
              kind,
              art.language ?? null,
              imgUrl,
              storagePath,
              art.score ?? null,
              nowIso,
            ],
          );
        }

        // Trailers
        const trailers = Array.isArray(detail.trailers) ? detail.trailers.slice(0, 6) : [];
        for (let i = 0; i < trailers.length; i++) {
          const tr = trailers[i];
          if (!tr?.url) continue;
          const ytKey = parseYoutubeKey(tr.url);
          await execStmt(
            `INSERT OR REPLACE INTO source_tvdb_trailers (
              tvdb_type, tvdb_id, position, name, url, provider, key, language, fetched_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              tvdbType,
              tvdbId,
              i,
              tr.name ?? null,
              tr.url,
              ytKey ? 'youtube' : null,
              ytKey,
              tr.language ?? null,
              nowIso,
            ],
          );
          tvdbTrailersSaved++;
        }

        tvdbMatched++;
      }
    }
  }

  console.log(`  [${w.id}] trakt:${traktMatched} tvdb:${tvdbMatched}`);
}

console.log('\n=== SUMMARY ===');
console.log(`Trakt matched: ${traktMatched}/${works.length}`);
console.log(`TheTVDB matched: ${tvdbMatched}/${works.length}`);
console.log(`TheTVDB artworks uploaded to mediathek-img/tvdb/: ${tvdbImgUploaded}`);
console.log(`TheTVDB trailers saved: ${tvdbTrailersSaved}`);
