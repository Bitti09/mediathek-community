# Migration plan: Cloudflare adapter → bunny.net adapter

Status: **prepared, not executed.** This document is the runbook for switching the site
from `@astrojs/cloudflare` (Workers) to `@bunny.net/astro-adapter` (bunny.net Edge
Scripting + Bunny Storage). Nothing in the site is deployed yet, so this switch is
still cheap.

## Why this fits the site

- The site renders per request (`output: 'server'`) to do country-aware filtering.
  Edge Scripting renders Astro SSR per request on bunny.net's edge — same model.
- Images use `imageService: 'passthrough'` (TMDB CDN + local demo SVGs). The bunny
  adapter's Optimizer image service is not usable yet and `sharp` cannot run on the
  edge; passthrough avoids both problems entirely.
- No `Astro.session`, no server islands with `sharp`, no native modules. The catalog
  is bundled YAML, so the edge bundle stays small (well under the 10 MB Edge Scripting
  limit).
- The adapter sets `Cache-Control: private, no-store` on responses that do not set
  their own, which is what country-aware HTML needs.

## Adapter facts (from `BunnyWay/bunny-adapters`, adapter README)

- Package: `@bunny.net/astro-adapter`, **0.1.0, lab / work in progress**. Pin the exact
  version: options, build output and `.bunny/build.json` can change in a minor release.
  The Bunny docs themselves say: do not run this in production. Decide consciously
  whether that is acceptable for Mediathek.community, or wait for a stable release.
- Peer dependency: `astro ^7.0.0` — matches our Astro 7.5.2.
- Build output: `dist/index.js` (the Edge Script) + `dist/client` (assets and
  prerendered pages) + `.bunny/build.json` (deploy manifest, gitignore it).
- Runtime: Deno 2 (`astro preview` for the built site needs Deno; `astro dev` works
  as always). `node:` built-ins mostly work over a virtual FS that is scratch-only.
- Deploy: `bunny lab deploy astro` (experimental CLI) builds, creates a storage zone +
  Edge Script + pull zone, uploads and publishes. Manual alternative: upload
  `dist/client` to a storage zone, `bunny scripts deploy dist/index.js`, set the
  `BUNNY_*` variables yourself. `bunny lab undeploy astro` removes everything.
- Pull zone settings the deploy applies: cookies enabled, Smart Cache off (so
  `routeRules` cache headers count), cache override off. Do these by hand for a manual
  deploy: `EnableSmartCache: false`, `DisableCookies: false`.
- Edge context on every page: `Astro.locals.runtime` with `{ country, requestId,
  clientAddress, waitUntil, caches, env }` (type `BunnyRuntime`).
- Script env vars: `BUNNY_STORAGE_ZONE`, `BUNNY_STORAGE_HOST`, `BUNNY_STORAGE_KEY`
  (read-only), `BUNNY_ASSET_PREFIX`, optionally `BUNNY_SESSION_ZONE`/`BUNNY_SESSION_KEY`
  (sessions) and `BUNNY_API_KEY`/`BUNNY_PULLZONE_ID` (cache purge). Storage passwords
  are never adapter options, so they cannot leak into the bundle.
- Country detection: bunny.net adds `CDN-RequestCountryCode` to every request (same
  idea as `request.cf.country` on Cloudflare). Locally the header is absent.

## Step 1 — dependencies and build config

1. `astro.config.mjs`:
   - replace `import cloudflare from '@astrojs/cloudflare'` with
     `import bunny from '@bunny.net/astro-adapter'`
   - `adapter: bunny()` (keep `imageService` at the adapter default `noop`; our images
     are remote URLs and local SVGs, so no image service is involved)
   - keep `output: 'server'`, `site`, `session: false`, the Tailwind vite plugin.
2. `package.json`:
   - remove `@astrojs/cloudflare` dependency and `cf` devDependency
   - add `"@bunny.net/astro-adapter": "0.1.0"` (exact pin)
   - `deploy` script → `astro build && bunny lab deploy astro` (or the manual variant)
   - engines note: Node for the build, Deno 2 for `astro preview`.
3. Delete `cloudflare.config.ts` and `src/worker.ts`.
4. `pnpm-workspace.yaml`: drop `workerd: true` from `allowBuilds` (keep `esbuild`,
   which the adapter bundles with).
5. `.gitignore`: add `.bunny/` (build manifest); `.cloudflare/`, `.wrangler/`, `.dev.vars`
   can go once nothing Cloudflare remains.

## Step 2 — country detection (`src/lib/viewer.ts`)

Already prepared: `resolveViewerCountry()` accepts **both** `request.cf?.country`
(current Cloudflare runtime) and the `CDN-RequestCountryCode` header (bunny.net),
returning `CountrySource = 'edge' | 'fallback' | 'none'`. After the switch only the
header path is hit; nothing else changes. `GEO_FALLBACK_COUNTRY` keeps working for
local dev/preview and must stay unset in production.

## Step 3 — runtime env (legal pages)

`src/components/pages/ImprintPage.astro` and `PrivacyPage.astro` read
`PUBLIC_OPERATOR_*` / `PUBLIC_CONTACT_EMAIL` via `import { env } from 'cloudflare:workers'`.
After the switch read them from `Astro.locals.runtime.env` (Bunny script environment
variables) with `import.meta.env` as fallback:

