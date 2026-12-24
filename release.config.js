import {
  breakingHeaderPattern,
  headerCorrespondence,
  headerPattern,
} from "./scripts/release/commit-parser.mjs"

// Tolerates a leading bracketed marker (e.g. "[backend:staging-3] feat: ...")
// — see scripts/release/commit-parser.mjs, the single source of truth shared
// with the PR-title check.
const parserOpts = {
  headerPattern,
  breakingHeaderPattern,
  headerCorrespondence,
}

/**
 * Tag-based semantic-release: cuts a git tag (v${version}) + GitHub Release on
 * every releasable merge to main.
 *
 * Deliberately NO @semantic-release/git and NO npm publish: the org ruleset on
 * main requires a reviewed PR, so a GITHUB_TOKEN push of a version commit is
 * rejected (and a failed release job would block the deploy that needs it).
 * The newest tag is the released version; production builds get it via
 * VITE_APP_VERSION in .github/workflows/firebase-hosting-merge.yml, and the
 * release-notes PR (merged by a person) brings package.json up to it.
 */
export default {
  branches: ["main"],
  tagFormat: "v${version}",
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      { preset: "conventionalcommits", parserOpts },
    ],
    [
      "@semantic-release/release-notes-generator",
      { preset: "conventionalcommits", parserOpts },
    ],
    [
      "@semantic-release/github",
      { successComment: false, failComment: false, failTitle: false },
    ],
  ],
}
