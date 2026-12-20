# Mediathek.community

An independent, non-commercial, bilingual (German/English) guide to films, series, documentaries, concerts and culture programmes in Europe's public-service Mediathek. The site looks and feels like a cinematic streaming catalog, but **hosts no video**: every “Watch” button leads to the broadcaster's official page. No ads, no accounts, no trackers, no comments, no uploads.

Built with **Astro 7**, **daisyUI 5 / Tailwind CSS 4** and the latest **Cloudflare adapter v15** (Workers, not Pages). The catalog lives in human-readable YAML files in Git.

## Quick start

Requirements: Node.js ≥ 22.23.4 and pnpm.

```bash
pnpm install
cp .env.example .env
# Add TMDB_READ_ACCESS_TOKEN (or TMDB_API_KEY) to .env
pnpm dev
```

Open <http://127.0.0.1:4321>. In local development the Cloudflare country is absent, so `GEO_FALLBACK_COUNTRY=DE` is used and the header shows a small **Demo** region marker. This lets you test region filtering locally without pretending to be inside Cloudflare.

The example catalog works without a TMDB key using local demo artwork and short editorial descriptions. To load real posters, backdrops, descriptions and trailer references from TMDB:

```bash
pnpm tmdb:sync   # reads TMDB_READ_ACCESS_TOKEN / TMDB_API_KEY from .env
pnpm validate
pnpm dev
```

`pnpm local` runs the sync followed by `astro dev`. The sync only touches TMDB-sourced fields (title, description, year/runtime, origin countries, images, trailer, `tmdb.fetchedAt`). It never changes links, availability, technical fields, themes, tags, highlights or collections.

> **Example data notice:** the included titles are real works, but the official URLs currently point to the broadcasters' home pages, and availability windows / technical details are illustrative. Replace them with verified Mediathek deep links and real technical data before treating the catalog as production content. Set `PUBLIC_HIDE_DEMO_NOTE=true` in `.env` once that is done to hide the demo footer note.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the Astro dev server (runs on Cloudflare's `workerd` via the adapter). |
| `pnpm build` | Build the Worker + assets for Cloudflare (output under `.cloudflare/output/`). |
| `pnpm preview` | Preview the built Worker locally with `workerd`. |
| `pnpm check` | Astro/TypeScript diagnostics. |
| `pnpm validate` | Validate all YAML catalog files (IDs, references, collections, pages, links). |
| `pnpm tmdb:sync` | Hydrate works and episodes from TMDB using `.env`. |
| `pnpm local` | `tmdb:sync` then `dev`. |
| `pnpm deploy` | `astro build && cf deploy` (requires an authenticated Cloudflare `cf` CLI). |

## Environment variables

Copy `.env.example` to `.env`; `.env` is ignored by Git.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `TMDB_READ_ACCESS_TOKEN` | `scripts/tmdb-sync.mjs` | TMDB v4 API Read Access Token (preferred). |
| `TMDB_API_KEY` | `scripts/tmdb-sync.mjs` | TMDB v3 API key (alternative). |
| `GEO_FALLBACK_COUNTRY` | Server requests | Region used when Cloudflare does not supply one (local dev/preview). **Leave unset on Cloudflare** so unknown-country visitors get the generic view. |
| `PUBLIC_OPERATOR_NAME` | Impressum / privacy | Real operator name. |
| `PUBLIC_OPERATOR_ADDRESS` | Impressum / privacy | Real delivery address (e.g. `c/o mail forwarding service, Street, Postcode City`). |
| `PUBLIC_CONTACT_EMAIL` | Impressum / privacy | Contact address; defaults to `kontakt@mediathek.community`. |
| `PUBLIC_HIDE_DEMO_NOTE` | Footer | `true` hides the example-data note. |

The TMDB key is never used in the browser and is not needed at runtime on Cloudflare. Site content comes from the committed catalog.

## How the site works

