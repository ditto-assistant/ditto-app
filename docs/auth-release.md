# Build a standalone auth release

`.github/workflows/auth-release.yml` is a manual artifact build on `main`. Choose a full reviewed commit from `main`, or leave the input blank for the workflow's main head. It installs the frozen lockfile, builds only `apps/auth`, and uploads `auth-release-<commit>-<run-id>`. It uses the existing public Firebase browser configuration and has no deployment credential, cloud identity or SSH access. Running it does not change a host, DNS, ingress or backend routing.

Download the tarball, `.sha256` and `.json` manifest from that successful run. The infrastructure repository's dedicated `ansible/playbooks/auth-runtime.yml` and [runtime runbook](https://github.com/ditto-assistant/infra/blob/main/docs/auth-runtime.md) own the reviewed host installation, candidate health, activation and rollback. This manual route is deliberate: the infra repository token cannot read private app artifacts across repositories, and this work does not add a cross-repository secret or expand a CI identity.

For an existing downloaded preview artifact, preserve its real CI provider and identifiers rather than inventing a GitHub run ID. The helper accepts both Depot and GitHub provenance:

```sh
python3 scripts/auth/package-release.py \
  --auth-root /absolute/path/downloaded/apps/auth \
  --output /absolute/path/auth-release.tar.gz \
  --source-commit bc7573c76b507657426eb3b9be53bda6d57895aa \
  --ci-provider depot --run-id 0c7pflsszn \
  --workflow-id jsb0k51324 --job-id pjl4r2wp19 \
  --artifact-id 01a1a89c-4b8f-774b-8914-8f2d91de8e4c \
  --source-archive-sha256 5064df6e656c2817b7d58393f42cc3f0231aa019722b544282be00d7aed10cfe
```

The helper reads only `dist/client`, `dist/server` and the auth package metadata, and adds `build.json`. It excludes environment files, hidden metadata and source maps. It emits a canonical tarball with deterministic ordering, timestamps and permissions, plus its SHA256 and source manifest. The archive is self-contained and requires the pinned Node runtime, not `node_modules` or a host-side package install. The operator still verifies the reviewed commit, successful job, artifact identity and digest; the metadata is not a cryptographic attestation from the CI provider.

The authorized-domain baseline includes `auth.heyditto.ai`. Applying it uses the existing Firebase domain synchronization process. No Firebase SDK auth-domain, provider callback or production API-key policy migration is implied.

## Production legacy-route cutover

The production Firebase deployment workflow enables two temporary 302 redirects only when repository variable `AUTH_CONSENT_ENABLED` is exactly `true`. Its generator first requires a successful public `https://auth.heyditto.ai/auth/health` response identifying `ditto-auth` and `solid-2-ssr`; a failed request or mismatched identity stops the deploy before changing Hosting configuration. The generator also refuses a non-main workflow ref.

The generated rules cover only `/oauth/consent` and `/apps/consent/:id`. They are inserted into the production workflow's disposable `firebase.json` immediately before the live Hosting action. The checked-in config remains unchanged for previews, including its public directory, no-store headers and SPA rewrite. The main deploy flag is off by default. Enable it and dispatch the existing main deployment only after hosted auth, its backend pairing and encoded-query preservation pass QA. Disable the flag and redeploy the checked-in config to roll back these redirects.

Workbox excludes app-consent navigation as well as OAuth navigation, so an updated PWA worker lets these requests reach Hosting. Its waiting-worker behavior remains `skipWaiting: false`, `clientsClaim: false` and prompt-based activation; no forced reload was added. Already installed workers acquire the new exclusion through the existing user-controlled update path.

`bun scripts/tests/auth-hosting-redirects.ts` runs the actual Firebase Hosting emulator with a demo project and stops at each redirect response. It checks encoded/repeated query preservation, unrelated-route fallback, no-store behavior and a baseline negative control. It needs no Firebase login or real account and never follows a redirect to the production auth host. Firebase-tools 15.30.0's Superstatic 10.0.0 currently double-encodes reserved percent escapes in carried query values; the strict oracle reports this failure. Do not normalize the expected values or patch the emulator to obtain a pass. Use the same oracle against an isolated hosted fixture (`AUTH_HOSTING_BASE_URL` and `AUTH_HOSTING_REPORT`, with `--probe`) to establish actual Hosting behavior before enabling the production flag.

On 2026-11-04, that strict oracle passed against an isolated one-hour Firebase Hosting channel: all four exact 302 cases preserved raw encoded and repeated query bytes, and all seven unrelated routes retained the fixture SPA with no-store headers. Requests stopped at each redirect response and used no account credentials. This records hosted query-preservation evidence; the emulator limitation above remains reproducible.
