#!/usr/bin/env node
/**
 * Update bot — maintainer commands that touch exactly one catalog record in
 * the bunny.net Database. GitHub stays the review queue: the result is an
 * issue comment, never a branch or PR.
 *
 * Trigger: issue labelled `update:approved`, or a maintainer comment
 *   /update link <link-id>     re-fetch that one official page and update the
 *                              availability/technical facts that changed
 *   /update tmdb <work-id> <movie|tv> <tmdb-id>
 *                              redo the TMDB match and refresh titles, texts,
 *                              images, trailer and credits
 *
 * Inputs (environment): GITHUB_TOKEN, GITHUB_REPOSITORY, ISSUE_NUMBER,
 *   BUNNY_DATABASE_URL (+ BUNNY_DATABASE_AUTH_TOKEN),
 *   TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY (for /update tmdb).
 *
 * Every write is one CAS-guarded batch (scripts/lib/catalog-db-writer.mjs);
 * a lost race means someone else changed the record first — the bot then
 * reports "no change" instead of clobbering it.
 */
import {
  commentOnIssue,
  dbFromEnv,
  fetchOfficialPage,
  getIssue,
  getIssueComments,
  isMaintainer,
  loadCatalog,
  nowIso,
  requiredEnv,
} from './lib.mjs';
import { linkStatements, newCasToken, workStatements } from '../lib/catalog-db-writer.mjs';
import { fetchWorkEnrichment, tmdbConfig } from '../lib/tmdb.mjs';

requiredEnv(['GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'ISSUE_NUMBER', 'BUNNY_DATABASE_URL']);

const issueNumber = Number(process.env.ISSUE_NUMBER);
const db = dbFromEnv();
const catalog = await loadCatalog(db);
const issue = await getIssue(issueNumber);
const comments = await getIssueComments(issueNumber);
const BOT_MARKER = '<!-- mediathek-update-bot -->';

if (comments.some((comment) => String(comment.body ?? '').includes(BOT_MARKER))) {
  console.log(`Issue #${issueNumber} already ran the update bot — nothing to do.`);
  process.exit(0);
}

/** Parse only the exact command grammar; anything else is ignored. */
function commandFrom(text) {
  const link = String(text).match(/^\/update\s+link\s+(\S+)\s*$/m);
  if (link) return { kind: 'link', id: link[1] };
  const tmdb = String(text).match(/^\/update\s+tmdb\s+(\S+)\s+(movie|tv)\s+(\d+)\s*$/m);
  if (tmdb) return { kind: 'tmdb', id: tmdb[1], tmdbType: tmdb[2], tmdbId: Number(tmdb[3]) };
  return null;
}

const launcher = comments.find((comment) => commandFrom(comment.body) && !comment.user?.type?.includes('Bot'));
const command = launcher ? commandFrom(launcher.body) : null;
if (!command) {
  await commentOnIssue(
    issueNumber,
    `${BOT_MARKER}\nKein gültiges Kommando gefunden. Erlaubt sind \`/update link <link-id>\` und \`/update tmdb <work-id> <movie|tv> <tmdb-id>\` — als Kommentar von einem Maintainer.`,
  );
  process.exit(0);
}

// Authorization is checked here through the API — the workflow's `if` is not
// an authorization check.
const trusted = String(launcher.user?.type ?? '').includes('Bot')
  ? false
  : (await isMaintainer(launcher.user?.login))
    || launcher.author_association === 'MEMBER';
if (!trusted) {
  await commentOnIssue(issueNumber, `${BOT_MARKER}\nNur Maintainer dürfen \`/update\`-Kommandos ausführen.`);
  process.exit(1);
}

const meta = () => ({ token: newCasToken(), ts: nowIso(), actor: 'update-bot', action: 'update', detail: `issue #${issueNumber}` });

if (command.kind === 'link') {
  const link = catalog.links.find((entry) => entry.id === command.id);
  if (!link) {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\nLink \`${command.id}\` ist nicht im Katalog.`);
    process.exit(0);
  }
  let page = null;
  try {
    page = await fetchOfficialPage(link.officialUrl);
  } catch (error) {
    console.warn(`Fetch refused for ${link.officialUrl}: ${error.message}`);
  }
  const reachable = Boolean(page?.ok);
  const availability = {
    ...link.availability,
    reachable,
    // 403/451/404/410 or a timeout flips the link to `unverified`; a working
    // page never flips an ended link back to active — only the reviewer does.
    state: link.availability?.state === 'ended' ? 'ended' : reachable ? 'active' : 'unverified',
    observedAt: nowIso(),
  };
  const updated = {
    ...link,
    availability,
    ...(page?.title ? { channel: link.channel } : {}),
  };
  const results = await db.batch(linkStatements(db, updated, link._updatedAt, meta()));
  if (results[0]?.rowsAffected !== 1) {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\nKeine Änderung: \`${link.id}\` wurde zwischenzeitlich anderswo geändert — bitte neu laden und prüfen.`);
  } else {
    await commentOnIssue(
      issueNumber,
      `${BOT_MARKER}\n\`${link.id}\` neu geprüft: ${reachable ? `erreichbar (HTTP ${page.status})` : 'nicht erreichbar — bleibt `unverified`'}. ` +
        'Geo-Blocking und DRM bleiben beim Sender; es wurde nichts umgangen.',
    );
  }
} else {
  if (!tmdbConfig(process.env).configured) {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\nTMDB ist nicht konfiguriert (TMDB_READ_ACCESS_TOKEN / TMDB_API_KEY).`);
    process.exit(1);
  }
  const work = catalog.works.find((entry) => entry.id === command.id);
  if (!work) {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\nWerk \`${command.id}\` ist nicht im Katalog.`);
    process.exit(0);
  }
  const enrichment = await fetchWorkEnrichment(process.env, command.tmdbType, command.tmdbId);
  const updated = {
    ...work,
    title: enrichment.title?.de || enrichment.title?.en ? enrichment.title : work.title,
    ...(enrichment.description && Object.keys(enrichment.description).length ? { description: enrichment.description } : {}),
    ...(enrichment.runtimeMinutes ? { runtimeMinutes: enrichment.runtimeMinutes } : {}),
    ...(enrichment.images ? { images: enrichment.images } : {}),
    ...(enrichment.trailer ? { trailer: enrichment.trailer } : {}),
    ...(enrichment.credits ? { credits: enrichment.credits } : {}),
    tmdb: { type: command.tmdbType, id: command.tmdbId, matchedBy: 'manual', fetchedAt: enrichment.fetchedAt },
  };
  const results = await db.batch(workStatements(db, updated, work._updatedAt, meta()));
  if (results[0]?.rowsAffected !== 1) {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\nKeine Änderung: \`${work.id}\` wurde zwischenzeitlich anderswo geändert — bitte neu laden und prüfen.`);
  } else {
    await commentOnIssue(issueNumber, `${BOT_MARKER}\n\`${work.id}\` mit TMDB ${command.tmdbType} ${command.tmdbId} abgeglichen (Titel, Texte, Bilder, Trailer, Credits aktualisiert).`);
  }
}
console.log(`Issue #${issueNumber}: update done.`);