- `output: 'server'` with `@astrojs/cloudflare` v15. Catalog pages render on-demand so they can read Cloudflare's country value (`Astro.request.cf?.country` in `src/lib/viewer.ts`).
- Region flow: Cloudflare country → eligibility filter for links, hero, rows, collections, search and live entries. Unknown/`XX`/`T1`/missing country gets the generic view (all active links with declared regions). Local dev falls back to `GEO_FALLBACK_COUNTRY` (default `DE`) and labels it “Demo”.
- No stream URLs, manifests, DRM data or broadcaster descriptions/artwork are stored. TMDB supplies descriptions, images and trailer references. The broadcaster supplies official URL, channel, availability window, regions and technical facts.
- Trailer embeds are click-to-load (`youtube-nocookie.com`), loaded only when a visitor opens the trailer dialog.
- **Cast & crew boxes:** title pages show two boxes — Besetzung/Cast and Stab/Crew — from the work's `credits` snapshot (populated by `pnpm tmdb:sync` / admin sync). Each person opens the search page filtered by that TMDB person id (`/de/suche/?q=Name&person=123`); free-text search also matches credit names. The admin preserves existing credits when saving a work.
- **Dynamic 404:** the 404 stage reads the URL and switches its background, palette, large shapes and wording by type — film reel + perforation strips for movie/title routes, TV for series, notes for music, compass/globe for documentary, book for culture, signal rings for live, sparkle for collections, magnifier for search and a mixed “lost” scene otherwise.
- Cards show a single channel-logo countdown badge only when exactly **one** link is eligible for the visitor and ends within 14 days. With **two or more** eligible links, the desktop hover/focus panel expands with a compact `Channel / Time left` table. Touch devices open the detail page instead.
- “Leaving Soon” shows a title only when every eligible link for the visitor has a known end date and the latest one ends within 14 days.
- Channel marks are typographic by default. To use a cleared official logo, place the unmodified SVG in `public/channels/<broadcaster>.svg` and register it in `src/lib/channels.ts`. Logos appear only in card channel labels and on the detail page's “Watch at …” button — never in the site identity, hero, footer or favicon.
- No edge cache rule is configured yet. Catalog pages render on demand at the edge so they can read the visitor's country. Before production traffic, add a Cloudflare Cache Rule for HTML keyed by country + locale + path; static assets are already hashed and cached by the adapter.

## Catalog structure

```text
catalog/
  movies/<movie-id>.yaml
  series/<series-id>/
    series.yaml
    episodes/<episode-id>.yaml
  links/<broadcaster>/<source-id>.yaml
  live/<broadcaster>/<channel-id>.yaml
  collections/<collection-id>.yaml
  pages/<page-key>.yaml
```

- **One fact lives in one file.** Works contain TMDB/editorial metadata; episodes live under their series; broadcaster links reference a movie or episode; collections reference works or episodes; pages define rows.
- `themes` is multi-valued (`documentary`, `music`, `culture`); `kind` is `movie` or `series`. A title can therefore appear under Movies, Documentary and Music without duplication.
- `highlight: 1…n` drives the hero slider across the home page and matching category pages. Lower numbers come first; the home hero shows up to five. Picks/collections do **not** control the hero.
- `collections` are manual, ordered lists. No popularity sorting and no automatic/smart collecting. A collection may contain `work` or `episode` targets, optional localized notes, and an optional absolute `active.from` / `active.until` window (ISO strings with offset). Outside the window it is hidden.
- `pages/*.yaml` rows support: `newest`, `leaving-soon`, `section:<movies|series|music|documentary|culture>`, and `collection:<id>`. Add `|<page-scope>` to a collection row to filter it to a page (for example `collection:picks|music`). Row items always keep the order in the collection file.
- UI strings live in `i18n/de.json` and `i18n/en.json` (same keys, non-empty values). `src/lib/i18n.ts` imports them; the admin's **Texte** tab edits both files directly. `pnpm validate` warns on missing/empty keys. Section titles/blurbs in `src/lib/sections.ts` remain code-level copy.
- Link files own `availability` (`endsAt`, `declaredEnd`, `timezone`, `regionMode`, `regions`, `reachable`, `state`, `observedAt`) and `technical` (`quality`, `audio[{language, kind, sourceTag?}]`, `subtitles`). End dates are UTC ISO instants; `declaredEnd` keeps the broadcaster's original text.
- Episode IDs / file names are assigned once and must not be renamed when a title or numbering changes. `validate` checks references and duplicate IDs.

