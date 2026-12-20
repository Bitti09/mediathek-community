import type { D1DatabaseLike, D1PreparedStatementLike } from './stats';
import { utcDayString } from './stats';

const BATCH_SIZE = 80;

function subtractOneDay(dayIso: string): string {
  const parsed = Date.parse(`${dayIso}T00:00:00Z`);
  if (Number.isNaN(parsed)) return dayIso;
  return new Date(parsed - 86_400_000).toISOString().slice(0, 10);
}

async function runInBatches(db: D1DatabaseLike, statements: D1PreparedStatementLike[]): Promise<void> {
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    await db.batch(statements.slice(i, i + BATCH_SIZE));
  }
}

/**
 * Incrementally mirrors daily aggregate stats from the primary EU D1 database
 * (`STATS_DB`) to the warm standby EU D1 database (`STATS_DB_BACKUP`).
 *
 * Strictly upsert-only (never deletes historical backup rows), idempotent via
 * `count = excluded.count`, and bounded to recent days once initial catch-up
 * completes so hourly runs consume minimal D1 write quota.
 */
export async function syncStatsToBackup(
  prodDb: D1DatabaseLike | undefined,
  backupDb: D1DatabaseLike | undefined,
): Promise<{ syncedRows: number; sinceDay: string }> {
  const now = new Date();
  const today = utcDayString(now);
  const yesterday = subtractOneDay(today);

  if (!prodDb || !backupDb) {
    return { syncedRows: 0, sinceDay: yesterday };
  }

  const meta = await backupDb
    .prepare(`SELECT last_synced_day FROM sync_meta WHERE id = 1`)
    .first<{ last_synced_day: string | null }>()
    .catch(() => null);

  // Full catch-up if backup has never synced; otherwise cover at least yesterday + any missed days.
  let sinceDay = '0000-01-01';
  if (meta?.last_synced_day) {
    const fromLast = subtractOneDay(meta.last_synced_day);
    sinceDay = fromLast < yesterday ? fromLast : yesterday;
  }

  const [statsRows, refRows, countryRows, deviceRows] = await Promise.all([
    prodDb
      .prepare(
        `SELECT day, event, target_type, target_id, channel, lang, count
         FROM daily_stats
         WHERE day >= ?`,
      )
      .bind(sinceDay)
      .all<{
        day: string;
        event: string;
        target_type: string;
        target_id: string;
        channel: string;
        lang: string;
        count: number;
      }>(),
    prodDb
      .prepare(`SELECT day, host, count FROM daily_referrers WHERE day >= ?`)
      .bind(sinceDay)
      .all<{ day: string; host: string; count: number }>(),
    prodDb
      .prepare(`SELECT day, country, count FROM daily_countries WHERE day >= ?`)
      .bind(sinceDay)
      .all<{ day: string; country: string; count: number }>(),
    prodDb
      .prepare(`SELECT day, device, count FROM daily_devices WHERE day >= ?`)
      .bind(sinceDay)
      .all<{ day: string; device: string; count: number }>(),
  ]);

  const statements: D1PreparedStatementLike[] = [];

  for (const row of statsRows.results ?? []) {
    statements.push(
      backupDb
        .prepare(
          `INSERT INTO daily_stats (day, event, target_type, target_id, channel, lang, count)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (day, event, target_type, target_id, channel, lang)
           DO UPDATE SET count = excluded.count`,
        )
        .bind(row.day, row.event, row.target_type, row.target_id, row.channel, row.lang, row.count),
    );
  }

  for (const row of refRows.results ?? []) {
    statements.push(
      backupDb
        .prepare(
          `INSERT INTO daily_referrers (day, host, count)
           VALUES (?, ?, ?)
           ON CONFLICT (day, host)
           DO UPDATE SET count = excluded.count`,
        )
        .bind(row.day, row.host, row.count),
    );
  }

  for (const row of countryRows.results ?? []) {
    statements.push(
      backupDb
        .prepare(
          `INSERT INTO daily_countries (day, country, count)
           VALUES (?, ?, ?)
           ON CONFLICT (day, country)
           DO UPDATE SET count = excluded.count`,
        )
        .bind(row.day, row.country, row.count),
    );
  }

  for (const row of deviceRows.results ?? []) {
    statements.push(
      backupDb
        .prepare(
          `INSERT INTO daily_devices (day, device, count)
           VALUES (?, ?, ?)
           ON CONFLICT (day, device)
           DO UPDATE SET count = excluded.count`,
        )
        .bind(row.day, row.device, row.count),
    );
  }

  if (statements.length > 0) {
    await runInBatches(backupDb, statements);
  }

  await backupDb
    .prepare(
      `INSERT INTO sync_meta (id, last_synced_day, last_synced_at, synced_rows)
       VALUES (1, ?, ?, ?)
       ON CONFLICT (id)
       DO UPDATE SET last_synced_day = excluded.last_synced_day,
                     last_synced_at = excluded.last_synced_at,
                     synced_rows = excluded.synced_rows`,
    )
    .bind(today, now.toISOString(), statements.length)
    .run();

  return { syncedRows: statements.length, sinceDay };
}
