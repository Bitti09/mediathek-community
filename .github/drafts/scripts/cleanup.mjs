#!/usr/bin/env node
/**
 * DRAFT STUB — not implemented.
 *
 * Intended location after promotion: scripts/github/cleanup.mjs
 *
 * Inputs (environment):
 *   GITHUB_TOKEN       GitHub App installation token
 *   GITHUB_REPOSITORY  owner/repo
 *   BROADCASTER        broadcaster key or 'all'
 *
 * Intended cleanup predicate (reads only the link file metadata):
 *   availability.state == 'ended'
 *   availability.reachable == true
 *   availability.endsAt present
 *   now >= endsAt + grace period (24–48h)
 * → open one PR per broadcaster deleting only catalog/links/<broadcaster>/*.yaml.
 *
 * Never delete work, series or episode files. Skip modified files, broadcasters whose
 * refresh failed, and pause with a report if too many links suddenly look ended.
 *
 * This stub exits non-zero so an accidentally enabled cleanup fails loudly.
 */
console.error('[draft] scripts/github/cleanup.mjs is not implemented yet. Nothing was deleted.');
process.exit(1);
