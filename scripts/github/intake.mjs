#!/usr/bin/env node
/**
 * Intake bot — turns an approved suggestion issue into catalog rows in the
 * bunny.net Database. GitHub stays the collection/review queue only: this
 * script writes the normalized rows plus one catalog_audit entry, comments the
 * result on the issue and closes it. It never opens branches or PRs and never
 * writes files.
 *
 * Trigger: issue labelled `intake:approved` (see .github/drafts/workflows/02).
 *
 * Inputs (environment):
 *   GITHUB_TOKEN             bot token (Issues read/write)
 *   GITHUB_REPOSITORY        owner/repo
 *   ISSUE_NUMBER             issue number of the approved intake issue
 *   BUNNY_DATABASE_URL       (+ BUNNY_DATABASE_AUTH_TOKEN) catalog database
 *   TMDB_READ_ACCESS_TOKEN   or TMDB_API_KEY (optional; falls back to unverified)
 *
 * Behaviour (see .github/drafts/README.md):
 *   - parse the issue form; treat every value as untrusted data;
 *   - host check is data-driven: the domain must already appear in catalog
 *     links/live URLs, or a maintainer must have commented `/approve-host <domain>`;
 *   - fetch the official URL once with an honest User-Agent; a block, 404 or
 *     timeout is recorded as `unverified` — never retried, never circumvented;
 *   - TMDB supplies titles/descriptions/images/credits. High-confidence match
 *     only (unique result or exact title+year); otherwise the candidates are
 *     posted and the issue stays open;
 *   - duplicates are reported and nothing is written.
 */
import {
  addLabels,
  approvedHostsFrom,
  broadcasterKeyFromHost,
  closeIssue,
  commentOnIssue,
  dbFromEnv,
  fetchOfficialPage,
  getIssue,
  getIssueComments,
  hostAllowed,
  isMaintainer,
  loadCatalog,
  normalizeIssueUrl,
  nowIso,
  parseIssueForm,
  parseParentSeries,
  parseSeasonEpisode,
  requiredEnv,
  slugify,
  sourceIdFromUrl,
  uniqueId,
} from './lib.mjs';
import {
  episodeStatements,
  linkStatements,
  liveStatements,
  newCasToken,
  workStatements,
} from '../lib/catalog-db-writer.mjs';
import { fetchEpisodeEnrichment, fetchWorkEnrichment, searchTmdb, tmdbConfig } from '../lib/tmdb.mjs';

