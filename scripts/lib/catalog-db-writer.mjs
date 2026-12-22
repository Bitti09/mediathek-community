/**
 * Write statements for the normalized catalog schema. Shared by the admin
 * Studio DB store (admin/lib/store-db.mjs) and the GitHub intake bot
 * (scripts/github/intake.mjs).
 *
 * Every entity write is ONE batch (transaction):
 *
 *   1. parent row write, guarded by the `updated_at` CAS token,
 *   2. child row rewrite (delete + insert), guarded by the SAME token so a
 *      failed CAS writes nothing,
 *   3. one catalog_audit row, guarded the same way.
 *
 * CAS tokens: `updated_at` holds the ISO timestamp of the last write. Create
 * passes `expectedUpdatedAt: null` — the INSERT uses `ON CONFLICT DO NOTHING`
 * and succeeds only for a new row. Update passes the token the client last
 * read; the UPDATE's WHERE clause matches it or affects 0 rows. After the
 * batch, `assertWritten(result)` turns a 0-row parent write into a conflict
 * the caller reports. Child statements are guarded with
 * `EXISTS (... updated_at = <new token>)`, which only holds when the parent
 * write landed, so a lost race leaves no half-written children or audit row.
 *
 * Foreign keys are enforced by bunny Database by default, and every batch runs
 * as one transaction (all statements commit or none do).
 *
 * Pure module: needs only a `Database` (prepare/bind), no fs/network.
 */
import {
  collectionRowSets,
  episodeRow,
  linkRowSets,
  liveRowSets,
  pageRowRows,
  workRowSets,
} from './catalog-db-rows.mjs';

/** Fresh CAS token: the ISO timestamp stored in `updated_at` of the written row. */
export function newCasToken(now = new Date()) {
  return now.toISOString();
}

/** Throw a conflict when the guarded parent write affected no rows. */
export function assertWritten(result, message) {
  if (!result || result.rowsAffected !== 1) {
    const error = new Error(message ?? 'Datensatz wurde zwischenzeitlich geändert — bitte neu laden.');
    error.status = 409;
    throw error;
  }
}

function insertStatement(db, table, row) {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
  return db.prepare(sql).bind(...columns.map((c) => row[c]));
}

function deleteChildren(db, table, column, parentTable, parentId, parentKeyColumn, token) {
  // Only clear the child rows when the guarded parent write actually landed
  // (same token), so a lost race deletes nothing.
  return db
    .prepare(`DELETE FROM ${table} WHERE ${column} = ? AND EXISTS (SELECT 1 FROM ${parentTable} WHERE ${parentKeyColumn} = ? AND updated_at = ?)`)
    .bind(parentId, parentId, token);
}

function guardedInsert(db, table, row, parentTable, parentId, parentKeyColumn, token) {
  const columns = Object.keys(row);
  const sql =
    `INSERT INTO ${table} (${columns.join(', ')}) ` +
    `SELECT ${columns.map(() => '?').join(', ')} ` +
    `WHERE EXISTS (SELECT 1 FROM ${parentTable} WHERE ${parentKeyColumn} = ? AND updated_at = ?)`;
  return db.prepare(sql).bind(...columns.map((c) => row[c]), parentId, token);
}

function auditStatement(db, ts, actor, action, path, detail, guardSpec) {
  if (!guardSpec) {
    return db
      .prepare('INSERT INTO catalog_audit (ts, actor, action, path, detail) VALUES (?, ?, ?, ?, ?)')
      .bind(ts, actor, action, path, detail ?? '');
  }
  const { table, id, token, keyColumn } = guardSpec;
  return db
    .prepare(
      `INSERT INTO catalog_audit (ts, actor, action, path, detail) ` +
        `SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ${table} WHERE ${keyColumn} = ? AND updated_at = ?)`,
    )
    .bind(ts, actor, action, path, detail ?? '', id, token);
}

