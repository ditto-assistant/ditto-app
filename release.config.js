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
 * Conventional semantic-release flow: calculate the next version, update
 * package.json without publishing to npm, commit the version bump to main,
 * then create the git tag and GitHub Release.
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
    ["@semantic-release/npm", { npmPublish: false }],
    [
      "@semantic-release/git",
      {
        assets: ["package.json"],
        message:
          "chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}",
      },
    ],
    [
      "@semantic-release/github",
      { successComment: false, failComment: false, failTitle: false },
    ],
  ],
}
