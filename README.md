# Mediathek.community

An independent, non-commercial, bilingual (German/English) guide to films, series, documentaries, concerts and culture programmes in Europe's public-service Mediathek. The site looks and feels like a cinematic streaming catalog, but **hosts no video**: every “Watch” button leads to the broadcaster's official page. No ads, no accounts, no trackers, no comments, no uploads.

Built with **Astro 7**, **daisyUI 5 / Tailwind CSS 4** and **[astro-adapter-bunny](https://github.com/voorhoede/astro-adapter-bunny)** (bunny.net Edge Scripting). The catalog lives in a bunny.net Database (normalized tables); GitHub only collects and reviews suggestions.

## Quick start

Requirements: Node.js ≥ 22.23.4 and pnpm.

```bash
pnpm install
cp .env.example .env
# Add BUNNY_DATABASE_URL (+ BUNNY_DATABASE_AUTH_TOKEN) to .env,
# then apply the schema: pnpm db:migrate
# Add TMDB_READ_ACCESS_TOKEN (or TMDB_API_KEY) to .env
pnpm dev
```

Open <http://127.0.0.1:4321>. In local development no CDN edge is in front, so `GEO_FALLBACK_COUNTRY=DE` is used and the header shows a small **Demo** region marker. This lets you test region filtering locally without pretending to be at the CDN edge.

The catalog starts **empty**: content enters through the admin editor (`admin/`), the GitHub suggestion form or `pnpm tmdb:sync` hydration of existing rows. Without a TMDB key, entries show the local demo artwork and short editorial descriptions. To load real posters, backdrops, descriptions and trailer references from TMDB:

```bash
pnpm tmdb:sync   # reads TMDB_READ_ACCESS_TOKEN / TMDB_API_KEY from .env
pnpm validate
pnpm dev
```

`pnpm local` runs the sync followed by `astro dev`. The sync only touches TMDB-sourced fields (title, description, year/runtime, origin countries, images, trailer, `tmdb.fetchedAt`). It never changes links, availability, technical fields, themes, tags, highlights or collections.

> **Data notice:** every catalog row is written with an official broadcaster URL, and availability windows / technical details must be verified before treating the entry as production content. The footer's small demo note (`PUBLIC_HIDE_DEMO_NOTE`) can be switched off once the catalog is fully verified.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Astro dev server (plain Node dev server). |
| `pnpm build` | Build the server bundle + assets (`dist/`) and the Edge Script manifest (`.bunny/build.json`). |
| `pnpm preview` | Preview the built Edge Script locally under Deno 2. |
| `pnpm check` | Astro/TypeScript diagnostics. |
| `pnpm validate` | Validate the catalog database and the i18n strings (IDs, references, collections, pages, links). |
| `pnpm tmdb:sync` | Hydrate works and episodes from TMDB using `.env`. |
| `pnpm local` | `tmdb:sync` then `dev`. |
| `pnpm deploy` | `astro build` only. Deploying runs through the GitHub Actions of `astro-adapter-bunny` (see below). |

## Environment variables

Copy `.env.example` to `.env`; `.env` is ignored by Git. Every value except the TMDB keys can also be supplied at runtime as bunny.net Edge Script secrets/variables (the deploy action passes them from GitHub `secrets`/`vars`); runtime values win over build-time ones (`src/lib/runtime-env.ts`). TMDB keys are build-time only.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TMDB_READ_ACCESS_TOKEN` | `scripts/tmdb-sync.mjs` | TMDB v4 API Read Access Token (preferred). |
| `TMDB_API_KEY` | `scripts/tmdb-sync.mjs` | TMDB v3 API key (alternative). |
| `GEO_FALLBACK_COUNTRY` | Server requests | Region used when the CDN does not supply one (local dev/preview). **Leave unset in production** so unknown-country visitors get the generic view. |
| `PUBLIC_OPERATOR_NAME` | Impressum / privacy | Real operator name. |
| `PUBLIC_OPERATOR_ADDRESS` | Impressum / privacy | Real delivery address (e.g. `c/o mail forwarding service, Street, Postcode City`). |
| `PUBLIC_CONTACT_EMAIL` | Impressum / privacy | Contact address; defaults to `kontakt@mediathek.community`. |
| `PUBLIC_HIDE_DEMO_NOTE` | Footer | `true` hides the example-data note. |
| `BUNNY_DATABASE_URL` | Site, admin, CLIs, bots | bunny.net Database connection URL — **required for the catalog** (`pnpm validate`, `pnpm tmdb:sync`, the admin and the GitHub bots all read/write it). Without it the site reports "catalog not loaded" and stats stay off. |
| `BUNNY_DATABASE_AUTH_TOKEN` | Site, admin, CLIs, bots | bunny.net Database auth token (optional if the URL embeds the credentials). |
| `SUGGEST_GITHUB_REPO` | Suggestion form (server) | `owner/repo` receiving suggestions as issues. Optional — without it the form shows its inactive state. |
| `SUGGEST_GITHUB_TOKEN` | Suggestion form (server) | Token of the bot account (or GitHub App installation token) that creates the issues. Never used in the browser. |

The TMDB key is never used in the browser and is not needed at runtime on bunny.net. Site content comes from the catalog database, not from files in the repository.

## How the site works

- `output: 'server'` with `astro-adapter-bunny`. Catalog pages render on-demand so they can read the CDN's country header (`CDN-RequestCountryCode` in `src/lib/viewer.ts`).
- Region flow: edge country → eligibility filter for links, hero, rows, collections, search and live entries. Unknown/`XX`/`T1`/missing country gets the generic view (all active links with declared regions). Local dev falls back to `GEO_FALLBACK_COUNTRY` (default `DE`) and labels it “Demo”.
- No stream URLs, manifests, DRM data or broadcaster descriptions/artwork are stored. TMDB supplies descriptions, images and trailer references. The broadcaster supplies official URL, channel, availability window, regions and technical facts.
- Trailer embeds are click-to-load (`youtube-nocookie.com`), loaded only when a visitor opens the trailer dialog.
- **Catalog storage:** the source of truth is the bunny.net Database — normalized tables with references (`works`, `episodes`, `links`, `collections`, `live_entries` + child tables, see `migrations/0002_catalog.sql`). `pnpm db:migrate` applies the schema; content enters through the admin editor or the intake bot (never an import file). The middleware re-reads the DB per isolate at most every 60s. GitHub is (and stays) only the intake queue — see `docs/astro-bunny-migration.md`.
- **Suggestion form** (`/[lang]/schlage-vor/` + `/[lang]/suggest/`): GDPR-minimal form — only the typed fields reach the server and the created GitHub issue (no IP, no account, no cookies). The endpoint `/api/suggest` checks the title/link against the catalog and existing issues **before** submitting (probe API + server-side re-check), then creates the issue as the configured bot account and labels it `intake:pending`. Unconfigured → inactive state with a mailto fallback.
- **Cast & crew boxes:** title pages show two boxes — Besetzung/Cast and Stab/Crew — from the work's `credits` snapshot (populated by `pnpm tmdb:sync` / admin sync). Each person opens the search page filtered by that TMDB person id (`/de/suche/?q=Name&person=123`); free-text search also matches credit names. The admin preserves existing credits when saving a work.
- **Dynamic 404:** the 404 stage reads the URL and switches its background, palette, large shapes and wording by type — film reel + perforation strips for movie/title routes, TV for series, notes for music, compass/globe for documentary, book for culture, signal rings for live, sparkle for collections, magnifier for search and a mixed “lost” scene otherwise.
- Cards show a single channel-logo countdown badge only when exactly **one** link is eligible for the visitor and ends within 14 days. With **two or more** eligible links, the desktop hover/focus panel expands with a compact `Channel / Time left` table. Touch devices open the detail page instead.
- “Leaving Soon” shows a title only when every eligible link for the visitor has a known end date and the latest one ends within 14 days.
- Channel marks are typographic by default. To use a cleared official logo, place the unmodified SVG in `public/channels/<broadcaster>.svg` and register it in `src/lib/channels.ts`. Logos appear only in card channel labels and on the detail page's “Watch at …” button — never in the site identity, hero, footer or favicon.
- No HTML edge caching is configured yet: the adapter marks rendered pages `private, no-store` by default, and catalog pages render on demand at the edge so they can read the visitor's country. Before production traffic, plan a cache strategy for HTML keyed by country + locale + path; hashed static assets are already cached immutably by the adapter's rules.

## Catalog structure

The catalog is **pure database** — there is no YAML in the repository and no import step. The schema (`migrations/0002_catalog.sql`) is normalized tables with foreign keys:

```text
works                      movies & series (TMDB/editorial metadata)
  work_themes, work_tags, work_origin_countries, work_broadcaster_series, credits
episodes                   one row per episode (FK series_id → works)
links                      one row per official broadcaster page (FK target → works/episodes)
  link_regions, link_audio, link_subtitles
collections                manual ordered lists
  collection_items         FK target → works/episodes, with position + notes
live_entries               official broadcaster live pages (not works)
  live_topics, live_regions
pages                      row layout per page key
  page_rows                ordered row specs (position + row_key)
catalog_audit              one row per change (who, when, what)
```

- **One fact lives in one place.** Works hold TMDB/editorial metadata; episodes reference their series; broadcaster links reference a movie or episode; collections reference works or episodes; pages define rows. Child tables hold the multi-valued fields, ordered by `position`.
- `themes` is multi-valued (`documentary`, `music`, `culture`); `kind` is `movie` or `series`. A title can therefore appear under Movies, Documentary and Music without duplication.
- `highlight: 1…n` drives the hero slider across the home page and matching category pages. Lower numbers come first; the home hero shows up to five. Picks/collections do **not** control the hero.
- `collections` are manual, ordered lists. No popularity sorting and no automatic/smart collecting. A collection may contain `work` or `episode` targets, optional localized notes, and an optional absolute `active.from` / `active.until` window (ISO strings with offset). Outside the window it is hidden.
- `page_rows` row specs support: `newest`, `leaving-soon`, `section:<movies|series|music|documentary|culture>`, and `collection:<id>`. Add `|<page-scope>` to a collection row to filter it to a page (for example `collection:picks|music`). Row items always keep the order in the collection.
- UI strings live in `i18n/de.json` and `i18n/en.json` (same keys, non-empty values). `src/lib/i18n.ts` imports them; the admin's **Texte** tab edits both files directly. `pnpm validate` warns on missing/empty keys. Section titles/blurbs in `src/lib/sections.ts` remain code-level copy.
- Links own `availability` (`endsAt`, `declaredEnd`, `timezone`, `regionMode`, `regions`, `reachable`, `state`, `observedAt`) and `technical` (`quality`, `audio[{language, kind, sourceTag?}]`, `subtitles`). End dates are UTC ISO instants; `declaredEnd` keeps the broadcaster's original text.
- Episode IDs are assigned once and must not be reused when a title or numbering changes. `pnpm validate` checks references and duplicate IDs.
- Writes are **CAS-guarded**: `updated_at` is the compare-and-swap token, a stale write affects 0 rows and surfaces as a conflict. Every change appends one `catalog_audit` row — that, not Git history, is the change trail.

## Implementation map

```text
src/
  lib/
    types.ts        catalog schema types
    catalog.ts      loads the catalog from the DB (via catalog-db.ts), builds views/rows/eligibility
    viewer.ts       edge country header + local fallback
    time.ts         countdown/date formatting (shared server + client)
    sections.ts     sections, page keys, slugs
    routes.ts       localized URL helpers
    countries.ts    country/language/quality/audio labels
    images.ts       TMDB image CDN vs. local demo paths
    i18n.ts         loads UI strings from i18n/de.json + i18n/en.json
    channels.ts     optional channel-logo registry (empty by default)
  components/
    Header, Footer, HeroSlider, MediaRow, MediaCard, AvailabilityBox,
    LinkCard, WatchButton, CountryFlag, ChannelBadge, TrailerDialog, Icon
    pages/          HomePage, SectionPage, TitlePage, CollectionPage,
                    SearchPage, LivePage, About/Imprint/Privacy/NotFound
  layouts/BaseLayout.astro
  pages/[lang]/…    localized routes
  scripts/site.ts   countdowns, row arrows, trailer dialog
  styles/global.css Tailwind 4 + daisyUI 5 custom theme
```

## bunny.net deployment notes (astro-adapter-bunny)

- `astro-adapter-bunny` ≥ 0.5 requires Astro ≥ 7.4. `astro build` writes the server bundle and assets under `dist/` plus the deploy manifest `.bunny/build.json`. The adapter only builds; it does not deploy.
- Deploying is done by the adapter's GitHub Actions (`voorhoede/astro-adapter-bunny/actions/deploy@0.5.0`…): every build becomes its own **release** (own storage zone, Edge Script and URL), and each branch's pull zone moves to the branch's newest release. A rollback moves a pull zone back to an earlier release. See `.github/drafts/workflows/04-publish.yml` and the adapter's `docs/`.
- `bunny.config.ts` (project root) configures how the deploy makes resources: storage region `DE`, pull zone `EU`, TLS ≥ 1.2 and **anonymized IPs in the logs**. The deploy actions read this file; the build ignores it.
- The pinned adapter version matters: `astro-adapter-bunny` is still young. Read its changelog before any bump and rebuild + look at a release URL after changing versions.
- `pnpm preview` needs **Deno 2** installed (the adapter's preview runs the built script under Deno).
- Edge Script secrets/variables (`BUNNY_DATABASE_URL`, `BUNNY_DATABASE_AUTH_TOKEN`, `GEO_FALLBACK_COUNTRY`, operator settings) are passed to the deploy action as `secrets`/`variables` (one `NAME=value` per line) and read at runtime through `src/lib/runtime-env.ts`.
- Anonymous stats (optional) live in a bunny.net Database, schema in `migrations/0001_stats.sql`. Without `BUNNY_DATABASE_*` the hit endpoint answers `204` and “Das war YYYY” / “This was YYYY” shows its empty state.

## Legal / content notes

- This is an independent project, not an official broadcaster offering. The footer disclaimer, Watch-button caption, TMDB notice and About page are part of that positioning.
- `Impressum` and `Datenschutz` are templates. Fill in `.env` values before launch and have the pages reviewed; they are not legal advice.
- No broadcaster descriptions, artwork or trailers are stored. Links point only to official broadcaster pages; there is no geo/DRM circumvention, no proxy/VPN advice and no embedded streams.
- For public launch, add a verified Impressum, privacy notice, trademark/name check and a removal/correction contact.

## Local admin and GitHub flow drafts

- **Local admin:** `admin/` is a separate repository/package (ignored by this repository via `admin/` in `.gitignore`). It is a local-only editor for the catalog database (works, episodes, links, collections, live entries, page rows), with TMDB search/sync, a **Texte** tab for editing `i18n/de.json` + `i18n/en.json` and Git status/commit/push for those texts. Start it with `cd admin && pnpm install && cp .env.example .env && pnpm dev` → <http://127.0.0.1:4310/>. It is never deployed. See `admin/README.md`.
- **GitHub flow drafts:** `.github/drafts/` contains non-active drafts for validation, issue intake, update issues/commands, publish and optional refresh/cleanup, plus issue forms. Nothing in `.github/drafts/` runs automatically; see `.github/drafts/README.md` for the promotion checklist, labels, secrets and security rules. The bot scripts exist under `scripts/github/` and write directly into the catalog database (no PRs, no file diffs) — do not promote the workflows before the secrets exist.

## Not included in this first slice

- Promoted GitHub workflows and issue forms (they exist only as drafts under `.github/drafts/` until the labels/secrets from the promotion checklist are in place).
- Enabling the automatic availability refresh / cleanup automation (the scripts exist; `ENABLE_SCHEDULED_REFRESH` stays off).
- Scheduled daily checks; current data model supports them once added.
- Edge cache rules for country-specific HTML and a prebuilt search index for very large catalogs.
- Real channel logos and production deep links.
