#!/usr/bin/env node
/**
 * Cleanup bot — removes confirmed-ended links from the catalog database.
 * Scheduled (workflow 05, off by default). A link is only ever deleted when
 * ALL of these hold:
 *   - availability.state === 'ended' (only a reviewer or refresh sets this),
 *   - availability.reachable === true (the page was last seen working),
 *   - availability.endsAt is declared, and now >= endsAt + GRACE_DAYS days.
 * 403/451/404/410 pages and consent walls are `unverified` and never expire or
 * delete anything. The child rows and the link row go in one CAS-guarded batch
 * (scripts/lib/catalog-db-writer.mjs), and the audit row only follows a delete
 * that actually happened.
 *
 * Circuit breaker: when more than CLEANUP_MASS_LIMIT links (default 5) of one
 * broadcaster qualify in a single run, none of them are deleted and the run
 * reports the list instead.
 *
 * Usage:
 *   BUNNY_DATABASE_URL=… BUNNY_DATABASE_AUTH_TOKEN=… node scripts/github/cleanup.mjs [--broadcaster ard] [--dry-run]
 */
import { commentOnIssue, dbFromEnv, loadCatalog, nowIso, requiredEnv } from './lib.mjs';
import { linkDeleteStatements, newCasToken } from '../lib/catalog-db-writer.mjs';

requiredEnv(['BUNNY_DATABASE_URL']);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const broadcasterIndex = args.indexOf('--broadcaster');
const broadcasterFilter = broadcasterIndex >= 0 ? args[broadcasterIndex + 1] : null;
const graceDays = Number(process.env.CLEANUP_GRACE_DAYS ?? 7);
const massLimit = Number(process.env.CLEANUP_MASS_LIMIT ?? 5);

const db = dbFromEnv();
const catalog = await loadCatalog(db);
const now = Date.now();
const graceMs = graceDays * 24 * 60 * 60 * 1000;

const due = catalog.links.filter((link) => {
  if (broadcasterFilter && link.broadcaster !== broadcasterFilter) return false;
  const availability = link.availability ?? {};
  if (availability.state !== 'ended') return false;
  if (availability.reachable !== true) return false;
  const endsAt = availability.endsAt ? Date.parse(availability.endsAt) : NaN;
  return Number.isFinite(endsAt) && now >= endsAt + graceMs;
});

const byBroadcaster = new Map();
for (const link of due) {
  byBroadcaster.set(link.broadcaster, (byBroadcaster.get(link.broadcaster) ?? []).concat(link.id));
}
const suspicious = new Set(
  [...byBroadcaster.entries()].filter(([, ids]) => ids.length > massLimit).map(([broadcaster]) => broadcaster),
);
const deletable = due.filter((link) => !suspicious.has(link.broadcaster));

const deleted = [];
if (!dryRun) {
  for (const link of deletable) {
    const results = await db.batch(
      linkDeleteStatements(db, link.id, link._updatedAt, {
        token: newCasToken(),
        ts: nowIso(),
        actor: 'cleanup-bot',
        action: 'delete',
        detail: `ended at ${link.availability?.endsAt} (+${graceDays}d grace)`,
      }),
    );
    if (results[0]?.rowsAffected !== 1) {
      console.warn(`${link.id}: concurrent change — not deleted.`);
    } else {
      deleted.push(link.id);
    }
  }
}

const report = [
  `Reif für Entfernung: ${due.length} Link(s)${broadcasterFilter ? ` (Broadcaster ${broadcasterFilter})` : ''}.`,
  dryRun ? 'Dry run — nichts gelöscht.' : `Gelöscht: ${deleted.length} (${deleted.join(', ') || '—'}).`,
  suspicious.size
    ? `Massen-Ablauf bei ${[...suspicious].join(', ')} — nichts gelöscht (Circuit Breaker, Grenze ${massLimit}).`
    : '',
]
  .filter(Boolean)
  .join('\n');

console.log(report);
if (process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY && process.env.ISSUE_NUMBER) {
  await commentOnIssue(Number(process.env.ISSUE_NUMBER), `<!-- mediathek-cleanup-bot -->\n${report}`);
}