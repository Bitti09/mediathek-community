#!/usr/bin/env node
/**
 * Refresh bot — re-checks official broadcast links and updates the availability
 * facts that changed. Scheduled (workflow 05, off by default), never user-
 * facing. Writes go straight into the bunny.net Database with the shared CAS
 * writer; nothing is written when nothing changed, and blocks/404/consent
 * walls only flip a link to `unverified` — they never expire or delete it.
 *
 * Usage:
 *   BUNNY_DATABASE_URL=… BUNNY_DATABASE_AUTH_TOKEN=… node scripts/github/refresh.mjs [--broadcaster ard]
 *
 * Environment: BUNNY_DATABASE_URL (+ BUNNY_DATABASE_AUTH_TOKEN), optional
 * GITHUB_TOKEN/GITHUB_REPOSITORY/ISSUE_NUMBER to report the run on an issue,
 * REFRESH_LIMIT to cap the number of links checked in one run (default 40).
 *
 * Circuit breaker: when more than REFRESH_MASS_EXPIRY_LIMIT links (default 5)
 * of one broadcaster would flip to ended in a single run, none of that
 * broadcaster's flips are written and the run is reported instead — a burst
 * like this is a site change or an outage, not 20 titles leaving at once.
 */
import { commentOnIssue, dbFromEnv, fetchOfficialPage, loadCatalog, nowIso, requiredEnv } from './lib.mjs';
import { linkStatements, newCasToken } from '../lib/catalog-db-writer.mjs';

requiredEnv(['BUNNY_DATABASE_URL']);

const args = process.argv.slice(2);
const broadcasterFilter = argValue('--broadcaster');
const limit = Number(process.env.REFRESH_LIMIT ?? 40);
const massLimit = Number(process.env.REFRESH_MASS_EXPIRY_LIMIT ?? 5);

function argValue(flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

const db = dbFromEnv();
const catalog = await loadCatalog(db);

let links = [...catalog.links].filter((link) => link.availability?.state !== 'ended');
if (broadcasterFilter) links = links.filter((link) => link.broadcaster === broadcasterFilter);
links = links.slice(0, limit);

const changed = [];
const expiredByBroadcaster = new Map();

for (const link of links) {
  let page = null;
  try {
    page = await fetchOfficialPage(link.officialUrl);
  } catch (error) {
    console.warn(`${link.id}: fetch refused (${error.message})`);
  }
  const reachable = Boolean(page?.ok);
  const observedAt = nowIso();
  const current = link.availability ?? {};
  const next = {
    ...current,
    reachable,
    observedAt,
    // A reachable page never resurrects an ended link; a dead page is a fact
    // about the page, not about the title, so it stays `unverified`.
    state: reachable ? 'active' : 'unverified',
    ...(reachable && current.endsAt && Date.parse(current.endsAt) < Date.now() ? { state: 'ended' } : {}),
  };
  const meaningful =
    current.reachable !== next.reachable ||
    current.state !== next.state ||
    (next.state === 'ended' && current.state !== 'ended');
  // observedAt alone is bookkeeping: skip the write unless something real changed.
  if (!reachable && next.state === 'ended') {
    expiredByBroadcaster.set(link.broadcaster, (expiredByBroadcaster.get(link.broadcaster) ?? []).concat(link.id));
    continue;
  }
  if (!meaningful) continue;
  const updated = { ...link, availability: { ...current, reachable: next.reachable, state: next.state, observedAt } };
  changed.push({ link, updated });
}

// Circuit breaker: hold back expiries that came in as a mass event.
const suspicious = new Set(
  [...expiredByBroadcaster.entries()].filter(([, ids]) => ids.length > massLimit).map(([broadcaster]) => broadcaster),
);
const writes = changed.filter((entry) => !suspicious.has(entry.link.broadcaster));

for (const { link, updated } of writes) {
  const results = await db.batch(
    linkStatements(db, updated, link._updatedAt, {
      token: newCasToken(),
      ts: nowIso(),
      actor: 'refresh-bot',
      action: 'refresh',
      detail: `reachable=${updated.availability.reachable} state=${updated.availability.state}`,
    }),
  );
  if (results[0]?.rowsAffected !== 1) console.warn(`${link.id}: concurrent change — skipped.`);
}

const report = [
  `Geprüft: ${links.length} Link(s)${broadcasterFilter ? ` (Broadcaster ${broadcasterFilter})` : ''}.`,
  `Geschrieben: ${writes.length}.`,
  suspicious.size
    ? `Massen-Ablauf bei ${[...suspicious].join(', ')} — nichts geschrieben (Circuit Breaker, Grenze ${massLimit}).`
    : '',
  `Zu prüfen (endet): ${[...expiredByBroadcaster.values()].flat().length} Link(s).`,
]
  .filter(Boolean)
  .join('\n');

console.log(report);
if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY && process.env.ISSUE_NUMBER) {
  await commentOnIssue(Number(process.env.ISSUE_NUMBER), `<!-- mediathek-refresh-bot -->\n${report}`);
}