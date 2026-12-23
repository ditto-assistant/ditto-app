# Local QA with Google sign-in

Omniaura developers can fetch the dedicated Firebase browser config using
their own company Google login. No API Keys admin role, Firebase CLI or
Application Default Credentials are needed to download this config.

```sh
gcloud auth login YOUR_NAME@omniaura.ai
just setup-local-qa
bun install --frozen-lockfile
just
```

Without `just`, run `./scripts/setup-local-qa.sh`, then
`bun run vite --mode staging`. `just start-local` targets a local backend
instead. Restart an already-running Vite server after setup.

The script reads `ditto-app-local-qa-firebase` in project `ditto-app-dev`
using the selected gcloud account. Use
`DITTO_LOCAL_QA_ACCOUNT=YOUR_NAME@omniaura.ai just setup-local-qa` when a
different account is selected globally. It never changes global gcloud settings.
Omniaura accounts have read access to this secret only; existing project IAM
continues to apply. If access fails, refresh your company login and ask a
project owner to check the secret's `roles/secretmanager.secretAccessor` policy.

Setup updates Firebase fields in `.env.local`, `.env.development.local` and
`.env.staging.local`, preserving unrelated variables. It records the new key's
resource ID in `.env.firebase` without altering the old dev/prod key selectors.
These files are gitignored, mode 0600, and contain the same local-QA config so
mode-specific Vite precedence cannot resurrect an old key. Shell-exported
`VITE_FIREBASE_*` variables still override dotenv files; unset stale exports.
The standard `./scripts/setup-dev.sh` and `just setup-dev-env` use this same
local-QA fetch path.

The new `Browser key - Local QA` permits only Identity Toolkit, Token Service,
Firebase Installations and FCM Registration. Its website list contains concrete
localhost/127.0.0.1 ports 3000–3010 and 4173 over HTTP/HTTPS, plus
`https://ditto-app-dev.firebaseapp.com/*`. The Firebase helper origin is needed
for Google popup sign-in. Other hosted origins and Gemini APIs are excluded.
The existing development and production keys retain their original policies.

The config is distributed through Secret Manager but its browser key is
visible to the browser during use. A separate key provides its own rotation
and revocation lifecycle; it does not isolate Firebase users or data from the
shared project. Use preview QA accounts only against previews, and do not
send messages to real connected accounts while testing.
