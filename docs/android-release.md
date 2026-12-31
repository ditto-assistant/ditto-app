# Android Release

How Ditto's Android app gets built, versioned, and shipped — and what a second
person needs in order to do it.

## The one thing that isn't in the repo

Everything required to build the Android app is checked in **except the signing
key**. Two files are deliberately gitignored:

| File                          | Ignored by                                   | What it is                                            |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------- |
| `android/keystore.properties` | `android/.gitignore` (`keystore.properties`) | Points gradle at the keystore and holds its passwords |
| `upload-keystore.jks`         | `android/.gitignore` (`*.jks`)               | The Play **upload** key itself                        |

Without them, [`android/app/build.gradle`](../android/app/build.gradle) leaves
`hasReleaseSigning` false and `bundleRelease` emits an **unsigned** bundle that
the Play Console rejects. Nothing else about a fresh machine is missing.

To onboard a second release engineer, the current key holder sends both files
over a secure channel (1Password, not Slack), and grants the person **Release
manager** on the Play Console listing for `ai.omniaura.ditto`. The live handover
checklist — key transfer, Play access, and CI secrets — is tracked in
[#2229](https://github.com/ditto-assistant/ditto-app/issues/2229).

> **Play App Signing is enabled** for `ai.omniaura.ditto` (confirmed 2026-08-15).
> That means the `.jks` above is only the _upload_ key — Google holds the actual
> app signing key, and an upload key can be reset through Play Console support if
> it is ever lost. Treat it as a normal secret, not as an irreplaceable one.
>
> This is worth re-checking if the Play account is ever migrated. Without Play
> App Signing, that same file would be the _app signing_ key, and losing every
> copy would permanently end the ability to update the listing.

## Local setup

```bash
cp android/keystore.properties.example android/keystore.properties
```

Fill in the four values and put `upload-keystore.jks` where `storeFile` points
(the path is resolved relative to `android/`). Then:

```bash
bun run cap:build:android
```

```bash
cd android && ./gradlew -q :app:printVersion   # check the version first
./gradlew :app:bundleRelease
```

Build from the release's tag (`git checkout v<version>`) so the bundle matches
what CI would ship. Gradle picks up the version from the tags (see
[Versioning](#versioning)); pass `DITTO_APP_VERSION=<version>` to set it
explicitly.

The bundle lands at `android/app/build/outputs/bundle/release/app-release.aab`.

**JDK version matters.** Build with JDK 21: Capacitor 8's Android library
compiles with Java 21, so JDK 17 fails with `invalid source release: 21`, and a
much newer system JDK (Homebrew's `openjdk` is often 25) can fail with obscure
Gradle errors. Android Studio's bundled runtime is JDK 21, so point gradle at it:

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
```

Gradle also accepts the signing values as properties or env vars instead of the
properties file, which is what CI uses:

```bash
DITTO_ANDROID_STORE_FILE=/path/to/upload-keystore.jks \
DITTO_ANDROID_STORE_PASSWORD=… \
DITTO_ANDROID_KEY_ALIAS=… \
DITTO_ANDROID_KEY_PASSWORD=… \
./gradlew :app:bundleRelease
```

## Versioning

`versionCode` and `versionName` are **derived from the released app version**
and must not be hand-edited, so the native app and the web app cannot drift
apart. Releases are `v*` tags cut by semantic-release (see
[`release.config.js`](../release.config.js)). Gradle takes the version from:

1. `DITTO_APP_VERSION`, which the release workflow sets to the release tag
   it is shipping;
2. otherwise the higher of `package.json` and the newest strict `vX.Y.Z` tag
   reachable from `HEAD`. `package.json` lags the tags until the automated
   release-notes PR merges, so the tag keeps a hand build from producing the
   previous version; `package.json` wins only for a deliberate jump made
   ahead of the tags.

```
versionName = released version                     e.g. 2.0.0
versionCode = major×1000000 + minor×1000 + patch   e.g. 2000000
```

The formula lives only in `android/app/build.gradle`. Read the resolved values
with:

```bash
cd android && ./gradlew -q :app:printVersion
DITTO_APP_VERSION=2.3.7 ./gradlew -q :app:printVersion   # versionCode=2003007
```

Two consequences worth knowing:

- **The version line is 2.x.** Native shipped hand-set `2.0.0` (code 22) before
  this automation, so `package.json` was raised to `2.0.0` to match. Every
  derived code (2000000 and up) is far above the old hand-set codes.
- **Minor and patch must each stay below 1000**, or the formula could collide
  across versions. The build fails loudly rather than shipping a colliding code.

Override for a one-off build with `DITTO_ANDROID_VERSION_NAME` /
`DITTO_ANDROID_VERSION_CODE` (property or env).

## CI

[`.github/workflows/android-release.yml`](../.github/workflows/android-release.yml)
runs every 6 hours, not for every release. Play limits how many uploads an app
can save in a day ("Daily save quota exceeded"), and a release per merge goes
far past it.

- **Every 6 hours**: if the newest release tag on `main` wasn't sent to Play
  yet, a signed AAB is built from exactly that tag, uploaded as a workflow
  artifact (30-day retention), and put on the Play **internal testing** track.
  Releases in between are skipped. Promotion from internal to production stays
  a deliberate human action in the Play Console.
- **Urgent release**: Actions → Android Release → Run workflow, check
  `publish`, leave the ref at `main`. It ships the newest release right away:

  ```bash
  gh workflow run android-release.yml -f publish=true
  ```

- **Any other ref**: `workflow_dispatch` with that ref builds it on demand,
  versioned as the newest release tag reachable from it. With `publish`, it is
  uploaded only when the ref is exactly a release tag that has not shipped yet
  and is newer than every shipped one; otherwise the run builds an artifact
  (named with the commit SHA) only.

Publishing is gated on an `android/v<version>` marker tag. The job pushes it
_before_ uploading (the push fails if another run claimed the version first),
and never publishes a version at or below the newest one already marked as
shipped, so re-runs, delayed runs and later merges can never double-upload or
send Play an older `versionCode`.

The claim is kept even if the upload step fails, because Play may have
accepted the bundle before the action reported an error, and a retry would
then be rejected as a duplicate. When an upload fails, the run says so: check
the internal track, and if the version is missing, delete the tag
(`git push origin --delete refs/tags/android/v<version>`). The next 6-hour run
then uploads the newest release, or start one with `-f publish=true`. Until
the tag is gone or a newer release is cut, scheduled runs upload nothing.
After "Daily save quota exceeded", wait until the limit resets first.

### Required secrets

All five are configured on the repository (set 2026-08-15). If any signing
secret goes missing, the workflow fails fast with an explicit message.

| Secret                             | How to produce it                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `ANDROID_KEYSTORE_BASE64`          | `base64 -i upload-keystore.jks \| pbcopy`                                                                                      |
| `DITTO_ANDROID_STORE_PASSWORD`     | `storePassword` from `keystore.properties`                                                                                     |
| `DITTO_ANDROID_KEY_ALIAS`          | `keyAlias` from `keystore.properties`                                                                                          |
| `DITTO_ANDROID_KEY_PASSWORD`       | `keyPassword` from `keystore.properties`                                                                                       |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Play Console → Setup → API access → create a service account with **Release to testing tracks**, then paste the whole JSON key |

The three `DITTO_ANDROID_*` names map 1:1 onto env vars
`android/app/build.gradle` already reads, so adding them requires no gradle
change.

Only the Play service account is optional: without it the build still runs and
still uploads the AAB artifact, and the publish step is skipped with a warning.

### Runner

The job runs on GitHub-hosted `ubuntu-24.04`, not the self-hosted pool. It
decodes the upload keystore, and an ephemeral VM guarantees nothing survives
the job even if the runner dies before the cleanup step. It provisions JDK 21
and the Android SDK itself, and only runs when there is a new release to ship,
so hosted minutes stay small. All third-party actions are pinned to commit SHAs.

## iOS

Not automated yet. iOS releases still go through Xcode on a Mac. Automating it
needs a macOS runner, an App Store Connect API key, and provisioning-profile
management (fastlane match or equivalent) — a materially bigger lift than
Android, which is why Android went first.

Versioning is already shared. `ios/App/scripts/app-version.sh` resolves the
version from the same inputs as `android/app/build.gradle` (`DITTO_APP_VERSION`,
else the higher of `package.json` and the newest reachable `vX.Y.Z` tag) and
uses the same `major×1000000 + minor×1000 + patch` formula for
`CFBundleVersion`. A "Stamp app version" Run Script phase in the App and
DittoLiveActivities targets writes it into each built `Info.plist`, so an
archive of a release commit carries the same version and build number Android
shipped. The pbxproj `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` only show
in Xcode's UI. Run the script with no arguments to print the resolved
`versionName=` / `buildNumber=` lines; a future iOS release job can read those
the way this workflow reads `:app:printVersion` (DITTO-1590).

## Watch app

The Wear OS app in `android/wear` ships under the same Play listing, package and
upload key, but on its own track. Nothing releases it automatically. Run **Wear
OS Release** (`wear-release.yml`) from `main`, with **publish** checked to upload
to the watch's internal testing track (`wear:internal`).

- Play Console must have the Wear OS form factor added first, under **Test and
  release > Advanced settings > Form factors**.
- It builds the newest `v<version>` tag, so a watch change on `main` ships only
  after the next release. Play accepts each version once, and a
  `wear/v<version>` tag records what was uploaded.
- If the upload fails, check the watch's internal track. If the version isn't
  there, delete the tag with `git push origin --delete refs/tags/wear/v<version>`
  and run it again.
