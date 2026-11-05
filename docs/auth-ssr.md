# Separate auth target (DITTO-2294)

The auth application lives in `apps/auth` and uses the repository's pinned Solid 2 runtime and Vite plugin start mode. It does not import the PWA entry, provider tree, service worker, analytics bootstrap, native integrations or persisted query client.

Consent and account controls are server-rendered native forms. They remain usable without JavaScript when a browser session already exists, and their choices are never reset by hydration. A small client entry adds sign-in handlers and the existing trusted-organization auto-continue behavior; Firebase loads only when a sign-in handler is used. There is no serialized page/session JSON and no session token in a URL or browser bootstrap.

## Build and run

Use the repository's pinned Bun/Node toolchain. Builds, tests, typechecks and servers run on Boat per the workspace instructions.

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build:auth
AUTH_PUBLIC_ORIGIN=http://127.0.0.1:5180 AUTH_API_BASE_URL=http://127.0.0.1:3400 PORT=5180 HOST=127.0.0.1 bun run start:auth
```

Development uses `bun run dev:auth`; `bun run serve:auth` serves the production artifact through Vite preview. The build emits `apps/auth/dist/client` and a portable `apps/auth/dist/server/node.js` entry. Ship the complete auth `dist` tree and `apps/auth/package.json` together; the Node entry serves its own static assets. Production dependencies are bundled; the server keeps only Node built-ins external. Terminate TLS/compression at the approved ingress.

`bun run build` remains the PWA build. Root `bun run typecheck` checks both targets. `bun run test:auth-ssr` exercises the built auth target against an independent fixture API; record real preview-account QA separately. Automatic CI validation is temporarily paused by DITTO-843; local checks and a successful build are not pushed-head CI or production acceptance.

Only the four shared brand font files and their OFL notices are copied into auth assets. The PWA public directory and service worker are not copied.

## Configuration

Server runtime configuration:

| Variable                    | Purpose                                                                                                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_PUBLIC_ORIGIN`        | Exact externally visible auth origin, required outside loopback. Incoming request origin must match.                                                                                           |
| `AUTH_API_BASE_URL`         | One trusted backend origin for this deployment. Link/query parameters never select it.                                                                                                         |
| `AUTH_TRUST_PROXY=loopback` | Optional Node/Caddy adapter: only a real loopback socket peer and the exact configured Host may map internal HTTP to the configured HTTPS origin. Forwarded scheme/IP headers are not trusted. |
| `AUTH_INGRESS_POLICY_READY` | Must be `true` before the production auth/API pair is accepted. Set only after the ingress/region-policy prerequisite below is independently verified.                                         |
| `PORT`, `HOST`              | Bind settings for the emitted Node server.                                                                                                                                                     |

The build reads the repository-root Vite environment for public Firebase browser configuration: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID` and `VITE_FIREBASE_APP_ID`. These are the existing browser SDK configuration, not service-account credentials. `VITE_MICROSOFT_SIGN_IN=true` exposes Microsoft only when the configured Firebase provider is enabled, matching the PWA. Never put a service-account file, ADC, GitHub token or production env file on a Boat sandbox.

Allowed auth/API pairs are exact:

| Auth origin                        | Backend                           |
| ---------------------------------- | --------------------------------- |
| `https://auth.heyditto.ai`         | `https://api.heyditto.ai`         |
| `https://pr-N-auth.heyditto.ai`    | `https://pr-N-api.heyditto.ai`    |
| `https://be-N-auth.heyditto.ai`    | `https://be-N-api.heyditto.ai`    |
| `https://br-N-auth.heyditto.ai`    | `https://br-N-api.heyditto.ai`    |
| `https://staging-auth.heyditto.ai` | `https://staging-api.heyditto.ai` |
| Loopback auth                      | Loopback API only                 |

The server refuses production API pairing from a loopback/preview origin, custom ports on lane APIs, arbitrary hosts, credential-bearing URLs and origins with paths/query/fragment. A Fetch host must preserve the real auth Host/scheme. For the portable Node entry behind Caddy, bind `HOST=127.0.0.1`, set `AUTH_TRUST_PROXY=loopback` and the canonical HTTPS `AUTH_PUBLIC_ORIGIN`, and have Caddy reverse-proxy to that loopback port while preserving Host. The adapter checks the actual Node socket peer; it does not consult X-Forwarded-Proto or X-Forwarded-Host. Non-loopback peers and mismatched Hosts still fail closed. The port must not be publicly reachable.

## Sessions and form authority

