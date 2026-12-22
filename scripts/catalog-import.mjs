#!/usr/bin/env node
/**
 * Import the catalog YAML files into the bunny.net Database (source of truth).
 *
 * Idempotent: every file becomes one `catalog_entries` row keyed by its
 * file-style path, upserted in one transaction. The row's `data` column is
 * exactly the YAML mapping as JSON, so the runtime loader is a JSON parse.
 * Every run appends one `catalog_audit` row (the Git-history replacement).
 *
 * Usage:
 *   BUNNY_DATABASE_URL=… BUNNY_DATABASE_AUTH_TOKEN=… node scripts/catalog-import.mjs [--dry-run]
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { connect } from '@bunny.net/database-client';
import { parse as parseYaml } from 'yaml';

const { values: args } = parseArgs({ options: { 'dry-run': { type: 'boolean' } } });
const dryRun = Boolean(args['dry-run']);

const url = process.env.BUNNY_DATABASE_URL;
const authToken = process.env.BUNNY_DATABASE_AUTH_TOKEN || undefined;
if (!url) {
  console.error('BUNNY_DATABASE_URL is not set.');
  process.exit(1);
}

function slugFromId(id) {
  const index = id.indexOf(':');
  return index === -1 ? id : id.slice(index + 1);
}

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (/\.ya?ml$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** File-style path for one entry — must match the dispatch regexes in src/lib/catalog.ts. */
function entryPath(rel, data) {
  if (rel.startsWith('movies/')) return `movies/${slugFromId(data.id)}.yaml`;
  if (rel.startsWith('series/') && rel.endsWith('/series.yaml')) return `series/${slugFromId(data.id)}/series.yaml`;
  if (rel.startsWith('series/') && rel.includes('/episodes/')) {
    return `series/${slugFromId(data.seriesId)}/episodes/${slugFromId(data.id)}.yaml`;
  }
  if (rel.startsWith('links/')) return `links/${data.broadcaster}/${data.sourceId}.yaml`;
  if (rel.startsWith('collections/')) return `collections/${slugFromId(data.id)}.yaml`;
  if (rel.startsWith('pages/')) return rel;
  if (rel.startsWith('live/')) return `live/${data.broadcaster}/${slugFromId(data.id)}.yaml`;
  throw new Error(`Cannot derive an entry path for ${rel}`);
}

function entryKind(rel) {
  if (rel.startsWith('movies/')) return 'movie';
  if (rel.startsWith('series/') && rel.endsWith('/series.yaml')) return 'series';
  if (rel.startsWith('series/')) return 'episode';
  if (rel.startsWith('links/')) return 'link';
  if (rel.startsWith('collections/')) return 'collection';
  if (rel.startsWith('pages/')) return 'page';
  if (rel.startsWith('live/')) return 'live';
  return 'other';
}

const files = (await walk('catalog')).sort();
const rows = [];
for (const file of files) {
  const rel = file.replace(/^catalog\//, '');
  const data = parseYaml(await readFile(file, 'utf8'));
  if (!data || typeof data !== 'object') throw new Error(`${rel}: must contain a YAML mapping.`);
  const path = entryPath(rel, data);
  rows.push({
    path,
    kind: entryKind(rel),
    broadcaster: typeof data.broadcaster === 'string' ? data.broadcaster : '',
    id: typeof data.id === 'string' ? data.id : '',
    targetId: typeof data.target?.id === 'string' ? data.target.id : '',
    data: JSON.stringify(data),
    file: rel,
  });
}

console.log(`${rows.length} entries from ${files.length} files.`);
if (dryRun) {
  for (const row of rows) console.log(`  ${row.file} -> ${row.path} (${row.kind})`);
  process.exit(0);
}

const db = connect({ url, authToken });
await db.exec(await readFile('migrations/0002_catalog.sql', 'utf8'));

const now = new Date().toISOString();
const statements = rows.map((row) =>
  db
    .prepare(
      `INSERT INTO catalog_entries (path, kind, broadcaster, id, target_id, data, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (path) DO UPDATE SET
         kind = excluded.kind,
         broadcaster = excluded.broadcaster,
         id = excluded.id,
         target_id = excluded.target_id,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .bind(row.path, row.kind, row.broadcaster, row.id, row.targetId, row.data, now),
);
statements.push(
  db
    .prepare(`INSERT INTO catalog_audit (ts, actor, action, path, detail) VALUES (?, ?, ?, ?, ?)`)
    .bind(now, `import:${process.env.USER || 'cli'}`, 'import', 'catalog/', `${rows.length} entries from YAML`),
);
await db.batch(statements);
console.log(`Imported ${rows.length} entries (${now}).`);