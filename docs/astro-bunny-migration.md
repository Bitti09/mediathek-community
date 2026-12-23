# Migration runbook: Cloudflare → bunny.net (`astro-adapter-bunny`)

Status: **code ported, not yet deployed.** The site runs on
[`astro-adapter-bunny`](https://github.com/voorhoede/astro-adapter-bunny) 0.5.0
(pinned exact) — the community adapter for bunny.net Edge Scripting chosen over
bunny.net's own lab adapter. The Cloudflare adapter, `cf` CLI, `cloudflare.config.ts`
and `src/worker.ts` are gone. Read this before the first deploy and before any
adapter bump.

## Adapter facts (from the adapter package and repo)

- Package: `astro-adapter-bunny`, **0.5.0**. Peer `astro ^7.4.0` — matches our Astro 7.5.2.
  Still young: pin exact, read its changelog before any bump.
- `astro build` writes the server bundle + assets under `dist/` and the deploy
  manifest `.bunny/build.json` (gitignored). The adapter **only builds**; deployment
  is done by its GitHub Actions (`voorhoede/astro-adapter-bunny/actions/*`).
- One build = one **release**: own storage zone, own Edge Script, own `b-cdn.net` URL
  (kept out of search engines). Each branch has a pull zone that moves to the branch's
  newest release; production is the default branch's pull zone. Rollback = move the
  pull zone back to an earlier release.
- Runtime: `@bunny.net/edgescript-sdk`, `Astro.clientAddress` from `x-real-ip`, visitor
  request rebuilt from `host`/`x-forwarded-proto`. No `Astro.locals.runtime`.
  Rendered pages get `Cache-Control: private, no-store` unless the page sets its own.
- `imageService`: default `compile` — build-time service for prerendered pages,
  originals through `/_image` on demand. The site only uses `<img>` with TMDB URLs,
  so no image service runs on the edge. `sharp` never needs to run there.
- `astro preview` runs the built script under **Deno 2** (`--allow-env --allow-net
  --allow-read --allow-sys`). `astro dev` is a plain Node dev server.
- `bunny.config.ts` (project root, `defineConfig` from `astro-adapter-bunny/config`)
  is read by the deploy actions only: storage `DE`, pull zone `EU`, TLS ≥ 1.2,
  `anonymizeIps: true` (no visitor IPs in logs).
- Pull-zone settings the deploy enforces anyway: Smart Cache off, cookies enabled.
- Env: Edge Script secrets/variables are read at runtime via `process.env` /
  `Deno.env`; `src/lib/runtime-env.ts` covers both plus build-time `import.meta.env`
  fallback. Pass values to the deploy action as `secrets`/`variables`
  (one `NAME=value` per line).

## What the port changed (already done)

1. **Adapter/config:** `astro.config.mjs` → `bunny()`; `package.json` →
   `astro-adapter-bunny@0.5.0` + `@bunny.net/database-client@0.0.3`, `deploy` script is
   `astro build`; `workerd` dropped from `pnpm-workspace.yaml`; `.bunny/` gitignored;
   `bunny.config.ts` added. Removed `cloudflare.config.ts`, `src/worker.ts`,
   `src/lib/stats-sync.ts` (the D1→backup mirror had no counterpart; bunny.net replicates
   and backs up the database itself, and Edge Scripting has no cron).
2. **Stats (Bunny Database):** `src/lib/stats.ts` now uses `connect()` from
   `@bunny.net/database-client` (D1-shaped `prepare().bind().all()/.first()`, `batch()`
   one transaction). SQL in `migrations/0001_stats.sql` is unchanged SQLite minus the
   `sync_meta` mirror table. `getStatsDb()` returns `null` without `BUNNY_DATABASE_URL`
   → `/api/hit` answers 204 and the year-in-review page shows its empty state.
   `/api/hit` awaits the write before the 204 (no `waitUntil` hook reaches route code).
3. **Runtime config:** `src/lib/runtime-env.ts` replaces `cloudflare:workers` env reads
   in `ImprintPage`/`PrivacyPage` (operator name/address/contact email) and the stats
   module.
4. **Copy/legal:** About (DE+EN, tech + region paragraphs), Privacy (DE+EN, hosting,
   region detection, aggregate counts, shared-with list), README, workflow drafts all
   name bunny.net now. Legal texts are still templates and need review (unchanged
   caveat).

## First deploy checklist

1. bunny.net account with a scoped API key (CDN Pull Zones / Storage Zones / Edge
   Scripts, read+write) → repository secret `BUNNYNET_API_KEY`.
2. Optional stats: create a bunny.net Database, run `migrations/0001_stats.sql`, put
   `BUNNY_DATABASE_URL` + `BUNNY_DATABASE_AUTH_TOKEN` in secrets. Without them the site
   runs fine.
3. Promote `.github/drafts/workflows/04-publish.yml` (see the drafts README), set
   `BUNNYNET_DEPLOY_ENABLED=true`. The deploy action makes a release, checks its URL,
   then moves the branch pull zone.
4. After the first production deploy, add the `mediathek.community` hostname to the
   production pull zone **manually in the dashboard**, then run the workflow again so
   the release's `b-cdn.net` hostname gets `X-Robots-Tag: noindex`.
5. Verify on the release/branch URL: country-aware rows (compare `CDN-RequestCountryCode`
   behaviour from two regions), 404 page, empty states, `/api/hit` 204, asset caching,
   `GEO_FALLBACK_COUNTRY` **unset** (it must never be set in production).
6. Rendered HTML is `private, no-store` — fine for launch, but plan a country + locale +
   path cache strategy before real traffic (see README).

## Rollback

- `voorhoede/astro-adapter-bunny/actions/rollback` moves the branch pull zone back to
  an earlier release by name (also from a checkout via `actions/try/run.ts --github`,
  works when GitHub Actions is down).
- Code rollback: `git revert` the port commits and redeploy; nothing in `catalog/`
  or `i18n/` changed shape.
- Stats: keep the Bunny Database or drop its secrets — both are safe states.

## DB-first catalog (decided: GitHub becomes intake only)

The catalog lives in **bunny.net Database as the source of truth** — normalized tables with
references, no big JSON/YAML column; GitHub keeps only the collection/review queue
(suggestion form → issues). State:

- `migrations/0002_catalog.sql`: one table per entity with foreign keys — `works`,
  `episodes` (→ works), `links` (→ works/episodes), `collections` + `collection_items`,
  `pages` + `page_rows`, `live_entries`, plus child tables for repeated groups
  (`work_themes`, `work_tags`, `work_origin_countries`, `work_broadcaster_series`, `credits`,
  `link_regions`, `link_audio`, `link_subtitles`, `live_topics`, `live_regions`) and
  `catalog_meta` + `catalog_audit` (the change trail that replaces Git history — every write
  notes actor/action/path). TMDB refs, images and trailers are proper columns per row.
- `scripts/db-migrate.mjs` (`pnpm db:migrate`): applies `migrations/*.sql`, idempotent
  (`CREATE … IF NOT EXISTS` + `db.exec`, so re-runs are safe). The `bunny db migrations apply`
  CLI is the alternative when you want its `__bunny_migrations` tracking table and drift
  detection; the same files work unchanged.
  Content enters through the admin editor or the intake bot — there is **no YAML import**
  (the project started with no real data).
- Serving: `src/lib/catalog-db.ts` reads all tables in one batched transaction and rebuilds
  the domain entities (`readCatalogParts` → `assembleCatalog`); `src/middleware.ts` refreshes
  per isolate at most every 60s (`refreshCatalogFromDb`). Failures keep serving the last
  good catalog; an empty database is served as empty (the database is the truth).
  All downstream view logic is untouched.
- Done: `catalog/` and the YAML glob are gone; the admin Studio is a DB store
  (`admin/lib/store.mjs`, CAS-guarded writes via `scripts/lib/catalog-db-writer.mjs`).
- Suggestion form: pure DB intake (`suggestions` table, `migrations/0008_suggestions.sql`),
  reviewed manually in the admin Studio (`/suggestions`) — no GitHub issues, no automatic
  TMDB check. The GitHub intake/update/refresh/cleanup bots and their workflow drafts were
  removed.

Next steps, in order: apply `migrations/0008_suggestions.sql` via `pnpm db:migrate`,
then seed the first real broadcaster links through the admin suggestion review.

## Open items

- TMDB key in `.env` (build-time sync) and real `PUBLIC_OPERATOR_*` values are still
  user-side.
- Confirm the first real broadcaster set (ARD/ZDF/ARTE vs. others incl. Rai).
- HTML caching strategy before public traffic (deploys make a release every time;
  HTML renders per request).