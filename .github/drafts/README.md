# GitHub flow drafts

These files are **drafts only**. Nothing in this folder runs automatically: GitHub only reads issue forms from `.github/ISSUE_TEMPLATE/` and workflows from `.github/workflows/`. Keeping the drafts here lets you review the design and the security boundaries before enabling anything.

## Flows

| Draft | Trigger | What it is meant to do |
| --- | --- | --- |
| `workflows/01-validate.yml` | Pull requests touching catalog/site code, manual | Install, validate the YAML catalog, type-check and build. |
| `workflows/02-intake-draft-pr.yml` | Issue receives label `intake:approved` | Read the issue form, check the official URL once, resolve TMDB, create a branch and open a **draft PR**. Never pushes `main`. |
| `workflows/03-update-from-issue.yml` | Issue receives label `update:approved`, or a maintainer comments `/update link` / `/update tmdb` | Run the requested update for one target, then open/update a PR with the file diff. |
| `workflows/04-publish.yml` | Push to `main`, manual | Validate, type-check, build and (once enabled) deploy to bunny.net with the `astro-adapter-bunny` deploy action. |
| `workflows/05-refresh-cleanup.yml` | Optional daily schedule (off by default), manual | Re-check links per broadcaster, update link files, and propose a cleanup PR for confirmed-ended links. Manual-first default: leave this disabled. |

Issue forms live in `issue-forms/`:

- `add-link.yml` → creates an issue labelled `intake:pending`. A maintainer reviews it and adds `intake:approved` to trigger the bot.
- `update-link.yml` → creates an issue labelled `update:pending`. A maintainer adds `update:approved` or comments `/update link` / `/update tmdb`.

The command parser and the actual bot scripts are stubs in `scripts/`. They intentionally exit with an error until implemented. The workflow drafts reference the promoted locations `scripts/github/*.mjs`, so do not promote the workflows before the scripts are implemented, tested and moved there.

## Commands (for the eventual bot)

On an intake draft PR:

```text
/tmdb series pick 2
/tmdb series search <title> [year]
/tmdb series id tv 1396
/tmdb series none

/tmdb episode pick 3
/tmdb episode search <title> [season] [episode]
/tmdb episode s01e02
/tmdb episode none
```

On an update issue (maintainers only):

```text
/update link      re-fetch the single official page and update availability/technical fields
/update tmdb      redo the TMDB match for the work/episode
```

## Promotion checklist

1. **Create labels:** `intake:pending`, `intake:approved`, `update:pending`, `update:approved`.
2. **Create a dedicated GitHub App** (recommended) with repository permissions: Contents (read/write), Pull requests (read/write), Issues (read/write), Metadata (read). Store:
   - repository variable `BOT_APP_ID`
   - repository secret `BOT_APP_PRIVATE_KEY`
   - When minting the token with `actions/create-github-app-token`, allow it to create pull requests/branches. Using a GitHub App instead of the default `GITHUB_TOKEN` makes the bot's PRs trigger normal PR checks and keeps the bot identity separate from the maintainer.
3. **TMDB:** add repository secret `TMDB_READ_ACCESS_TOKEN` (preferred) or `TMDB_API_KEY`. The intake/update scripts read it server-side only.
4. **bunny.net deploy (optional for `04-publish.yml`):** add the `BUNNYNET_API_KEY` secret (scoped API key: CDN Pull Zones / Storage Zones / Edge Scripts, read+write) and optional `BUNNY_DATABASE_URL` + `BUNNY_DATABASE_AUTH_TOKEN` secrets for anonymous stats, then set repository variable `BUNNYNET_DEPLOY_ENABLED=true`. Until then the deploy step is skipped. For the suggestion form also add `SUGGEST_GITHUB_REPO` (`owner/repo`) + `SUGGEST_GITHUB_TOKEN` (bot account token or GitHub App installation token — it becomes the issue creator).
5. **Scheduled refresh:** only after implementing `refresh.mjs` / `cleanup.mjs` and testing on a fork, set repository variable `ENABLE_SCHEDULED_REFRESH=true`. Leave it unset for the manual-first launch.
6. **Branch protection on `main`:** require the validation check and at least one review/approval for non-maintainer PRs. For a solo maintainer the merge itself is the approval; bots still never push `main`.
7. **Implement the scripts** under `scripts/github/` using the shared catalog core and CLI:
   - `intake.mjs` — parse the issue form, validate the host **data-driven** (accepted when its domain already appears in `catalog/links/*/` official URLs, or a maintainer approves it explicitly — no static broadcaster list), try the official URL once with an honest User-Agent identifying the project/contact URL, fall back to TMDB if blocked/404 (record `unverified`), check duplicates, find/reuse series and episode, then **write the entry into the catalog database** (upsert the normalized rows — `works`/`episodes`/`links` and their child tables per `migrations/0002_catalog.sql` — plus one `catalog_audit` row), comment the result on the issue and close it. GitHub stays the collection/review queue only — the database is the source of truth.
   - `update.mjs` — validate that the commenter is a maintainer with write/triage permission via the API; process only the exact command grammar; serialize per issue/draft; touch only the target files; open/update a PR or comment "no change".
   - `refresh.mjs` / `cleanup.mjs` — per-broadcaster refresh; 403/451/404/410/consent walls are `unverified` and never expire or delete; update link files only when meaningful values change; cleanup only when `state: ended`, `reachable: true`, `endsAt` present, and `now >= endsAt + grace`; one PR per broadcaster; circuit breaker on implausible mass expiry.
8. Move the files:
   - `issue-forms/*.yml` → `.github/ISSUE_TEMPLATE/`
   - `workflows/*.yml` → `.github/workflows/`
   - `scripts/*.mjs` → `scripts/github/` (only after implementing them)
   - Add `.github/PULL_REQUEST_TEMPLATE.md` if desired.
9. Test everything on a fork or a test repository with a throwaway TMDB key before enabling on the real repository.

## Security rules the bot scripts must keep

- Treat issue text, URLs, comments and PR content as untrusted data: never pass them to a shell, never `eval`, never interpolate them into a shell command.
- Fetch only hosts whose domains appear in `catalog/links/*/` (or a maintainer approved them); block private/reserved IPs and revalidate redirects; cap response size/time; no credentials on fetch jobs; no browser cookies or geo/VPN workarounds.
- Never write directly to `main`; only commit to a bot branch and open/update a PR. One active PR per issue/draft.
- Only collaborators with write/triage permission may issue `/tmdb …` and `/update …` commands. The workflow `if` is not an authorization check — the script must call the API.
- Ignore comments authored by bots (including itself) and duplicates (dedupe on comment ID); process commands serially per issue/draft and keep the selected state in the PR branch commit.
- Pin all third-party actions to full commit SHAs before promoting; the tags in these drafts are placeholders.
- Do not use `pull_request_target` with checkout of untrusted PR code. These drafts do not do that.
