#!/usr/bin/env node
/**
 * Apply the SQL migrations in migrations/ to the bunny.net Database.
 *
 * Idempotent: every migration is written to run repeatedly (IF NOT EXISTS),
 * so re-running is safe. The bunny.net Database is the sole source of truth for
 * the catalog — content enters through the admin editor.
 *
 * Usage:
 *   BUNNY_DATABASE_URL=… BUNNY_DATABASE_AUTH_TOKEN=… node scripts/db-migrate.mjs
 */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connect } from '@bunny.net/database-client';

if (existsSync('.env') && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile('.env');
}

const url = process.env.BUNNY_DATABASE_URL;
const authToken = process.env.BUNNY_DATABASE_WRITE_AUTH_TOKEN || process.env.BUNNY_DATABASE_AUTH_TOKEN || undefined;
if (!url) {
  console.error('BUNNY_DATABASE_URL is not set (checked environment and .env).');
  process.exit(1);
}

const dir = 'migrations';
const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
if (files.length === 0) {
  console.error(`No migrations found in ${dir}/.`);
  process.exit(1);
}

const db = connect({ url, authToken });
await db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  );
`);
const appliedRows = await db.prepare('SELECT name FROM schema_migrations').all();
const applied = new Set((appliedRows ?? []).map((row) => row.name));

for (const file of files) {
  if (applied.has(file)) {
    console.log(`Skipped ${file} (already applied).`);
    continue;
  }
  const sql = await readFile(join(dir, file), 'utf8');
  try {
    await db.exec(sql);
    console.log(`Applied ${file}.`);
  } catch (error) {
    const msg = String(error?.message ?? error);
    if (/duplicate column name/i.test(msg)) {
      console.log(`Skipped ${file} (columns already exist).`);
    } else {
      throw error;
    }
  }
  await db.prepare('INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)').bind(file, new Date().toISOString()).run();
}
console.log('Database schema is up to date.');
