# Versioning & Releases

Release-notes automation backfills every missing tagged release in the existing
archive, preserving merged notes. See [release notes and backfill](docs/release-notes.md)
for planning, manual reruns and publication checks.

- **semantic-release**: every merge to main runs the `release` job in
  `.github/workflows/firebase-hosting-merge.yml`, which calculates the next
  version from conventional-commit headers (feat → minor, fix/perf → patch,
  `!`/BREAKING CHANGE → major) and publishes the `vX.Y.Z` tag + GitHub
  Release. It never pushes to main (the org ruleset requires reviewed PRs).
  The deploy build gets the newest tag injected as `VITE_APP_VERSION`, read by
  `src/lib/appVersion.ts`.
- **The newest `v*` tag is the released version.** `package.json` follows it:
  the automated release-notes PR (`chore(release): vX.Y.Z release notes`)
  sets `package.json` to the tagged version alongside the What's New JSON.
  Dev/preview/simulator builds read `package.json` directly.
- **Deliberate version jumps** (e.g. a new major line): raise `package.json`
  in a reviewed PR. When `package.json` is ahead of the newest tag, the
  release job tags that commit as the new baseline instead of running
  semantic-release.
- **PR-title convention**: PR titles become the squash-merge commit headers,
  so `.github/workflows/pr-title.yml` checks
  `<type>(<scope>)?: <subject>` with an optional leading `[backend:...]`
  marker. The shared pattern lives in `scripts/release/commit-parser.mjs`.
  Non-conventional titles still merge but never cut a release.
- **Android versions are derived, never hand-edited.** `android/app/build.gradle`
  computes `versionName` (the semver string) and `versionCode`
  (`major×1000000 + minor×1000 + patch`) from `DITTO_APP_VERSION` when set (the
  release workflow passes the release tag on the merge commit it ships),
  otherwise from the higher of `package.json` and the newest `vX.Y.Z` tag
  reachable from `HEAD`. Do not reintroduce literal `versionCode` / `versionName` values.
  Read the resolved values with `cd android && ./gradlew -q :app:printVersion`.
  `.github/workflows/android-release.yml` ships the newest release to the Play
  internal track every 6 hours; see `docs/android-release.md`.
- **iOS versions are derived the same way.** `ios/App/scripts/app-version.sh`
  ports the Gradle logic (same inputs, formula and bounds; overrides
  `DITTO_IOS_VERSION_NAME` / `DITTO_IOS_BUILD_NUMBER`) and a "Stamp app
  version" Run Script phase writes it into the built `Info.plist` of both the
  App and DittoLiveActivities targets, so the two stores ship the same version
  and build number. The pbxproj `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION`
  are display-only. Print the resolved values with
  `ios/App/scripts/app-version.sh`. iOS uploads are still manual (DITTO-1590).
