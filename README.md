# Mediathek.community

**An independent, non-commercial guide to Europe's public-service streaming libraries.**

Europe's public broadcasters publish remarkable films, series, documentaries, concerts, and cultural programmes — often for free, and often only for a limited time. Finding them across dozens of separate Mediatheken is hard. **Mediathek.community** brings curated highlights together in one calm, bilingual (**German / English**) catalog that feels like a modern streaming guide.

> **We host no video.** Every “Watch” button takes you straight to the broadcaster's official page. No ads, no accounts, no cookies, no trackers, no comments, and no uploads.

---

## What you can discover

- **Movies & Series** — curated gems from public-service broadcasters, complete with cast, crew, trailers, and availability windows.
- **Documentaries, Music & Culture** — cross-categorized so a music documentary can be found wherever you look.
- **Leaving Soon** — ranked rows highlighting titles about to disappear so you don't miss them.
- **Trending Now** — ranked highlights of what visitors are currently watching.
- **Curated Collections** — hand-picked, ordered lists built by editors (never algorithms).
- **Live Streams** — quick links to official broadcaster live pages.
- **Region-Aware Watch Buttons** — keeps the full catalog browsable for everyone, shows country flags for where each title plays, promotes channels available in your region first, and locks the Watch button with a frosted “Only in …” overlay when a title isn't playable in your country.

---

## Our principles

- **Official sources only** — every link points directly to the broadcaster's original page. No stream embeds, no DRM circumvention, and no proxy/VPN advice.
- **Privacy by default** — no user accounts, no tracking cookies, and no advertising. Trailer embeds only load when you explicitly click to play them.
- **Editorial over algorithmic** — collections and hero highlights are chosen by hand, not by engagement loops.
- **Community-friendly** — anyone can suggest a film or series through the bilingual suggestion form without creating an account or sharing personal data.
- **Open & bilingual** — available in both German and English (`DE` / `EN`), with customizable accent themes (blue, amber, coral) stored only in your browser.

---

## Suggesting a title

Found a great film, series, documentary, or concert in a public Mediathek? Use the suggestion form on the site (`/[lang]/schlage-vor/` or `/[lang]/suggest/`). It checks for duplicates automatically, requires no account or personal info, and is reviewed manually before being added to the catalog.

---

## Legal & credits

- **Independent project** — Mediathek.community is not affiliated with or endorsed by any broadcaster.
- **Metadata & artwork** — descriptions, posters, backdrops, cast/crew, and trailer references are provided via TMDB (not stored from broadcasters). Official URLs, availability windows, regions, and technical details come from the broadcasters' public pages.
- **Imprint & Privacy** — site templates are configured via environment variables before public launch.

---

## Running locally (technical overview)

Built with **Astro 7**, **Tailwind CSS 4**, **daisyUI 5**, and **bunny.net** (Edge Scripting + Database).

Requirements: Node.js ≥ 22.23.4 and pnpm.

```bash
pnpm install
cp .env.example .env
# Configure BUNNY_DATABASE_URL (+ auth token) and TMDB credentials in .env
pnpm db:migrate
pnpm dev
```

Open <http://127.0.0.1:4321>.

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the local dev server. |
| `pnpm build` | Build the production bundle and Edge Script manifest. |
| `pnpm preview` | Preview the built Edge Script locally under Deno 2. |
| `pnpm check` | Run Astro/TypeScript checks. |
| `pnpm validate` | Validate catalog records and `i18n` translations. |
| `pnpm tmdb:sync` | Hydrate metadata, images, and trailers from TMDB. |
| `pnpm db:migrate` | Apply database schema migrations. |

Catalog entries are managed in a separate local-only admin app (`admin/`, gitignored). Deployment runs via GitHub Actions using `astro-adapter-bunny` and `bunny.config.ts`.
