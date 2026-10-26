/**
 * Shared conventional-commit header parsing — single source of truth for:
 *
 * - semantic-release commit analysis (release.config.js)
 * - PR-title validation (scripts/release/check-pr-title.mjs via
 *   .github/workflows/pr-title.yml)
 * - unit tests (src/lib/appVersion.test.ts)
 *
 * The patterns mirror conventional-changelog-conventionalcommits' defaults,
 * with one deliberate difference: an optional LEADING bracketed marker is
 * tolerated so PR-preview backend pinning keeps working, e.g.
 *
 *   "[backend:staging-3] feat(agent-tasks): harness picker"
 *
 * parses as type "feat" / scope "agent-tasks" instead of failing to parse.
 */

export const headerPattern = /^(?:\[[^\]]*\]\s*)?(\w+)(?:\(([^)]*)\))?!?: (.*)$/

export const breakingHeaderPattern =
  /^(?:\[[^\]]*\]\s*)?(\w+)(?:\(([^)]*)\))?!: (.*)$/

export const headerCorrespondence = ["type", "scope", "subject"]

/** Conventional commit types accepted in PR titles. */
export const CONVENTIONAL_TYPES = [
  "build",
  "chore",
  "ci",
  "docs",
  "feat",
  "fix",
  "perf",
  "refactor",
  "revert",
  "style",
  "test",
]

/**
 * Validate a PR title against the conventional-commit header convention
 * (optional leading bracket marker + known type + non-empty subject).
 *
 * @param {string} title
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validatePrTitle(title) {
  const match = headerPattern.exec(title ?? "")
  if (!match) {
    return {
      valid: false,
      reason:
        "Title does not match `<type>(<scope>)?: <subject>` (an optional leading `[backend:...]` marker is allowed).",
    }
  }
  const type = match[1]
  const subject = match[3]
  if (!CONVENTIONAL_TYPES.includes(type)) {
    return {
      valid: false,
      reason: `Unknown commit type "${type}". Allowed types: ${CONVENTIONAL_TYPES.join(", ")} (lowercase).`,
    }
  }
  if (!subject || subject.trim().length === 0) {
    return { valid: false, reason: "Subject must not be empty." }
  }
  return { valid: true }
}
