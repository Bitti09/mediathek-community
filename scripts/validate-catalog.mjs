#!/usr/bin/env node
/**
 * Validate the YAML catalog without starting Astro.
 * Usage: pnpm validate
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// CATALOG_DIR lets the local admin validate an alternate catalog copy (tests/preview).
const catalogDir = process.env.CATALOG_DIR ? path.resolve(process.env.CATALOG_DIR) : path.join(root, 'catalog');
const errors = [];
const warnings = [];

const THEMES = new Set(['documentary', 'music', 'culture']);
const QUALITIES = new Set(['sd', 'hd', 'fullHd', 'uhd']);
const AUDIO_KINDS = new Set(['original', 'dubbed', 'voice-over', 'audio-description']);
const STATES = new Set(['active', 'ended', 'unverified']);
const REGION_MODES = new Set(['only', 'except', 'all', 'unknown']);
const PAGE_KEYS = new Set(['home', 'movies', 'series', 'music', 'documentary', 'culture', 'live']);
const SECTION_KEYS = ['movies', 'series', 'music', 'documentary', 'culture'];

function err(file, message) {
  errors.push(`${path.relative(root, file)}: ${message}`);
}
function warn(file, message) {
  warnings.push(`${path.relative(root, file)}: ${message}`);
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (/\.ya?ml$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = await walk(catalogDir);
const works = new Map();
const episodes = new Map();
const links = new Map();
const linkTargets = new Map();
const collections = new Map();
const pages = new Map();
const live = new Map();
const highlightOwners = new Map();

for (const file of files) {
  const rel = path.relative(catalogDir, file).replaceAll(path.sep, '/');
  let data;
  try {
    data = parse(await readFile(file, 'utf8'));
  } catch (error) {
    err(file, `invalid YAML: ${error.message}`);
    continue;
  }
  if (!data || typeof data !== 'object') {
    err(file, 'file must contain a YAML mapping');
    continue;
  }

  if (/^movies\/[^/]+\.yaml$/.test(rel)) {
    const slug = rel.replace(/^movies\//, '').replace(/\.yaml$/, '');
    if (data.id !== `movie:${slug}`) err(file, `id must be "movie:${slug}"`);
    if (data.kind !== 'movie') err(file, 'kind must be "movie"');
    works.set(data.id, { data, file, kind: 'movie' });
  } else if (/^series\/[^/]+\/series\.yaml$/.test(rel)) {
    const slug = rel.split('/')[1];
    if (data.id !== `series:${slug}`) err(file, `id must be "series:${slug}"`);
    if (data.kind !== 'series') err(file, 'kind must be "series"');
    works.set(data.id, { data, file, kind: 'series' });
  } else if (/^series\/[^/]+\/episodes\/[^/]+\.yaml$/.test(rel)) {
    const seriesSlug = rel.split('/')[1];
    if (data.seriesId !== `series:${seriesSlug}`) err(file, `seriesId must be "series:${seriesSlug}"`);
    if (episodes.has(data.id)) err(file, `duplicate episode id ${data.id}`);
    episodes.set(data.id, { data, file });
  } else if (/^links\/[^/]+\/[^/]+\.yaml$/.test(rel)) {
    const [, broadcaster, filename] = rel.split('/');
    if (data.broadcaster !== broadcaster) err(file, `broadcaster must match folder "${broadcaster}"`);
    const sourceId = filename.replace(/\.yaml$/, '');
    if (String(data.sourceId) !== sourceId) err(file, `sourceId must match filename "${sourceId}"`);
    if (data.id !== `link:${broadcaster}:${data.sourceId}`) err(file, `id must be "link:${broadcaster}:${sourceId}"`);
    if (links.has(data.id)) err(file, `duplicate link id ${data.id}`);
    links.set(data.id, { data, file });
  } else if (/^collections\/[^/]+\.yaml$/.test(rel)) {
    if (collections.has(data.id)) err(file, `duplicate collection id ${data.id}`);
    collections.set(data.id, { data, file });
  } else if (/^pages\/[^/]+\.yaml$/.test(rel)) {
    const key = rel.replace(/^pages\//, '').replace(/\.yaml$/, '');
    if (!PAGE_KEYS.has(key)) err(file, `unknown page key "${key}"`);
    pages.set(key, { data, file });
  } else if (/^live\/[^/]+\/[^/]+\.yaml$/.test(rel)) {
    if (live.has(data.id)) err(file, `duplicate live id ${data.id}`);
    live.set(data.id, { data, file });
  }
}

function checkText(value, file, field, required = false) {
  if (value === undefined || value === null) {
    if (required) err(file, `${field} is required`);
    return;
  }
  if (typeof value !== 'object' || (!value.de && !value.en)) {
    err(file, `${field} must contain at least a German or English text`);
  }
  if (value.de !== undefined && typeof value.de !== 'string') err(file, `${field}.de must be a string`);
  if (value.en !== undefined && typeof value.en !== 'string') err(file, `${field}.en must be a string`);
}

function checkDate(value, file, field) {
  if (value === undefined) return;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) err(file, `${field} must be an ISO date/time`);
}

function checkAvailability(availability, file, { requireEnd = false } = {}) {
  if (!availability || typeof availability !== 'object') {
    err(file, 'availability is required');
    return;
  }
  if (availability.state && !STATES.has(availability.state)) err(file, `unknown availability.state "${availability.state}"`);
  if (availability.regionMode && !REGION_MODES.has(availability.regionMode)) err(file, `unknown regionMode "${availability.regionMode}"`);
  if (availability.regions !== undefined) {
    if (!Array.isArray(availability.regions) || availability.regions.some((code) => typeof code !== 'string' || !/^[A-Z]{2}$/.test(code))) {
      err(file, 'availability.regions must be ISO 3166-1 alpha-2 codes');
    }
  }
  checkDate(availability.endsAt, file, 'availability.endsAt');
  checkDate(availability.observedAt, file, 'availability.observedAt');
  if (requireEnd && !availability.endsAt) warn(file, 'no endsAt declared — this link will never enter "Leaving Soon"');
}

function checkTechnical(technical, file) {
  if (!technical) return;
  if (technical.quality && !QUALITIES.has(technical.quality)) err(file, `unknown quality "${technical.quality}"`);
  if (technical.audio !== undefined) {
    if (!Array.isArray(technical.audio)) err(file, 'technical.audio must be a list');
    else {
      for (const track of technical.audio) {
        if (!track || typeof track !== 'object') { err(file, 'audio entry must be a mapping'); continue; }
        if (typeof track.language !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(track.language)) err(file, `invalid audio language "${track.language}"`);
        if (!AUDIO_KINDS.has(track.kind)) err(file, `invalid audio kind "${track.kind}"`);
      }
    }
  }
  if (technical.subtitles !== undefined) {
    if (!Array.isArray(technical.subtitles) || technical.subtitles.some((tag) => typeof tag !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(tag))) {
      err(file, 'technical.subtitles must be BCP 47 language tags');
    }
  }
}

for (const [id, { data, file, kind }] of works) {
  checkText(data.title, file, 'title', true);
  checkText(data.description, file, 'description');
  if (!Array.isArray(data.themes) || data.themes.length === 0) err(file, 'themes must contain at least one theme');
  else data.themes.forEach((theme) => { if (!THEMES.has(theme)) err(file, `unknown theme "${theme}"`); });
  if (!Array.isArray(data.originCountries) || data.originCountries.length === 0) err(file, 'originCountries must not be empty');
  else data.originCountries.forEach((code) => { if (!/^[A-Z]{2}$/.test(code)) err(file, `invalid country code "${code}"`); });
  checkDate(data.addedAt, file, 'addedAt');
  if (!data.addedAt) err(file, 'addedAt is required');
  if (data.highlight !== undefined) {
    if (!Number.isInteger(data.highlight) || data.highlight < 1) err(file, 'highlight must be a positive integer');
    else if (highlightOwners.has(data.highlight)) err(file, `highlight ${data.highlight} is already used by ${highlightOwners.get(data.highlight)}`);
    else highlightOwners.set(data.highlight, id);
  }
  if (!data.tmdb || typeof data.tmdb.id !== 'number') warn(file, 'no TMDB id — after editing, run pnpm tmdb:sync to hydrate metadata');
  if (kind === 'movie' && data.firstAirYear !== undefined) err(file, 'movies use year, not firstAirYear');
  if (kind === 'series' && data.year !== undefined) err(file, 'series use firstAirYear, not year');
  if (data.credits !== undefined) {
    if (!data.credits || typeof data.credits !== 'object' || Array.isArray(data.credits)) err(file, 'credits must be a mapping with cast/crew');
    else {
      for (const key of ['cast', 'crew']) {
        if (data.credits[key] === undefined) continue;
        if (!Array.isArray(data.credits[key])) { err(file, `credits.${key} must be a list`); continue; }
        for (const person of data.credits[key]) {
          if (!person || typeof person !== 'object') { err(file, `credits.${key} entries must be mappings`); continue; }
          if (!Number.isFinite(Number(person.id)) || typeof person.name !== 'string' || !person.name.trim()) {
            err(file, `credits.${key}: every person needs a numeric id and a name`);
            break;
          }
        }
      }
    }
  }
}

for (const { data, file } of episodes.values()) {
  if (!data.id) err(file, 'episode id is required');
  if (!works.has(data.seriesId)) err(file, `series ${data.seriesId} does not exist`);
  if (!Number.isInteger(data.season) || data.season < 0) err(file, 'season must be a non-negative integer');
  if (!Number.isInteger(data.episode) || data.episode < 0) err(file, 'episode must be a non-negative integer');
  checkText(data.title, file, 'title', true);
  checkText(data.description, file, 'description');
  checkDate(data.airDate, file, 'airDate');
}

for (const { data, file } of links.values()) {
  if (!/^https:\/\//.test(data.officialUrl ?? '')) err(file, 'officialUrl must be an https URL');
  if (!data.channel) err(file, 'channel is required');
  const target = data.target;
  if (!target || !['movie', 'episode'].includes(target.kind)) err(file, 'target.kind must be "movie" or "episode"');
  else if (target.kind === 'movie' && !works.has(target.id)) err(file, `target movie ${target.id} does not exist`);
  else if (target.kind === 'episode' && !episodes.has(target.id)) err(file, `target episode ${target.id} does not exist`);
  checkAvailability(data.availability, file, { requireEnd: true });
  checkTechnical(data.technical, file);
  if (data.availability?.state === 'active' && data.availability?.reachable === false) {
    err(file, 'active link must have reachable: true (use state: unverified for unreachable pages)');
  }
  if (data.officialUrl) {
    const list = linkTargets.get(`${data.broadcaster}|${data.target?.id}`) ?? [];
    list.push(data.officialUrl);
    linkTargets.set(`${data.broadcaster}|${data.target?.id}`, list);
  }
}

for (const [key, list] of linkTargets) {
  if (new Set(list).size !== list.length) errors.push(`Duplicate officialUrl for ${key}`);
}

for (const { data, file } of collections.values()) {
  checkText(data.title, file, 'title', true);
  checkText(data.description, file, 'description');
  if (!Array.isArray(data.items)) { err(file, 'items must be a list'); continue; }
  const seen = new Set();
  for (const [index, item] of data.items.entries()) {
    const target = item?.target;
    if (!target) { err(file, `items[${index}].target is missing`); continue; }
    if (seen.has(`${target.kind}:${target.id}`)) err(file, `duplicate collection item ${target.id}`);
    seen.add(`${target.kind}:${target.id}`);
    checkText(item.note, file, `items[${index}].note`);
    if (target.kind === 'work') {
      if (!works.has(target.id)) err(file, `items[${index}] references unknown work ${target.id}`);
      if (!/^(movie|series):/.test(target.id)) err(file, `items[${index}] work id must start with movie: or series:`);
    } else if (target.kind === 'episode') {
      if (!episodes.has(target.id)) err(file, `items[${index}] references unknown episode ${target.id}`);
    } else {
      err(file, `items[${index}].target.kind must be "work" or "episode"`);
    }
  }
  if (data.active) {
    const from = Date.parse(data.active.from);
    const until = Date.parse(data.active.until);
    if (Number.isNaN(from) || Number.isNaN(until)) err(file, 'active.from/until must be ISO date/times');
    else if (from >= until) err(file, 'active.from must be before active.until');
  }
}

for (const { data, file } of pages.values()) {
  if (!Array.isArray(data.rows)) { err(file, 'rows must be a list'); continue; }
  for (const raw of data.rows) {
    if (typeof raw !== 'string') { err(file, 'row entries must be strings'); continue; }
    const [spec, scope] = raw.split('|');
    if (scope && !PAGE_KEYS.has(scope)) err(file, `row "${raw}" has unknown scope "${scope}"`);
    if (spec === 'newest' || spec === 'leaving-soon') continue;
    if (spec.startsWith('section:')) {
      if (!SECTION_KEYS.includes(spec.slice('section:'.length))) err(file, `row "${raw}" has unknown section`);
      continue;
    }
    if (spec.startsWith('collection:')) {
      const collectionId = spec.slice('collection:'.length);
      if (!collections.has(collectionId)) err(file, `row "${raw}" references unknown collection "${collectionId}"`);
      continue;
    }
    err(file, `unknown row "${raw}"`);
  }
}

for (const key of ['home', 'movies', 'series', 'music', 'documentary', 'culture']) {
  if (!pages.has(key)) warnings.push(`pages/${key}.yaml is missing — the built-in default rows will be used`);
}

for (const [, { data, file }] of live) {
  if (!/^https:\/\//.test(data.officialUrl ?? '')) err(file, 'officialUrl must be an https URL');
  if (!data.channel) err(file, 'channel is required');
  checkAvailability(data.availability, file);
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

console.log(`Checked ${files.length} catalog files: ${works.size} works, ${episodes.size} episodes, ${links.size} links, ${collections.size} collections, ${live.size} live entries.`);
for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length > 0) {
  console.error(`\n${errors.length} error(s):`);
  for (const error of errors) console.error(`  ✗ ${error}`);
  process.exit(1);
}
console.log('Catalog is valid.');