The Go service remains the authority for Firebase sessions, roster ownership, revocation, app audience, scopes, PKCE, redirect registration, grants and token issuance. Auth calls only its hard-coded route allowlist and forwards only the configured API's active/roster cookie namespace.

Production uses the existing parent-domain `__session` and `__session_a_*` cookies. The auth host can reuse those first-party sessions. A preview API's `__Host-session_<kind>_<N>` cookies are host-only and do **not** transfer automatically from the API hostname to the auth hostname. Sign in on the auth host: the facade relays that lane's Set-Cookie values there, keeping them host-only. No production or other-lane session cookie is forwarded to the preview backend. Signing out of the preview auth facade clears that facade's jar, not a separately held API-host jar.

Native writes require an exact Origin and a host-only HttpOnly SameSite CSRF cookie matched by a hidden form token. Each POST reloads the consent request/context from its validated local continuation. The rendered acting UID is resolved through the backend roster into a request-local cookie jar; an account switch in another tab cannot retarget an in-flight consent. Linked accounts are independently verified using separate request-local jars. Internal switches are never relayed into the browser; only an explicit account-switch action changes its active session.

Private HTML/API responses use no-store. The strict-origin referrer policy preserves native POST Origin and Firebase browser-key referrer checks while sending only the auth origin, never the OAuth path/query, across origins. OAuth consent/decision pages omit the CSP form-action self restriction because browsers apply it across the registered external callback redirect chain; the backend still validates that exact callback. Other auth forms retain form-action self, and all pages deny framing and base-URL overrides. Sensitive session data is not sent in redirects. Backend error bodies are not rendered; the UI receives safe action copy and a reference.

The current consent routes require the existing email/provider access gate. They do not currently invoke HomeScreen's Terms/AI/username onboarding gates, so this extraction does not invent a new consent prerequisite. Email signup keeps name creation and verification; provider sign-in keeps the existing providers. Password-reset/email-action-page migration is follow-up work.

## Preview and production activation

The existing preview job builds/uploads an `auth-ssr-<PR>-<head>` client/server artifact and still deploys the PWA/mints its QA accounts. It does not host a Node auth server. This target needs a distinct runtime/ingress route; do not label the PWA preview as auth deployment evidence. Loopback auth can use only a loopback backend: staging/preview session endpoints trust exact sibling auth origins and reject localhost. To exercise a built artifact against an isolated preview API, use a per-browser local TLS adapter at that exact `pr-N-auth.heyditto.ai` hostname with a browser-only host mapping and minted accounts. Do not change global DNS or widen backend origin trust. That proves local artifact pairing, not that `pr-N-auth` is hosted. No new automatic validation job was added during the CI cost pause.

Before any production activation, the auth ingress must enforce the same country/region restrictions as the current Go API or use an explicitly approved trusted ingress path carrying independently established visitor context. Server-side API calls otherwise geolocate the SSR server instead of the visitor. Never forward browser-supplied X-Forwarded-For/CF-IPCountry as trusted identity. `AUTH_INGRESS_POLICY_READY` is an explicit activation gate, not evidence that the ingress work happened.

Deployment sequence:

1. Deploy the auth artifact at its own origin; configure the exact API pair and verify `/auth/health` identifies `ditto-auth`.
2. Add the new UI hostname to Firebase authorized domains. When `VITE_FIREBASE_AUTH_DOMAIN` stays unchanged, provider OAuth callbacks stay on that Firebase auth domain's existing `/__/auth/handler`; changing the UI hostname does not require migrating those callbacks. The production browser key intentionally has no HTTP-referrer restriction: retain that contract. A restricted development/QA browser key needs the exact new auth origin allowlisted; do not rotate or broaden key policy as part of this extraction.
3. Prove signed-out login, existing sessions, account switching, optional scopes/spending, allow/deny, native-app return, expired/revoked sessions, errors and preview-cookie isolation with the deployed build and minted preview identities.
4. Inspect actual initial HTML and browser network assets. Record transferred JS, requests and time to useful UI against the current built PWA route under matching conditions.
5. Complete the production ingress requirement and current-head review/validation before enabling production routing.
6. Activate only the intended backend consent redirect through `OAUTH_CONSENT_URL=https://auth.heyditto.ai/oauth/consent`. For an ephemeral lane, use only that lane's exact auth hostname. Default backend routes and PWA legacy entry URLs remain available until a separate cutover proves parity.
7. Roll back by restoring the previous consent URL and keeping the previous UI deployed. Verify the running service/build separately from workflow success.

The Jira issue tracks implementation, preview hosting, migration and production acceptance separately: https://omniaura-team.atlassian.net/browse/DITTO-2294.
