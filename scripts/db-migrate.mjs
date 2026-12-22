#!/usr/bin/env node
/**
 * Apply the SQL migrations in migrations/ to the bunny.net Database.
 *
 * Idempotent: every migration is written to run repeatedly (IF NOT EXISTS),
 * so re-running is safe. The schema is the source of truth for the catalog —
 * content enters through the admin editor or the intake bot, never a YAML
 * import (the bundled YAML is local-dev fallback data only).
 *
 * Usage:
 *   BUNNY_DATABASE_URL=… BUNNY_DATABASE_AUTH_TOKEN=… node scripts/db-migrate.mjs
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { connect } from '@bunny.net/database-client';

const url = process.env.BUNNY_DATABASE_URL;
const authToken = process.env.BUNNY_DATABASE_AUTH_TOKEN || undefined;
if (!url) {
  console.error('BUNNY_DATABASE_URL is not set.');
  process.exit(1);
}

const dir = 'migrations';
const files = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort();
if (files.length === 0) {
  console.error(`No migrations found in ${dir}/.`);
  process.exit(1);
}

const db = connect({ url, authToken });
for (const file of files) {
  const sql = await readFile(join(dir, file), 'utf8');
  await db.exec(sql);
  console.log(`Applied ${file}.`);
}
console.log('Database schema is up to date.');
