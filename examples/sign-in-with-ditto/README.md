# Sign in with Ditto — example + toy SDK

A tiny, zero-dependency **"Sign in with Ditto"** client. It has two parts:

- **`ditto-auth.js`** — a toy client SDK (will grow into a real package) that
  wraps the **OpenID Connect Authorization Code + PKCE** flow with a
  **Google-style popup**, modeled on the Firebase Auth SDK:

  ```js
  import { createDittoAuth } from "./ditto-auth.js"
  const auth = createDittoAuth({ issuer, clientId })
  await auth.handleRedirect() // call once on load (handles the popup landing)
  const { idToken, accessToken, claims, userInfo } =
    await auth.signInWithPopup()
  ```

- **`index.html`** — a minimal page that consumes the SDK and shows the result.

## Run it

It's static — serve the folder over http (OAuth redirect URIs can't be
`file://`):

```bash
cd ditto-app/examples/sign-in-with-ditto
python3 -m http.server 8765
# open http://localhost:8765
```

Then:

1. **Issuer** — `https://staging-api.heyditto.ai` (full OIDC deployed today) or
   `https://api.heyditto.ai`.
2. **Register a client (DCR)** — creates a public client whose redirect URI is
   this page. (Or paste an existing `client_id` / your `app_id`.) The redirect
   URI must match later, so keep the same host/port.
3. **Sign in with Ditto** — a **popup** opens Ditto's consent page; you log into
   Ditto and approve the scopes (`openid email profile`). The popup posts the
   authorization `code` back, the SDK exchanges it (PKCE) in the main window,
   and the page renders the `id_token` claims + `/userinfo`.

> The popup loads Ditto's own consent page (`<issuer-frontend>/oauth/consent`) —
> that's where the **end user** authenticates to Ditto. The backend points there
> via `frontendConsentURL` (default `app.heyditto.ai/oauth/consent`, overridable
> with the `OAUTH_CONSENT_URL` env). You must be able to sign into Ditto for the
> issuer you picked (staging issuer → staging account).

## What it demonstrates

- **Discovery** via `/.well-known/openid-configuration`.
- **PKCE (S256)** — a fresh `code_verifier`/`code_challenge` per sign-in;
  mandatory on the Ditto server.
- **CSRF `state`** and **replay `nonce`** — generated, stored until the
  callback, and verified (`state` match, `nonce` echoed in the `id_token`).
- **Code → token exchange** at the `token_endpoint`.
- **id_token ≠ access token** (security demo): the "Send id*token to /mcp"
  button proves an identity token is **rejected** by the Ditto API/MCP resource
  server (HTTP 401/403). An id_token authenticates \_who you are*; only an access
  token with the right scope may call the API.

## Token model (what your backend should do)

- Use the **`id_token`** only to establish identity — verify its signature
  against the JWKS (`/.well-known/jwks.json`), and check `iss`, `aud`
  (= your `client_id`), `exp`, and `nonce`.
- Never send the `id_token` to an API as a bearer credential. If you need to
  call Ditto APIs on the user's behalf, request an API scope (e.g. `mcp:read`)
  and use the **`access_token`**.
- This page is intentionally minimal and verifies the `id_token` only by
  decoding it (plus the `nonce`); a real backend must verify the **signature**
  and standard claims before trusting it.
