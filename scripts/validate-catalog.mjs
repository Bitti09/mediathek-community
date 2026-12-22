#!/usr/bin/env node
/**
 * Validate the catalog in the bunny.net Database (the only catalog source)
 * and the i18n UI strings. Usage: pnpm validate
 *
 * Needs BUNNY_DATABASE_URL (+ optional BUNNY_DATABASE_AUTH_TOKEN) in the
 * environment or `.env`. The entity checks mirror admin/lib/store.mjs so a
 * write the admin accepts always validates clean here.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '@bunny.net/database-client';
import {
  CATALOG_SELECTS,
  batchResultsToRowSets,
  rowsToEntities,
} from './lib/catalog-db-rows.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const url = process.env.BUNNY_DATABASE_URL?.trim();
if (!url) {
  console.error('BUNNY_DATABASE_URL is not set — the catalog lives in the bunny.net Database.');
  console.error('Copy .env.example to .env and add BUNNY_DATABASE_URL (+ BUNNY_DATABASE_AUTH_TOKEN).');
  process.exit(1);
}
const db = connect({ url, authToken: process.env.BUNNY_DATABASE_AUTH_TOKEN?.trim() || undefined });

const errors = [];
const warnings = [];

const THEMES = new Set(['documentary', 'music', 'culture']);
const QUALITIES = new Set(['sd', 'hd', 'fullHd', 'uhd']);
const AUDIO_KINDS = new Set(['original', 'dubbed', 'voice-over', 'audio-description']);
const STATES = new Set(['active', 'ended', 'unverified']);
const REGION_MODES = new Set(['only', 'except', 'all', 'unknown']);
const PAGE_KEYS = new Set(['home', 'movies', 'series', 'music', 'documentary', 'culture', 'live']);
const SECTION_KEYS = ['movies', 'series', 'music', 'documentary', 'culture'];

const results = await db.batch(CATALOG_SELECTS.map((sql) => db.prepare(sql)));
const parts = rowsToEntities(batchResultsToRowSets(results));

const works = new Map(parts.works.map((work) => [work.id, work]));
const episodes = new Map(parts.episodes.map((episode) => [episode.id, episode]));
const links = new Map(parts.links.map((link) => [link.id, link]));
const collections = new Map(parts.collections.map((collection) => [collection.id, collection]));
const live = new Map(parts.live.map((entry) => [entry.id, entry]));
const highlightOwners = new Map();

function err(label, message) {
  errors.push(`${label}: ${message}`);
}
function warn(label, message) {
  warnings.push(`${label}: ${message}`);
}

function checkText(value, label, field, required = false) {
  if (value === undefined || value === null) {
    if (required) err(label, `${field} is required`);
    return;
  }
  if (typeof value !== 'object' || (!value.de && !value.en)) {
    err(label, `${field} must contain at least a German or English text`);
  }
  if (value.de !== undefined && typeof value.de !== 'string') err(label, `${field}.de must be a string`);
  if (value.en !== undefined && typeof value.en !== 'string') err(label, `${field}.en must be a string`);
}

function checkDate(value, label, field) {
  if (value === undefined) return;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) err(label, `${field} must be an ISO date/time`);
}

function checkAvailability(availability, label, { requireEnd = false } = {}) {
  if (!availability || typeof availability !== 'object') {
    err(label, 'availability is required');
    return;
  }
  if (availability.state && !STATES.has(availability.state)) err(label, `unknown availability.state "${availability.state}"`);
  if (availability.regionMode && !REGION_MODES.has(availability.regionMode)) err(label, `unknown regionMode "${availability.regionMode}"`);
  if (availability.regions !== undefined) {
    if (!Array.isArray(availability.regions) || availability.regions.some((code) => typeof code !== 'string' || !/^[A-Z]{2}$/.test(code))) {
      err(label, 'availability.regions must be ISO 3166-1 alpha-2 codes');
    }
  }
  checkDate(availability.endsAt, label, 'availability.endsAt');
  checkDate(availability.observedAt, label, 'availability.observedAt');
  if (requireEnd && !availability.endsAt) warn(label, 'no endsAt declared — this link will never enter "Leaving Soon"');
}

function checkTechnical(technical, label) {
  if (!technical) return;
  if (technical.quality && !QUALITIES.has(technical.quality)) err(label, `unknown quality "${technical.quality}"`);
  if (technical.audio !== undefined) {
    if (!Array.isArray(technical.audio)) err(label, 'technical.audio must be a list');
    else {
      for (const track of technical.audio) {
        if (!track || typeof track !== 'object') { err(label, 'audio entry must be a mapping'); continue; }
        if (typeof track.language !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(track.language)) err(label, `invalid audio language "${track.language}"`);
        if (!AUDIO_KINDS.has(track.kind)) err(label, `invalid audio kind "${track.kind}"`);
      }
    }
  }
  if (technical.subtitles !== undefined) {
    if (!Array.isArray(technical.subtitles) || technical.subtitles.some((tag) => typeof tag !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(tag))) {
      err(label, 'technical.subtitles must be BCP 47 language tags');
    }
  }
}

for (const [id, work] of works) {
  checkText(work.title, id, 'title', true);
  checkText(work.description, id, 'description');
  if (!Array.isArray(work.themes) || work.themes.length === 0) err(id, 'themes must contain at least one theme');
  else work.themes.forEach((theme) => { if (!THEMES.has(theme)) err(id, `unknown theme "${theme}"`); });
  if (!Array.isArray(work.originCountries) || work.originCountries.length === 0) err(id, 'originCountries must not be empty');
  else work.originCountries.forEach((code) => { if (!/^[A-Z]{2}$/.test(code)) err(id, `invalid country code "${code}"`); });
  checkDate(work.addedAt, id, 'addedAt');
  if (!work.addedAt) err(id, 'addedAt is required');
  if (!/^movie:|^series:/.test(id)) err(id, 'work id must start with movie: or series:');
  if (work.highlight !== undefined) {
    if (!Number.isInteger(work.highlight) || work.highlight < 1) err(id, 'highlight must be a positive integer');
    else if (highlightOwners.has(work.highlight)) err(id, `highlight ${work.highlight} is already used by ${highlightOwners.get(work.highlight)}`);
    else highlightOwners.set(work.highlight, id);
  }
  if (!work.tmdb || typeof work.tmdb.id !== 'number') warn(id, 'no TMDB id — run pnpm tmdb:sync to hydrate metadata');
  if (work.kind === 'movie' && work.firstAirYear !== undefined) err(id, 'movies use year, not firstAirYear');
  if (work.kind === 'series' && work.year !== undefined) err(id, 'series use firstAirYear, not year');
  if (work.credits !== undefined) {
    for (const key of ['cast', 'crew']) {
      if (work.credits[key] === undefined) continue;
      if (!Array.isArray(work.credits[key])) { err(id, `credits.${key} must be a list`); continue; }
      for (const person of work.credits[key]) {
        if (!person || typeof person !== 'object') { err(id, `credits.${key} entries must be mappings`); continue; }
        if (!Number.isFinite(Number(person.id)) || typeof person.name !== 'string' || !person.name.trim()) {
          err(id, `credits.${key}: every person needs a numeric id and a name`);
          break;
        }
      }
    }
  }
}

for (const [id, episode] of episodes) {
  if (!episode.seriesId) err(id, 'seriesId is required');
  else if (!works.has(episode.seriesId)) err(id, `series ${episode.seriesId} does not exist`);
  if (!Number.isInteger(episode.season) || episode.season < 0) err(id, 'season must be a non-negative integer');
  if (!Number.isInteger(episode.episode) || episode.episode < 0) err(id, 'episode must be a non-negative integer');
  checkText(episode.title, id, 'title', true);
  checkText(episode.description, id, 'description');
  checkDate(episode.airDate, id, 'airDate');
}

const linkTargets = new Map();
for (const [id, link] of links) {
  if (!/^https:\/\//.test(link.officialUrl ?? '')) err(id, 'officialUrl must be an https URL');
  if (!link.channel) err(id, 'channel is required');
  const target = link.target;
  if (!target || !['movie', 'episode'].includes(target.kind)) err(id, 'target.kind must be "movie" or "episode"');
  else if (target.kind === 'movie' && !works.has(target.id)) err(id, `target movie ${target.id} does not exist`);
  else if (target.kind === 'episode' && !episodes.has(target.id)) err(id, `target episode ${target.id} does not exist`);
  checkAvailability(link.availability, id, { requireEnd: true });
  checkTechnical(link.technical, id);
  if (link.availability?.state === 'active' && link.availability?.reachable === false) {
    err(id, 'active link must have reachable: true (use state: unverified for unreachable pages)');
  }
  if (link.officialUrl) {
    const key = `${link.broadcaster}|${link.target?.id}`;
    const list = linkTargets.get(key) ?? [];
    list.push(link.officialUrl);
    linkTargets.set(key, list);
  }
}

for (const [key, list] of linkTargets) {
  if (new Set(list).size !== list.length) errors.push(`Duplicate officialUrl for ${key}`);
}

for (const [id, collection] of collections) {
  checkText(collection.title, id, 'title', true);
  checkText(collection.description, id, 'description');
  if (!Array.isArray(collection.items)) { err(id, 'items must be a list'); continue; }
  const seen = new Set();
  for (const [index, item] of collection.items.entries()) {
    const target = item?.target;
    if (!target) { err(id, `items[${index}].target is missing`); continue; }
    if (seen.has(`${target.kind}:${target.id}`)) err(id, `duplicate collection item ${target.id}`);
    seen.add(`${target.kind}:${target.id}`);
    checkText(item.note, id, `items[${index}].note`);
    if (target.kind === 'work') {
      if (!works.has(target.id)) err(id, `items[${index}] references unknown work ${target.id}`);
    } else if (target.kind === 'episode') {
      if (!episodes.has(target.id)) err(id, `items[${index}] references unknown episode ${target.id}`);
    } else {
      err(id, `items[${index}].target.kind must be "work" or "episode"`);
    }
  }
  if (collection.active) {
    const from = Date.parse(collection.active.from);
    const until = Date.parse(collection.active.until);
    if (Number.isNaN(from) || Number.isNaN(until)) err(id, 'active.from/until must be ISO date/times');
    else if (from >= until) err(id, 'active.from must be before active.until');
  }
}

for (const [key, page] of parts.pages) {
  if (!PAGE_KEYS.has(key)) err(`pages/${key}`, `unknown page key "${key}"`);
  if (!Array.isArray(page.rows)) { err(`pages/${key}`, 'rows must be a list'); continue; }
  for (const raw of page.rows) {
    if (typeof raw !== 'string') { err(`pages/${key}`, 'row entries must be strings'); continue; }
    const [spec, scope] = raw.split('|');
    if (scope && !PAGE_KEYS.has(scope)) err(`pages/${key}`, `row "${raw}" has unknown scope "${scope}"`);
    if (spec === 'newest' || spec === 'leaving-soon') continue;
    if (spec.startsWith('section:')) {
      if (!SECTION_KEYS.includes(spec.slice('section:'.length))) err(`pages/${key}`, `row "${raw}" has unknown section`);
      continue;
    }
    if (spec.startsWith('collection:')) {
      const collectionId = spec.slice('collection:'.length);
      if (!collections.has(collectionId)) err(`pages/${key}`, `row "${raw}" references unknown collection "${collectionId}"`);
      continue;
    }
    err(`pages/${key}`, `unknown row "${raw}"`);
  }
}

for (const key of ['home', 'movies', 'series', 'music', 'documentary', 'culture']) {
  if (!parts.pages.has(key)) warnings.push(`pages/${key} is missing — the built-in default rows will be used`);
}

for (const [id, entry] of live) {
  if (!/^https:\/\//.test(entry.officialUrl ?? '')) err(id, 'officialUrl must be an https URL');
  if (!entry.channel) err(id, 'channel is required');
  checkAvailability(entry.availability, id);
}

// UI strings: both languages must be valid JSON objects with the same keys and non-empty strings.
try {
  const i18nDir = path.join(root, 'i18n');
  const de = JSON.parse(await readFile(path.join(i18nDir, 'de.json'), 'utf8'));
  const en = JSON.parse(await readFile(path.join(i18nDir, 'en.json'), 'utf8'));
  for (const [lang, data] of [['de', de], ['en', en]]) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) { warnings.push(`i18n/${lang}.json must be a JSON object`); continue; }
    for (const [key, value] of Object.entries(data)) {
      if (typeof value !== 'string' || !value.trim()) warnings.push(`i18n/${lang}.json: "${key}" must be a non-empty string`);
    }
  }
  if (de && en && typeof de === 'object' && typeof en === 'object') {
    const deKeys = Object.keys(de);
    const enKeys = Object.keys(en);
    const missingInEn = deKeys.filter((key) => !(key in en));
    const missingInDe = enKeys.filter((key) => !(key in de));
    for (const key of missingInEn) warnings.push(`i18n: "${key}" is missing in en.json`);
    for (const key of missingInDe) warnings.push(`i18n: "${key}" is missing in de.json`);
  }
} catch (error) {
  warnings.push(`i18n files could not be checked: ${error.message}`);
}

console.log(
  `Checked catalog database: ${works.size} works, ${episodes.size} episodes, ${links.size} links, ` +
    `${collections.size} collections, ${live.size} live entries.`,
);
for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length > 0) {
  console.error(`\n${errors.length} error(s):`);
  for (const error of errors) console.error(`  ✗ ${error}`);
  process.exit(1);
}
console.log('Catalog is valid.');
