# GitHub flow drafts

These files are **drafts only**. Nothing in this folder runs automatically: GitHub only reads issue forms from `.github/ISSUE_TEMPLATE/` and workflows from `.github/workflows/`. Keeping the drafts here lets you review the design and the security boundaries before enabling anything.

The catalog itself lives in the **bunny.net Database** — GitHub is only the collection and review queue. Every bot writes catalog rows (plus one `catalog_audit` entry) directly into the database and reports as an issue comment. Nothing opens branches, drafts or pull requests, and nothing writes files.

## Flows

| Draft | Trigger | What it is meant to do |
| --- | --- | --- |
| `workflows/01-validate.yml` | Pull requests touching site/i18n code, manual | Install, validate the DB catalog + i18n, type-check and build. |
| `workflows/02-intake.yml` | Issue receives label `intake:approved` | Read the issue form, check the official URL once, resolve TMDB, write the catalog rows into the database, comment the result and close the issue. Never touches `main` content. |
| `workflows/03-update-from-issue.yml` | Issue receives label `update:approved`, or a maintainer comments `/update link …` / `/update tmdb …` | Run the requested update for one record in the database and comment the result (or "no change" when nothing was written). |
| `workflows/04-publish.yml` | Push to `main`, manual | Validate, type-check, build and (once enabled) deploy to bunny.net with the `astro-adapter-bunny` deploy action. |
| `workflows/05-refresh-cleanup.yml` | Optional daily schedule (off by default), manual | Re-check links per broadcaster, update availability rows, and remove only provably-ended links (circuit breaker on implausible mass expiry). Manual-first default: leave this disabled. |

Issue forms live in `issue-forms/`:

- `add-link.yml` → creates an issue labelled `intake:pending`. A maintainer reviews it and adds `intake:approved` to trigger the bot.
- `update-link.yml` → creates an issue labelled `update:pending`. A maintainer adds `update:approved` or comments `/update link` / `/update tmdb`.

The bot scripts are implemented in `scripts/github/` (`intake.mjs`, `update.mjs`, `refresh.mjs`, `cleanup.mjs` plus the shared `lib.mjs`) and write through `scripts/lib/catalog-db-writer.mjs` — the same CAS-guarded writer the admin Studio uses. The workflow drafts reference those locations, so do not promote the workflows before the secrets below exist.

## Commands (bot)

On an intake issue, as maintainer comments:

```text
/approve-host <domain>       allow fetching a domain the catalog does not know yet
/tmdb movie id <id>          pin the TMDB match when the candidates were posted
/tmdb tv id <id>
```

On an update issue (maintainers only, exact grammar):

```text
/update link <link-id>                    re-fetch the single official page and update availability facts
/update tmdb <work-id> <movie|tv> <tmdb-id>   redo the TMDB match for the work
```

## Promotion checklist

1. **Create labels:** `intake:pending`, `intake:approved`, `intake:needs-host`, `intake:needs-tmdb`, `intake:needs-episode`, `intake:failed`, `update:pending`, `update:approved`.
2. **Create a dedicated GitHub App** (recommended) with repository permissions: Issues (read/write), Metadata (read). Store:
   - repository variable `BOT_APP_ID`
   - repository secret `BOT_APP_PRIVATE_KEY`
   Using a GitHub App instead of the default `GITHUB_TOKEN` keeps the bot identity separate from the maintainer. The workflows need **no** Contents write permission any more — the database is written to directly.
3. **bunny.net Database:** add repository secrets `BUNNY_DATABASE_URL` (+ `BUNNY_DATABASE_AUTH_TOKEN`) — the same credentials as `admin/.env`. The scripts fail loudly when they are missing and write nothing.
4. **TMDB:** add repository secret `TMDB_READ_ACCESS_TOKEN` (preferred) or `TMDB_API_KEY`. The intake/update scripts read it server-side only. Without it, intake still works but records entries as `unverified` and without metadata.
5. **Scheduled refresh:** only after testing on a fork, set repository variable `ENABLE_SCHEDULED_REFRESH=true`. Leave it unset for the manual-first launch.
6. **Implement nothing else** for intake/update — the scripts under `scripts/github/` exist; for `05` review the circuit-breaker limits (`REFRESH_MASS_EXPIRY_LIMIT`, `CLEANUP_MASS_LIMIT`, `CLEANUP_GRACE_DAYS`) before enabling.
7. Move the files:
   - `issue-forms/*.yml` → `.github/ISSUE_TEMPLATE/`
   - `workflows/*.yml` → `.github/workflows/`
   - Add `.github/PULL_REQUEST_TEMPLATE.md` if desired.
8. Test everything on a fork or a test repository with a throwaway TMDB key before enabling on the real repository.

## Security rules the bot scripts keep

- Treat issue text, URLs and comments as untrusted data: never pass them to a shell, never `eval`, never interpolate them into a shell command.
- Fetch only hosts whose domains appear in a catalog link/live URL, or that a maintainer approved with `/approve-host <domain>`; block private/reserved IPs and revalidate redirects; cap response size/time; no credentials on fetch jobs; no browser cookies or geo/VPN workarounds.
- The bot never creates branches or pull requests — every change is a database write guarded by the `updated_at` CAS token, audited in `catalog_audit`, and announced as an issue comment.
- Only collaborators with write/triage permission may issue `/approve-host`, `/tmdb …` and `/update …` commands. The workflow `if` is not an authorization check — the script must call the API.
- Ignore comments authored by bots (including itself) and duplicates (dedupe on the script's marker comment); process commands serially per issue.
- Pin all third-party actions to full commit SHAs before promoting; the tags in these drafts are placeholders.
- Do not use `pull_request_target` with checkout of untrusted PR code. These drafts do not do that.