# Unified preview QA

A branch preview joins first-party services under one PR number. Production URLs and sessions remain separate. The backend controller must support unified service linking; a successful SSH exit alone does not prove that the requested services were linked.

## One-time GitHub setup

Create a dedicated GitHub App installed on only `ditto-assistant/console`, `ditto-assistant/landing-astro`, and `ditto-assistant/backroom`, with repository **Contents: read-only** and **Checks: read-only** (Metadata read access is inherent). Add these secrets to `ditto-assistant/ditto-app`:

- `PREVIEW_SOURCES_APP_ID`: the dedicated app ID.
- `PREVIEW_SOURCES_APP_PRIVATE_KEY`: its generated private key.

The workflow requests a short-lived installation token restricted to those three repositories and read permissions. Do not substitute a personal GitHub token or expand the release-notes app's write access. GitHub may require the app owner's passkey reauthentication to finish this setup. That setup remains pending until the installation and secrets are configured and the token step passes.

## Source selection

The ditto-app PR title selects exactly one `[backend:branch]`, with optional `[console:branch]`, `[landing:branch]`, and `[backroom:branch]` markers. Use pushed branch names. Console defaults to an exact resolved `main` SHA; landing and Backroom remain unlinked without explicit markers. Each requested source must already have a successful trusted build check for that exact SHA. Cloudflare version URLs come from the build's Preview URL or exact Version ID. Firebase channel URLs can change; the workflow records the successful deployment revision verified at link time.

For PR `N`, the service origins are:

| Service               | Canonical origin                     |
| --------------------- | ------------------------------------ |
| App                   | `https://pr-N-app.heyditto.ai`       |
| Platform              | `https://pr-N-platform.heyditto.ai`  |
| Admin                 | `https://pr-N-admin.heyditto.ai`     |
| Landing, when linked  | `https://pr-N-landing.heyditto.ai`   |
| Backroom, when linked | `https://pr-N-backroom.heyditto.ai`  |
| API                   | `https://pr-N-api.heyditto.ai`       |
| Share                 | `https://pr-N-share.heyditto.ai`     |
| Inference             | `https://pr-N-inference.heyditto.ai` |

Linking sends each frontend's URL and exact SHA. The client rejects manifests that omit services, return a raw Firebase app URL, report different revisions/upstreams, retain unexpected services, or omit matching canonical API/share/service routes. Resolve an old or incompatible installed controller before minting accounts or claiming deployment success.

## Browser QA

After the backend is healthy and the complete canonical manifest is verified, the workflow mints preview accounts and runs `scripts/tests/unified-preview-smoke.ts`. It signs in through the real email/password form and normal visible synthetic-account onboarding. It verifies app session mirroring; platform/admin identity on navigation and reload; linked landing's signed-in app link; linked Backroom's membership denial for the ordinary test identity (a lane that links Backroom also mints `staff-admin` and `staff-viewer`, which pass its staff gate for manual Backroom QA); and share's server-rendered account roster and canonical app backlink. Linked pages must return successful HTTP responses. The report distinguishes unlinked optional services from tested services.

For a manual run, use the same repository harness with `PR_NUMBER`, `PREVIEW_TEST_ACCOUNT_SECRET`, and `PREVIEW_SERVICES_FILE` in a private subprocess environment, plus `PR_BODY` if the account roster was overridden:

```sh
bunx playwright install chromium
bun scripts/tests/unified-preview-smoke.ts
```

Use only the deterministic preview accounts for that PR and its matching backend. Obtain credentials from the preview's sticky account comment. Never print passwords or tokens, persist browser auth state in artifacts, or replace the workflow's account comment with manually derived credentials. A private manual seed can use the existing `manage-preview-test-accounts.ts seed` with a short-lived `FIREBASE_ADMIN_ACCESS_TOKEN`; omit `GITHUB_TOKEN` and `GITHUB_REPOSITORY`, and capture its password-bearing stdout to a mode-0600 file. Re-seed after a backend redeploy that restores a fresh database.

Evidence is written to `test-results/unified-preview/`. This session smoke does not replace feature-specific OAuth spending, endpoint, attachment, or privileged Backroom QA.
