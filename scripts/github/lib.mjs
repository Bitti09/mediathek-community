/**
 * Shared helpers for the GitHub intake/update/refresh bots.
 *
 * The bots are the only writers outside the admin Studio, and GitHub is only
 * the collection/review queue: every catalog change goes straight into the
 * bunny.net Database (via scripts/lib/catalog-db-writer.mjs) and is announced
 * as an issue comment. Nothing here opens branches or pull requests.
 *
 * Security rules kept here (see .github/drafts/README.md):
 *   - issue text and URLs are untrusted data: never passed to a shell;
 *   - only one official URL is fetched, once, with an honest User-Agent, and
 *     only after the host passed the data-driven allow check;
 *   - redirects are re-validated per hop and private/reserved IPs are refused;
 *   - commands are only accepted from collaborators with write/triage access,
 *     verified through the API, never from the workflow's `if` alone.
 */
import { connect } from '@bunny.net/database-client';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import {
  CATALOG_SELECTS,
  batchResultsToRowSets,
  rowsToEntities,
} from '../lib/catalog-db-rows.mjs';

// ---------------------------------------------------------------------------
// Environment / database
// ---------------------------------------------------------------------------

export function requiredEnv(names) {
  const missing = names.filter((name) => !process.env[name]?.trim());
  if (missing.length) {
    console.error(`Missing environment: ${missing.join(', ')}`);
    process.exit(1);
  }
}

export function dbFromEnv() {
  return connect({
    url: String(process.env.BUNNY_DATABASE_URL ?? '').trim(),
    authToken: String(process.env.BUNNY_DATABASE_AUTH_TOKEN ?? '').trim() || undefined,
  });
}

/** Load every catalog entity from the database (the single source of truth). */
export async function loadCatalog(db) {
  const results = await db.batch(CATALOG_SELECTS.map((sql) => db.prepare(sql)));
  return rowsToEntities(batchResultsToRowSets(results));
}

// ---------------------------------------------------------------------------
// GitHub API
// ---------------------------------------------------------------------------

const GITHUB_API = 'https://api.github.com';

function githubHeaders() {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${String(process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN ?? '').trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'MediathekCommunityBot',
  };
}