```ts
const runtimeEnv = (Astro.locals.runtime as { env?: Record<string, unknown> } | undefined)?.env;
```

Declare the runtime type in `src/env.d.ts` (adapter README):

```ts
type BunnyRuntime = import('@bunny.net/astro-adapter').BunnyRuntime;
declare namespace App {
  interface Locals {
    runtime: BunnyRuntime;
  }
}
```

Set the `PUBLIC_*` values with `bunny scripts env set` (secrets with `--secret` where
appropriate) or in the Edge Script dashboard.

Also replace the `cfContext.waitUntil` use in `src/pages/api/hit.ts` with
`Astro.locals.runtime.waitUntil` (adapter supports `waitUntil`).

## Step 4 — stats (the one real decision)

Current stats stack is Cloudflare-native and cannot move unchanged:

| Piece | Today | On bunny.net |
| --- | --- | --- |
| `src/lib/stats.ts` | SQL over D1 (`cloudflare:workers` env, `D1DatabaseLike`) | Needs a SQL backend or goes dormant |
| `migrations/0001_stats.sql` | D1 schema (zero-PII daily rollups) | Port to the target backend |
| `src/lib/stats-sync.ts` + `src/worker.ts` scheduled trigger | Hourly D1 → EU backup D1 mirror | No cron on Edge Scripting; drop or re-home |
| Year-in-review (December) | Reads D1, falls back to empty stats | Works, shows empty state without a DB |

Good news: the code already degrades gracefully. `getStatsDb()` returns `null`, the
`/api/hit` endpoint answers `204` without recording, and the year-in-review page renders
the empty state. So the site can go live on bunny.net with **no stats at all** and add a
backend later.

Options when stats should keep working:

- **Bunny Database** (`@bunny.net/database-client`, `connect()` with
  `BUNNY_DATABASE_URL` / `BUNNY_DATABASE_AUTH_TOKEN`): prepared statements like D1, so
  `D1DatabaseLike` maps over almost 1:1. Verify the SQL dialect against
  `migrations/0001_stats.sql` before porting.
- **Bunny Storage object counters**: cheap but weak for the year-in-review rollups.
- **External analytics**: contradicts the project's no-tracking stance unless it stays
  server-side and aggregate-only.

The hourly backup sync has no Edge Scripting equivalent; a second write target or a
scheduled external job would replace it.

## Step 5 — copy and legal text

Mentions of Cloudflare that must be reworded when the switch goes live:

- `src/components/pages/AboutPage.astro` — DE + EN: "Cloudflare liefert uns das
  ungefähre Land …", "für Cloudflare eingerichtet".
- `src/components/pages/PrivacyPage.astro` — section "Hosting und Auslieferung über
  Cloudflare" (processor wording, Art. 28 DSGVO): reword to bunny.net (bunny.net
  d.o.o., EU) and link bunny.net's privacy policy.
- `README.md` — architecture, scripts table, deployment notes (whole section).
- `src/lib/viewer.ts` comments (already updated to mention both hosts).
- `.github/drafts/` — `01-validate.yml` builds "for Cloudflare workerd", `04-publish.yml`
  deploys with the `cf` CLI and `CLOUDFLARE_*` secrets. Replace with `bunny lab deploy
  astro` / `bunny scripts deploy` and `BUNNY_*` secrets; drop `cloudflare.config.ts`
  from path triggers.

## Step 6 — deploy and verify

```bash
pnpm install
pnpm validate && pnpm check && pnpm build     # build writes dist/ + .bunny/build.json
npx astro preview                             # needs Deno 2; local storage emulator
bunny lab deploy astro                        # or the manual storage + scripts deploy
```

Post-deploy checks:

- `/de/` and `/en/` render; hero, rows and hover cards work.
- Region behavior: from a DE IP the header shows "Deine Region: Deutschland"; from any
  other country the region-aware filtering applies; `CDN-RequestCountryCode` present.
- `/api/hit` returns `204` (and no error in script logs without a DB).
- Asset caching: `_astro/*` responses carry long-lived cache headers (adapter's
  `assetCacheControl`), HTML is `private, no-store` unless a `routeRules` entry sets
  otherwise. Smart Cache must be **off** in the pull zone or `routeRules` is ignored.
- Cookies: `DisableCookies` must be off on the pull zone if anything sets cookies.
- Custom domain `mediathek.community` points at the pull zone the CLI created.

## Rollback

The whole switch is source-level and reversible: revert the commit, redeploy on
Cloudflare with `cf deploy`. No data migration is involved except whatever stats
backend is chosen (keep the D1 databases until the bunny.net stats path is proven, then
export and close).

## Open questions before executing

1. **Lab adapter in production?** 0.1.0 is explicitly "do not run in production". Ship
   on it (pinned), or stay on Cloudflare until a stable adapter release?
2. **Stats**: dormant (recommended first step), Bunny Database, or other backend?
3. **Deploy path**: `bunny lab deploy astro` (one command, experimental) vs. manual
   `bunny scripts deploy` + storage upload (more control, more steps).