### Example rows

```yaml
# catalog/pages/home.yaml
rows:
  - newest
  - collection:picks
  - leaving-soon
  - section:movies
  - section:series
  - section:music
  - section:documentary
  - section:culture
```

### Example collection (manual order)

```yaml
# catalog/collections/weihnachten-im-zdf.yaml
id: weihnachten-im-zdf
title: { de: Weihnachten im ZDF, en: Christmas on ZDF }
active:
  from: 2026-12-01T00:00:00+01:00
  until: 2026-12-31T23:59:59+01:00
items:
  - target: { kind: work, id: movie:der-kleine-lord }
    note:
      de: "Unser Tipp für den Heiligabend."
      en: "Our pick for Christmas Eve."
```

## Implementation map

```text
src/
  lib/
    types.ts        catalog schema types
    catalog.ts      glob-loads raw YAML, builds views/rows/eligibility
    viewer.ts       Cloudflare country + local fallback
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

## Cloudflare deployment notes (adapter v15)

- `@astrojs/cloudflare` v15 requires Astro ≥ 7.4.0 and no longer uses Wrangler or Cloudflare Pages. Configuration lives in `cloudflare.config.ts` and deployment uses the `cf` CLI.
- `imageService: 'passthrough'` is intentional: images come from TMDB's image CDN or local demo SVGs, not from Cloudflare Images.
- `sourceMap`/minification: for readable Worker errors in development, set `vite.build.minify = false` locally if needed.
- The build output is written under `.cloudflare/output/v1/workers/default/` (bundle + assets) rather than a `dist/` folder; `pnpm build && pnpm preview` serves it locally on `workerd`.

## Legal / content notes

- This is an independent project, not an official broadcaster offering. The footer disclaimer, Watch-button caption, TMDB notice and About page are part of that positioning.
- `Impressum` and `Datenschutz` are templates. Fill in `.env` values before launch and have the pages reviewed; they are not legal advice.
- No broadcaster descriptions, artwork or trailers are stored. Links point only to official broadcaster pages; there is no geo/DRM circumvention, no proxy/VPN advice and no embedded streams.
- For public launch, add a verified Impressum, privacy notice, trademark/name check and a removal/correction contact.

## Local admin and GitHub flow drafts

- **Local admin:** `admin/` is a separate repository/package (ignored by this repository via `admin/` in `.gitignore`). It is a local-only, direct-to-file editor for every catalog file, with TMDB search/sync, link/collection/page editors, a **Texte** tab for editing `i18n/de.json` + `i18n/en.json`, YAML view and Git status/pull/commit/push. Start it with `cd admin && pnpm install && cp .env.example .env && pnpm dev` → <http://127.0.0.1:4310/>. It is never deployed. See `admin/README.md`.
- **GitHub flow drafts:** `.github/drafts/` contains non-active drafts for validation, issue intake → draft PR, update issues/commands, publish and optional refresh/cleanup, plus issue forms and bot stubs. Nothing in `.github/drafts/` runs automatically; see `.github/drafts/README.md` for the promotion checklist, labels, secrets and security rules. The bot scripts are intentionally stubs and must be implemented before promotion.

## Not included in this first slice

- Implemented GitHub bot scripts (the workflows and issue forms exist only as drafts under `.github/drafts/`).
- Automatic availability refresh / cleanup automation.
- Scheduled daily checks; current data model supports them once added.
- Edge cache rules for country-specific HTML and a prebuilt search index for very large catalogs.
- Real channel logos and production deep links.