export async function githubRequest(path, { method = 'GET', body } = {}) {
  const repo = process.env.GITHUB_REPOSITORY;
  const response = await fetch(`${GITHUB_API}/repos/${repo}${path}`, {
    method,
    headers: { ...githubHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`GitHub ${response.status} for ${method} ${path}: ${text.slice(0, 200)}`);
  }
  return response.status === 204 ? null : response.json();
}

export async function getIssue(number) {
  return githubRequest(`/issues/${number}`);
}

export async function getIssueComments(number) {
  return githubRequest(`/issues/${number}/comments?per_page=100`);
}

export async function commentOnIssue(number, body) {
  return githubRequest(`/issues/${number}/comments`, { method: 'POST', body: { body } });
}

export async function closeIssue(number) {
  return githubRequest(`/issues/${number}`, { method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
}

export async function addLabels(number, labels) {
  return githubRequest(`/issues/${number}/labels`, { method: 'POST', body: { labels } });
}

export async function removeLabel(number, label) {
  return githubRequest(`/issues/${number}/labels/${encodeURIComponent(label)}`, { method: 'DELETE' }).catch(() => null);
}

/** True when the login has write or triage access to the repository. */
export async function isMaintainer(login) {
  try {
    const permission = await githubRequest(`/collaborators/${encodeURIComponent(login)}/permission`);
    return ['admin', 'write', 'maintain', 'triage'].includes(permission?.permission);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Issue form parsing (the body is untrusted data)
// ---------------------------------------------------------------------------

/**
 * Parse an issue body produced by .github/ISSUE_TEMPLATE/add-link.yml into
 * the form fields. Markdown body shape: "### Field label" headings with the
 * value in the block below.
 */
export function parseIssueForm(body) {
  const fields = {};
  const text = String(body ?? '');
  const parts = text.split(/^### /m).slice(1);
  for (const part of parts) {
    const newline = part.indexOf('\n');
    const label = (newline === -1 ? part : part.slice(0, newline)).trim().toLowerCase();
    const value = (newline === -1 ? '' : part.slice(newline + 1)).trim();
    const key = label
      .replace(/\(.*?\)/g, '')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (key) fields[key] = value;
  }
  return {
    officialUrl: fields.official_mediathek_url ?? '',
    titleHint: fields.title_hint ?? '',
    yearHint: fields.year_hint ?? '',
    mediaType: fields.what_is_it ?? '',
    parentSeries: fields.series_season_episode_hint ?? '',
    notes: fields.notes_for_the_editor ?? '',
  };
}

// ---------------------------------------------------------------------------
// Safe single fetch of the official page
// ---------------------------------------------------------------------------

const BLOCKED_HOST_SUFFIXES = ['.local', '.internal', '.localhost'];
const UA = 'MediathekCommunityBot/1.0 (+https://github.com/Bitti09/mediathek-community; suggestions via GitHub issues)';

function isPrivateAddress(address) {
  if (isIP(address) === 4) {
    const octets = address.split('.').map(Number);
    return (
      octets[0] === 10 ||
      octets[0] === 127 ||
      (octets[0] === 169 && octets[1] === 254) ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      octets[0] === 0
    );
  }
  const lower = address.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

async function assertSafeHost(hostname) {
  const host = hostname.toLowerCase();
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    throw new Error(`blocked host ${host}`);
  }
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error(`blocked address ${host}`);
    return;
  }
  const addresses = (await lookup(host, { all: true })).map((entry) => entry.address);
  if (addresses.length === 0) throw new Error(`host ${host} does not resolve`);
  if (addresses.some(isPrivateAddress)) throw new Error(`host ${host} resolves to a private address`);
}

/**
 * Fetch one official page exactly once, honestly identified. Size and time are
 * capped; every redirect hop is re-validated. Never retries, never works
 * around blocks: a refusal is recorded as `unverified`, nothing else.
 */
export async function fetchOfficialPage(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('only https URLs are fetched');
  if (parsed.username || parsed.password) throw new Error('URLs with credentials are refused');
  await assertSafeHost(parsed.hostname);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(parsed, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
    });
    const finalUrl = new URL(response.url);
    await assertSafeHost(finalUrl.hostname);
    const buffer = await response.arrayBuffer();
    const body = buffer.byteLength > 512 * 1024
      ? new TextDecoder().decode(buffer.slice(0, 512 * 1024))
      : new TextDecoder().decode(buffer);
    return {
      ok: response.ok,
      status: response.status,
      finalUrl: finalUrl.href,
      body,
      title: extractTitle(body),
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractTitle(html) {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  if (og) return decodeEntities(og[1]).trim();
  const title = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return title ? decodeEntities(title[1]).trim() : '';
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// ---------------------------------------------------------------------------
// Data-driven host approval (no static broadcaster list)
// ---------------------------------------------------------------------------

/** Registrable-ish host label used as the broadcaster key, e.g. "ardmediathek". */
export function broadcasterKeyFromHost(hostname) {
  const labels = String(hostname).toLowerCase().split('.').filter(Boolean);
  const candidate = labels.length >= 2 ? labels[labels.length - 2] : labels[0] ?? 'unknown';
  const key = candidate.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key) ? key : 'unknown';
}

/**
 * A host is acceptable when its domain already appears in an official URL in
 * the catalog database, or when a maintainer explicitly approved it with an
 * `/approve-host <domain>` comment on the issue. Nothing else lets the bot
 * fetch.
 */
export function hostAllowed(hostname, catalog, approvedHosts = []) {
  const host = String(hostname).toLowerCase();
  const known = [...catalog.links, ...catalog.live].some((entry) => {
    try {
      const entryHost = new URL(entry.officialUrl).hostname.toLowerCase();
      return entryHost === host || host.endsWith(`.${entryHost}`) || entryHost.endsWith(`.${host}`);
    } catch {
      return false;
    }
  });
  if (known) return true;
  return approvedHosts.some((approved) => {
    const domain = String(approved).toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
    return host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);
  });
}

/** Collect `/approve-host <domain>` approvals from maintainer comments. */
export function approvedHostsFrom(comments) {
  const out = [];
  for (const comment of comments) {
    const match = String(comment.body ?? '').match(/^\/approve-host\s+(\S+)/m);
    if (match) out.push(match[1]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Slugs and ids
// ---------------------------------------------------------------------------

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'eintrag';
}

export function sourceIdFromUrl(url) {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1] ?? parsed.hostname;
    const cleaned = decodeURIComponent(last).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(cleaned) ? cleaned.slice(0, 60) : `seite-${Math.abs(hashString(url)).toString(36)}`;
  } catch {
    return `seite-${Math.abs(hashString(String(url))).toString(36)}`;
  }
}

function hashString(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return hash;
}

/** Free id for `prefix:slug`, appending -2, -3 … when the slug is taken. */
export function uniqueId(prefix, slug, taken) {
  let id = `${prefix}:${slug}`;
  let counter = 2;
  while (taken.has(id)) {
    id = `${prefix}:${slug}-${counter}`;
    counter += 1;
  }
  return id;
}

// ---------------------------------------------------------------------------
// Narrow validation of untrusted form input
// ---------------------------------------------------------------------------

export function normalizeIssueUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!/^https:\/\//i.test(value)) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  if (isPrivateAddress(parsed.hostname)) return null;
  return parsed.href;
}

export function parseSeasonEpisode(raw) {
  const match = String(raw ?? '').match(/s(\d{1,2})\s*e(\d{1,3})/i);
  if (!match) return null;
  return { season: Number(match[1]), episode: Number(match[2]) };
}

export function parseParentSeries(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { title: null, ...parseSeasonEpisode(value) };
  const [title, ...rest] = value.split(/[·|,]/);
  return { title: title.trim() || null, ...parseSeasonEpisode(rest.join(' ')) };
}

export function nowIso() {
  return new Date().toISOString();
}