function parentWrite(db, table, row, expectedUpdatedAt, token, id, keyColumn) {
  if (expectedUpdatedAt === null || expectedUpdatedAt === undefined) {
    const columns = Object.keys(row);
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT DO NOTHING`;
    return db.prepare(sql).bind(...columns.map((c) => row[c]));
  }
  const columns = Object.keys(row).filter((c) => c !== keyColumn && c !== 'updated_at');
  const setSql = [...columns.map((c) => `${c} = ?`), 'updated_at = ?'].join(', ');
  return db
    .prepare(`UPDATE ${table} SET ${setSql} WHERE ${keyColumn} = ? AND updated_at = ?`)
    .bind(...columns.map((c) => row[c]), token, id, expectedUpdatedAt);
}

function childStatements(db, children, parentTable, parentId, parentKeyColumn, token) {
  const out = [];
  for (const { table, column, rows } of children) {
    out.push(deleteChildren(db, table, column, parentTable, parentId, parentKeyColumn, token));
    for (const row of rows) out.push(guardedInsert(db, table, row, parentTable, parentId, parentKeyColumn, token));
  }
  return out;
}

function writeEntity({ db, table, row, children, expectedUpdatedAt, token, ts, actor, action, path, detail, keyColumn = 'id' }) {
  const id = row[keyColumn];
  const parentRow = { ...row, updated_at: token };
  const guardSpec = { table, id, token, keyColumn };
  return [
    parentWrite(db, table, parentRow, expectedUpdatedAt, token, id, keyColumn),
    ...childStatements(db, children, table, id, keyColumn, token),
    auditStatement(db, ts, actor, action, path, detail, guardSpec),
  ];
}

function deleteEntityStatements(db, table, id, expectedUpdatedAt, ts, actor, action, path, detail) {
  const out = [];
  if (expectedUpdatedAt === null || expectedUpdatedAt === undefined) {
    out.push(db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id));
    out.push(auditStatement(db, ts, actor, action, path, detail, null));
  } else {
    out.push(db.prepare(`DELETE FROM ${table} WHERE id = ? AND updated_at = ?`).bind(id, expectedUpdatedAt));
    // The audit row follows only when the CAS delete landed: after a matching
    // delete no row with this id remains, while a lost race leaves the row
    // (any token) in place and must not log a delete that did not happen.
    out.push(
      db
        .prepare(
          `INSERT INTO catalog_audit (ts, actor, action, path, detail) ` +
            `SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ?)`,
        )
        .bind(ts, actor, action, path, detail ?? '', id),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entity writers. Each returns the statement array for one db.batch() call.
// `meta` = { token, ts, actor, action?, detail? }.
// ---------------------------------------------------------------------------

/** Upsert one work plus themes/tags/countries/broadcaster-series/credits. */
export function workStatements(db, work, expectedUpdatedAt, meta) {
  const sets = workRowSets(work);
  return writeEntity({
    db,
    table: 'works',
    row: sets.work,
    children: [
      { table: 'work_themes', column: 'work_id', rows: sets.work_themes },
      { table: 'work_tags', column: 'work_id', rows: sets.work_tags },
      { table: 'work_origin_countries', column: 'work_id', rows: sets.work_origin_countries },
      { table: 'work_broadcaster_series', column: 'work_id', rows: sets.work_broadcaster_series },
      { table: 'credits', column: 'work_id', rows: sets.credits },
    ],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `works/${work.id}`,
    detail: meta.detail ?? '',
  });
}

/** Delete one work. Child rows and its episodes/links follow via ON DELETE CASCADE. */
export function workDeleteStatements(db, id, expectedUpdatedAt, meta) {
  return deleteEntityStatements(db, 'works', id, expectedUpdatedAt, meta.ts, meta.actor, meta.action ?? 'delete', `works/${id}`, meta.detail ?? '');
}

/** Upsert one episode (series_id FK must reference an existing work). */
export function episodeStatements(db, episode, expectedUpdatedAt, meta) {
  return writeEntity({
    db,
    table: 'episodes',
    row: episodeRow(episode),
    children: [],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `episodes/${episode.id}`,
    detail: meta.detail ?? '',
  });
}

export function episodeDeleteStatements(db, id, expectedUpdatedAt, meta) {
  return deleteEntityStatements(db, 'episodes', id, expectedUpdatedAt, meta.ts, meta.actor, meta.action ?? 'delete', `episodes/${id}`, meta.detail ?? '');
}

/** Upsert one link plus regions/audio/subtitles. */
export function linkStatements(db, link, expectedUpdatedAt, meta) {
  const sets = linkRowSets(link);
  return writeEntity({
    db,
    table: 'links',
    row: sets.link,
    children: [
      { table: 'link_regions', column: 'link_id', rows: sets.link_regions },
      { table: 'link_audio', column: 'link_id', rows: sets.link_audio },
      { table: 'link_subtitles', column: 'link_id', rows: sets.link_subtitles },
    ],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `links/${link.id}`,
    detail: meta.detail ?? '',
  });
}

export function linkDeleteStatements(db, id, expectedUpdatedAt, meta) {
  return deleteEntityStatements(db, 'links', id, expectedUpdatedAt, meta.ts, meta.actor, meta.action ?? 'delete', `links/${id}`, meta.detail ?? '');
}

/** Upsert one collection plus ordered items. */
export function collectionStatements(db, collection, expectedUpdatedAt, meta) {
  const sets = collectionRowSets(collection);
  return writeEntity({
    db,
    table: 'collections',
    row: sets.collection,
    children: [{ table: 'collection_items', column: 'collection_id', rows: sets.collection_items }],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `collections/${collection.id}`,
    detail: meta.detail ?? '',
  });
}

export function collectionDeleteStatements(db, id, expectedUpdatedAt, meta) {
  return deleteEntityStatements(db, 'collections', id, expectedUpdatedAt, meta.ts, meta.actor, meta.action ?? 'delete', `collections/${id}`, meta.detail ?? '');
}

/** Upsert one page's ordered row configuration. */
export function pageStatements(db, pageKey, rows, expectedUpdatedAt, meta) {
  return writeEntity({
    db,
    table: 'pages',
    row: { key: pageKey },
    children: [{ table: 'page_rows', column: 'page_key', rows: pageRowRows(pageKey, rows) }],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `pages/${pageKey}`,
    detail: meta.detail ?? '',
    keyColumn: 'key',
  });
}

/** Upsert one live entry plus topics/regions. */
export function liveStatements(db, live, expectedUpdatedAt, meta) {
  const sets = liveRowSets(live);
  return writeEntity({
    db,
    table: 'live_entries',
    row: sets.live_entry,
    children: [
      { table: 'live_topics', column: 'live_id', rows: sets.live_topics },
      { table: 'live_regions', column: 'live_id', rows: sets.live_regions },
    ],
    expectedUpdatedAt,
    token: meta.token,
    ts: meta.ts,
    actor: meta.actor,
    action: meta.action ?? (expectedUpdatedAt == null ? 'create' : 'update'),
    path: `live/${live.id}`,
    detail: meta.detail ?? '',
  });
}

/** Delete one live entry (children cascade) plus its audit row. */
export function liveDeleteStatements(db, id, expectedUpdatedAt, meta) {
  return deleteEntityStatements(
    db,
    'live_entries',
    id,
    expectedUpdatedAt,
    meta.ts,
    meta.actor,
    meta.action ?? 'delete',
    `live/${id}`,
    meta.detail ?? '',
  );
}

/** Standalone audit row (no entity write), e.g. for bot runs that changed nothing. */
export function auditOnlyStatements(db, meta) {
  return [auditStatement(db, meta.ts, meta.actor, meta.action, meta.path, meta.detail ?? '', null)];
}
