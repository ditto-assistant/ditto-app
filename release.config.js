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
 * Deliberately NO @semantic-release/git and NO npm publish: branch protection
 * on main (linear history, PRs required) blocks GITHUB_TOKEN pushes, so the
 * released version is never committed back. package.json's version stays a
 * dev/preview fallback (see src/lib/appVersion.ts); production builds get the
 * tag version injected via VITE_APP_VERSION in
 * .github/workflows/firebase-hosting-merge.yml.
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
