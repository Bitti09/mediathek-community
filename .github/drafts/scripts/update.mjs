#!/usr/bin/env node
/**
 * DRAFT STUB — not implemented.
 *
 * Intended location after promotion: scripts/github/update.mjs
 *
 * Inputs (environment):
 *   GITHUB_TOKEN             GitHub App installation token
 *   GITHUB_REPOSITORY        owner/repo
 *   ISSUE_NUMBER             update issue number
 *   COMMAND                  comment body (empty when triggered by the label)
 *   COMMENT_ID, COMMENT_AUTHOR, COMMENT_ASSOCIATION   set for issue_comment triggers
 *   TMDB_READ_ACCESS_TOKEN   or TMDB_API_KEY
 *
 * Intended responsibilities:
 *   1. Authorize: the triggering commenter must have write/triage permission on the
 *      repository (API check, not only author_association). Bot comments are ignored.
 *   2. Parse only the exact command grammar:
 *        `/update link`  → re-fetch the single official page, update availability/technical facts
 *        `/update tmdb`  → redo the TMDB match for the work/episode
 *      De-duplicate on COMMENT_ID. Process one command at a time per issue (workflow concurrency).
 *   3. Locate the target link via `target` field in the issue form. For tmdb commands,
 *      post candidates and accept the same `/tmdb series|episode …` commands as intake.
 *   4. Apply changes to the target file(s) only. A blocked/404 fetch writes
 *      state: unverified and reachable: false — never expired, never deleted.
 *   5. Open or update one PR linked to the issue with the diff, or comment "no change"
 *      when nothing changed. Never push main.
 *
 * This stub exits non-zero so an accidentally promoted workflow fails loudly.
 */
console.error(
  '[draft] scripts/github/update.mjs is not implemented yet. ' +
    'See .github/drafts/README.md. Nothing was changed.',
);
process.exit(1);
