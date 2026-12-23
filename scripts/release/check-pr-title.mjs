#!/usr/bin/env node
/**
 * Dependency-free PR-title validator (runs on plain Node in CI).
 *
 * Usage: node scripts/release/check-pr-title.mjs "<pr title>"
 *
 * PR titles become the squash-merge commit headers on main, which
 * semantic-release parses to pick the next version (feat → minor,
 * fix/perf → patch, `!` or BREAKING CHANGE footer → major). This check
 * uses the exact same header pattern as release.config.js.
 */
import { CONVENTIONAL_TYPES, validatePrTitle } from "./commit-parser.mjs"

const title = process.argv.slice(2).join(" ").trim()
const result = validatePrTitle(title)

if (result.valid) {
  console.log(`PR title OK: ${title}`)
  process.exit(0)
}

console.error(`Invalid PR title: "${title}"`)
console.error(`Reason: ${result.reason}`)
console.error(`
Expected format — a conventional commit header, optionally preceded by a
bracketed backend-pinning marker:

  <type>: <subject>
  <type>(<scope>): <subject>
  [backend:staging-N] <type>(<scope>): <subject>
  <type>(<scope>)!: <subject>        (breaking change → major bump)

Allowed types: ${CONVENTIONAL_TYPES.join(", ")}

Examples:
  feat(chat): add composer control for memory recall
  fix: preserve scroll position across reloads
  [backend:staging-3] feat(agent-tasks): harness picker

Why: the PR title becomes the squash-merge commit on main, and
semantic-release parses it to decide the deployed app version
(feat → minor, fix/perf → patch, ! or BREAKING CHANGE → major).
`)
process.exit(1)
