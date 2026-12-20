#!/usr/bin/env node
/**
 * DRAFT STUB — not implemented.
 *
 * Intended location after promotion: scripts/github/intake.mjs
 *
 * Inputs (environment):
 *   GITHUB_TOKEN             GitHub App installation token (Contents, PRs, Issues write)
 *   GITHUB_REPOSITORY        owner/repo
 *   ISSUE_NUMBER             issue number of the approved intake issue
 *   TMDB_READ_ACCESS_TOKEN   or TMDB_API_KEY
 *
 * Intended responsibilities:
 *   1. Read issue body, parse the "Add official Mediathek link" form fields.
 *   2. Validate the URL is https and on an allowlisted broadcaster host.
 *   3. Fetch that single official URL once (honest User-Agent with project/contact URL).
 *      - reachable → parse technical facts; if blocked/404 → state: unverified.
 *      - never retry around blocks, never use VPN/proxy, never resolve streams.
 *   4. Search TMDB using hints from the reachable page or issue form; auto-match only
 *      on high confidence with external ID or a unique strong result; otherwise post
 *      candidate lists on the issue and stop.
 *   5. Find/reuse series and episode by stored mappings, TMDB id, season/episode,
 *      title and air date. Add only the missing files (series/episode/link).
 *   6. Validate the resulting catalog, create branch `intake/issue-<number>`, commit,
 *      open a draft PR that closes the issue, and comment the PR link on the issue.
 *
 * This stub exits non-zero so an accidentally promoted workflow fails loudly.
 */
console.error(
  '[draft] scripts/github/intake.mjs is not implemented yet. ' +
    'See .github/drafts/README.md. No branch, commit or comment was created.',
);
process.exit(1);
