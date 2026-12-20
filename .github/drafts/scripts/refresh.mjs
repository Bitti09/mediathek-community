#!/usr/bin/env node
/**
 * DRAFT STUB — not implemented.
 *
 * Intended location after promotion: scripts/github/refresh.mjs
 *
 * Inputs (environment):
 *   GITHUB_TOKEN       GitHub App installation token
 *   GITHUB_REPOSITORY  owner/repo
 *   BROADCASTER        broadcaster key or 'all'
 *   DRY_RUN            '1' to only report
 *
 * Intended behavior is documented in .github/drafts/README.md and the workflow draft:
 *   - one adapter run per broadcaster, staggered, rate-limited, no blind crawling;
 *   - 403/451/404/410/consent walls → unverified (never expired, never deleted);
 *   - update a link file only when a meaningful value changed;
 *   - no per-link daily heartbeat commits.
 *
 * This stub exits non-zero so an accidentally enabled schedule fails loudly.
 */
console.error('[draft] scripts/github/refresh.mjs is not implemented yet. No checks were run.');
process.exit(1);