requiredEnv(['GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'ISSUE_NUMBER', 'BUNNY_DATABASE_URL']);

const issueNumber = Number(process.env.ISSUE_NUMBER);
const db = dbFromEnv();
const catalog = await loadCatalog(db);

const issue = await getIssue(issueNumber);
const comments = await getIssueComments(issueNumber);
const BOT_MARKER = '<!-- mediathek-intake-bot -->';

if (comments.some((comment) => String(comment.body ?? '').includes(BOT_MARKER))) {
  console.log(`Issue #${issueNumber} was already processed by the intake bot — nothing to do.`);
  process.exit(0);
}

const form = parseIssueForm(issue.body);
const url = normalizeIssueUrl(form.officialUrl);

if (!url) {
  await commentOnIssue(issueNumber, `${BOT_MARKER}\nDie URL ist keine gültige https-URL — bitte den Vorschlag korrigieren.`);
  await addLabels(issueNumber, ['intake:failed']);
  process.exit(1);
}

const hostname = new URL(url).hostname;

// `/approve-host` counts only from a maintainer — the bot checks that itself.
const maintainerComments = [];
for (const comment of comments) {
  if (comment.user?.type?.includes('Bot')) continue;
  const association = String(comment.author_association ?? '');
  const trustedComment = ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(association) || (await isMaintainer(comment.user?.login));
  if (trustedComment) maintainerComments.push(comment);
}
const approvedHosts = approvedHostsFrom(maintainerComments);

if (!hostAllowed(hostname, catalog, approvedHosts)) {
  await commentOnIssue(
    issueNumber,
    `${BOT_MARKER}\nDie Domain \`${hostname}\` ist noch nicht als offizielle Sender-Domain im Katalog bekannt. ` +
      'Ein Maintainer kann sie mit dem Kommentar `/approve-host <domain>` freigeben — bis dahin wird nichts abgerufen und nichts geschrieben.',
  );
  await addLabels(issueNumber, ['intake:needs-host']);
  process.exit(0);
}

// Duplicate check before anything is fetched.
const duplicateLink = catalog.links.find((link) => link.officialUrl === url);
if (duplicateLink) {
  await commentOnIssue(
    issueNumber,
    `${BOT_MARKER}\nDoppelt: Die URL ist bereits als \`${duplicateLink.id}\` im Katalog. Es wurde nichts geändert.`,
  );
  await closeIssue(issueNumber);
  process.exit(0);
}

// One honest fetch of the official page. A block is a fact, not an error.
let page = null;
try {
  page = await fetchOfficialPage(url);
} catch (error) {
  console.warn(`Fetch refused for ${url}: ${error.message}`);
}
const reachable = Boolean(page?.ok);
const observedAt = nowIso();
const state = reachable ? 'active' : 'unverified';

const broadcaster = broadcasterKeyFromHost(hostname);
const channel = (page?.title || hostname).split(/[—|·–]/)[0].trim().slice(0, 60) || broadcaster;
const availability = {
  regionMode: 'unknown',
  regions: [],
  reachable,
  state,
  observedAt,
};

// TMDB: titles/descriptions/images/credits come from here, technical facts stay
// with the broadcaster link. High-confidence match only.
const tmdbConfigured = tmdbConfig(process.env).configured;
const mediaTypeRaw = form.mediaType.toLowerCase();
const wantsLive = mediaTypeRaw.includes('live');
const wantsEpisode = mediaTypeRaw.includes('series');
const wantsMovie = mediaTypeRaw.includes('movie');

async function tmdbMatch(type, query, year) {
  const results = await searchTmdb(process.env, { type, query, year });
  if (results.length === 0) return { match: null, candidates: [] };
  const exact = year
    ? results.filter((r) => r.title.toLowerCase() === query.toLowerCase() && String(r.year) === String(year))
    : [];
  if (exact.length === 1) return { match: exact[0], candidates: results };
  if (results.length === 1) return { match: results[0], candidates: results };
  return { match: null, candidates: results };
}

function candidatesComment(candidates) {
  const lines = candidates.slice(0, 8).map((r, index) => `${index + 1}. ${r.title} (${r.year ?? '—'}) — TMDB ${r.type} ${r.id}`);
  return `${BOT_MARKER}\nKein eindeutiger TMDB-Treffer. Kandidaten:\n${lines.join('\n')}\n\n` +
    'Ein Maintainer kann den Match mit `/tmdb movie id <id>` oder `/tmdb tv id <id>` festlegen.';
}

function themeFromTmdb(tmdbGenres) {
  // Themes are the catalog's editorial sections (documentary/music/culture).
  // Derive from TMDB genres, default to "culture" and say so in the comment.
  if (tmdbGenres?.includes(99)) return ['documentary'];
  if (tmdbGenres?.includes(10402)) return ['music'];
  return ['culture'];
}

function countryFromHost(host) {
  const tld = String(host).split('.').pop();
  const map = { de: 'DE', at: 'AT', ch: 'CH', fr: 'FR', it: 'IT', lu: 'LU', nl: 'NL', be: 'BE', uk: 'GB' };
  return map[tld] ?? 'DE';
}

const created = [];
const notes = [];
const meta = () => ({ token: newCasToken(), ts: nowIso(), actor: 'intake-bot', action: 'create', detail: `issue #${issueNumber}` });

async function writeOne(statements, label) {
  const results = await db.batch(statements);
  if (results[0]?.rowsAffected !== 1) throw new Error(`Schreibkonflikt für ${label} — nichts wurde übernommen.`);
  created.push(label);
}

if (wantsLive) {
  const id = uniqueId('live', slugify(`${broadcaster}-${channel}`), new Set(catalog.live.map((e) => e.id)));
  await writeOne(
    liveStatements(
      db,
      { id, broadcaster, channel, officialUrl: url, topics: [], availability },
      null,
      meta(),
    ),
    `live/${id}`,
  );
} else {
  const parent = parseParentSeries(form.parentSeries);
  const titleHint = form.titleHint.trim() || page?.title || '';
  const yearHint = form.yearHint.trim() || undefined;

  let tmdbType = wantsEpisode ? 'tv' : wantsMovie ? 'movie' : null;
  let seriesWork = null;
  let episode = null;
  let work = null;

  if (tmdbConfigured && !wantsEpisode) {
    const searchType = tmdbType ?? 'movie';
    const { match, candidates } = await tmdbMatch(searchType, titleHint || '—', yearHint);
    if (!match && !tmdbType) {
      const tv = await tmdbMatch('tv', titleHint || '—', yearHint).catch(() => ({ match: null, candidates: [] }));
      if (tv.match) {
        await commentOnIssue(
          issueNumber,
          `${BOT_MARKER}\nDer Vorschlag sieht nach einer Serie aus (TMDB tv ${tv.match.id}). Bitte als „Series episode“ mit SxxExx erneut einreichen.`,
        );
        process.exit(0);
      }
      if (candidates.length || tv.candidates.length) {
        await commentOnIssue(issueNumber, candidatesComment([...candidates, ...(tv.candidates ?? [])]));
        await addLabels(issueNumber, ['intake:needs-tmdb']);
        process.exit(0);
      }
    }
    if (match) {
      const enrichment = await fetchWorkEnrichment(process.env, match.type, match.id);
      const id = uniqueId(match.type === 'tv' ? 'series' : 'movie', slugify(enrichment.title?.de || enrichment.title?.en || titleHint), new Set([
        ...catalog.works.map((w) => w.id),
        ...created.map((label) => label.split('/')[1]),
      ]));
      work = {
        id,
        kind: match.type === 'tv' ? 'series' : 'movie',
        title: enrichment.title,
        ...(enrichment.description && Object.keys(enrichment.description).length ? { description: enrichment.description } : {}),
        ...(match.type === 'tv' ? { firstAirYear: enrichment.year } : { year: enrichment.year }),
        ...(enrichment.runtimeMinutes ? { runtimeMinutes: enrichment.runtimeMinutes } : {}),
        themes: themeFromTmdb(),
        originCountries: enrichment.originCountries?.length ? enrichment.originCountries : [countryFromHost(hostname)],
        addedAt: observedAt,
        tmdb: { type: match.type, id: match.id, matchedBy: 'auto', fetchedAt: enrichment.fetchedAt },
        ...(enrichment.images ? { images: enrichment.images } : {}),
        ...(enrichment.trailer ? { trailer: enrichment.trailer } : {}),
        ...(enrichment.credits ? { credits: enrichment.credits } : {}),
      };
      notes.push('Themen aus TMDB-Genres abgeleitet (Standard „culture“) — bitte im Studio prüfen.');
      await writeOne(workStatements(db, work, null, meta()), `works/${work.id}`);
    }
  } else if (!tmdbConfigured) {
    notes.push('TMDB nicht konfiguriert — der Datensatz bleibt ohne Metadaten und ist ungeprüft.');
    const id = uniqueId(wantsEpisode ? 'series' : 'movie', slugify(titleHint || page?.title || hostname), new Set(catalog.works.map((w) => w.id)));
    work = {
      id,
      kind: wantsEpisode ? 'series' : 'movie',
      title: { de: titleHint || page?.title || id },
      ...(wantsEpisode ? { firstAirYear: undefined } : {}),
      themes: ['culture'],
      originCountries: [countryFromHost(hostname)],
      addedAt: observedAt,
    };
    await writeOne(workStatements(db, work, null, meta()), `works/${work.id}`);
  }

  if (wantsEpisode) {
    const seasonEpisode = parseSeasonEpisode(form.parentSeries) ?? parseSeasonEpisode(`${form.notes} ${titleHint}`);
    if (!work) {
      const { match, candidates } = await tmdbMatch('tv', parent.title || titleHint || '—', yearHint);
      if (!match) {
        await commentOnIssue(issueNumber, candidatesComment(candidates));
        await addLabels(issueNumber, ['intake:needs-tmdb']);
        process.exit(0);
      }
      const enrichment = await fetchWorkEnrichment(process.env, 'tv', match.id);
      const id = uniqueId('series', slugify(enrichment.title?.de || enrichment.title?.en || parent.title || titleHint), new Set(catalog.works.map((w) => w.id)));
      work = {
        id,
        kind: 'series',
        title: enrichment.title,
        ...(enrichment.description && Object.keys(enrichment.description).length ? { description: enrichment.description } : {}),
        ...(enrichment.year ? { firstAirYear: enrichment.year } : {}),
        themes: themeFromTmdb(),
        originCountries: enrichment.originCountries?.length ? enrichment.originCountries : [countryFromHost(hostname)],
        addedAt: observedAt,
        tmdb: { type: 'tv', id: match.id, matchedBy: 'auto', fetchedAt: enrichment.fetchedAt },
        ...(enrichment.images ? { images: enrichment.images } : {}),
      };
      await writeOne(workStatements(db, work, null, meta()), `works/${work.id}`);
    }
    if (!seasonEpisode) {
      await commentOnIssue(
        issueNumber,
        `${BOT_MARKER}\nFür eine Folge brauche ich Staffel und Nummer, z. B. „S01E02“ im Feld „Series / season-episode hint“. ` +
          `Die Serie \`${work.id}\` wurde angelegt — bitte ergänzen.`,
      );
      await addLabels(issueNumber, ['intake:needs-episode']);
      process.exit(0);
    }
    const seriesTmdbId = work.tmdb?.id;
    let epEnrichment = null;
    if (tmdbConfigured && seriesTmdbId) {
      epEnrichment = await fetchEpisodeEnrichment(process.env, {
        seriesId: seriesTmdbId,
        seasonNumber: seasonEpisode.season,
        episodeNumber: seasonEpisode.episode,
      }).catch(() => null);
    }
    const slug = `${work.id.split(':')[1]}-s${String(seasonEpisode.season).padStart(2, '0')}e${String(seasonEpisode.episode).padStart(2, '0')}`;
    const id = uniqueId('episode', slug, new Set(catalog.episodes.map((e) => e.id)));
    episode = {
      id,
      seriesId: work.id,
      season: seasonEpisode.season,
      episode: seasonEpisode.episode,
      title: epEnrichment?.title?.de || epEnrichment?.title?.en ? epEnrichment.title : { de: `${parent.title || work.title?.de || ''} S${seasonEpisode.season}E${seasonEpisode.episode}` },
      ...(epEnrichment?.description && Object.keys(epEnrichment.description).length ? { description: epEnrichment.description } : {}),
      ...(epEnrichment?.airDate ? { airDate: epEnrichment.airDate } : {}),
      addedAt: observedAt,
      ...(seriesTmdbId ? { tmdb: { type: 'tv', seriesId: seriesTmdbId, seasonNumber: seasonEpisode.season, episodeNumber: seasonEpisode.episode, fetchedAt: nowIso() } } : {}),
    };
    await writeOne(episodeStatements(db, episode, null, meta()), `episodes/${episode.id}`);
  }

  if (work || episode) {
    const target = episode ? { kind: 'episode', id: episode.id } : { kind: 'movie', id: work.id };
    const taken = new Set(catalog.links.map((l) => l.id));
    const baseId = `link:${broadcaster}:${sourceIdFromUrl(url)}`;
    let finalId = baseId;
    for (let counter = 2; taken.has(finalId); counter += 1) finalId = `${baseId}-${counter}`;
    const sourceId = finalId.slice(`link:${broadcaster}:`.length);
    const link = {
      id: finalId,
      broadcaster,
      channel,
      sourceId,
      officialUrl: url,
      target,
      firstSeenAt: observedAt,
      availability,
    };
    await writeOne(linkStatements(db, link, null, meta()), `links/${finalId}`);
    if (!reachable) {
      notes.push('Die offizielle Seite war für den Bot nicht erreichbar — der Link ist als „unverified“ gespeichert, ohne die Seite zu umgehen.');
    }
  }
}

await commentOnIssue(
  issueNumber,
  `${BOT_MARKER}\nÜbernommen in die Katalog-Database:\n${created.map((label) => `- \`${label}\``).join('\n')}\n` +
    (notes.length ? `\nHinweise:\n${notes.map((note) => `- ${note}`).join('\n')}\n` : '') +
    '\nPlayback, Geo-Blocking und DRM bleiben auf der Seite des Senders. Vorschlag geschlossen.',
);
await closeIssue(issueNumber);
console.log(`Issue #${issueNumber}: wrote ${created.join(', ')}`);
