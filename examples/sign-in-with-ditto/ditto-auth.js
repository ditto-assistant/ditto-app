// ditto-auth — a tiny "Sign in with Ditto" client SDK (toy, will grow into a
// real package). Framework-agnostic, zero-dependency ES module. Implements the
// OpenID Connect Authorization Code flow with PKCE and a Google-style popup,
// with ergonomics modeled on the Firebase Auth SDK:
//
//   import { createDittoAuth } from "./ditto-auth.js"
//   const auth = createDittoAuth({ issuer, clientId })
//   await auth.handleRedirect()                 // call once on every page load
//   const result = await auth.signInWithPopup() // { idToken, accessToken, claims, userInfo }
//
// Security note: this SDK DECODES the id_token for convenience but does not
// verify its signature — a real backend must verify the JWT against the issuer
// JWKS (iss/aud/exp/nonce) before trusting it. Treat the id_token as identity
// only; never send it to an API as a bearer (use the access_token + scopes).

const MESSAGE_TYPE = "ditto-auth:result"

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
const randUrl = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)))
async function s256(verifier) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier)
  )
  return b64url(digest)
}
function decodeJwt(jwt) {
  const part = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
  return JSON.parse(decodeURIComponent(escape(atob(part))))
}
async function fetchMeta(url) {
  const res = await fetch(url)
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  try {
    return JSON.parse(text)
  } catch {
    // A landing page / SPA fallback returns HTML, not JSON.
    throw new Error(`non-JSON from ${url} (got: ${text.slice(0, 24)}…)`)
  }
}

export class DittoAuth {
  /**
   * @param {object} opts
   * @param {string} opts.issuer       Ditto API base URL, e.g. https://staging-api.heyditto.ai
   * @param {string} [opts.clientId]   OAuth client id (omit + call registerClient to create one)
   * @param {string} [opts.redirectUri] defaults to the current page URL
   * @param {string} [opts.scope]      defaults to "openid email profile"
   * @param {(msg:string)=>void} [opts.onStatus] optional progress callback
   */
  constructor(opts) {
    if (!opts || !opts.issuer) throw new Error("DittoAuth: issuer is required")
    this.issuer = opts.issuer.replace(/\/$/, "")
    this.clientId = opts.clientId || ""
    this.redirectUri = opts.redirectUri || location.origin + location.pathname
    this.scope = opts.scope || "openid email profile"
    this.onStatus = opts.onStatus || (() => {})
    this._meta = null
    this._storeKey = "ditto-auth:pkce"
  }

  /** OIDC discovery, falling back to the OAuth2 metadata (same endpoints). */
  async discover() {
    if (this._meta) return this._meta
    try {
      this._meta = await fetchMeta(
        this.issuer + "/.well-known/openid-configuration"
      )
    } catch {
      this._meta = await fetchMeta(
        this.issuer + "/.well-known/oauth-authorization-server"
      )
    }
    return this._meta
  }

  /** Dynamic Client Registration — creates a public PKCE client. */
  async registerClient({
    clientName = "ditto-auth client",
    redirectUris,
  } = {}) {
    const res = await fetch(this.issuer + "/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: clientName,
        redirect_uris: redirectUris || [this.redirectUri],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: this.scope,
      }),
    })
    const body = await res.json().catch(() => ({}))
    if (!res.ok)
      throw new Error(
        body.error_description || body.error || `HTTP ${res.status}`
      )
    this.clientId = body.client_id
    return body
  }

  /**
   * Open Ditto in a centered popup and resolve with the signed-in result.
   * Rejects if the user closes the popup or it times out.
   * @returns {Promise<{idToken:string, accessToken?:string, claims:object, userInfo?:object, scope?:string}>}
   */
  async signInWithPopup({ timeoutMs = 300000 } = {}) {
    if (!this.clientId)
      throw new Error("DittoAuth: clientId is not set (register or pass one)")
    const url = await this._authorizeUrl()
    const w = 480,
      h = 720
    const left = window.screenX + (window.outerWidth - w) / 2
    const top = window.screenY + (window.outerHeight - h) / 2
    const popup = window.open(
      url,
      "ditto-signin",
      `width=${w},height=${h},left=${left},top=${top}`
    )
    if (!popup)
      throw new Error(
        "popup blocked — allow popups, or use signInWithRedirect()"
      )
    this.onStatus("Waiting for you to sign in to Ditto…")

    return await new Promise((resolve, reject) => {
      let done = false
      const cleanup = () => {
        window.removeEventListener("message", onMessage)
        clearInterval(closedTimer)
        clearTimeout(timer)
      }
      const onMessage = async (e) => {
        if (e.origin !== location.origin || e.data?.type !== MESSAGE_TYPE)
          return
        if (done) return
        done = true
        cleanup()
        try {
          if (e.data.error) throw new Error(e.data.error)
          resolve(await this._exchange(e.data.code, e.data.state))
        } catch (err) {
          reject(err)
        }
      }
      const closedTimer = setInterval(() => {
        if (popup.closed && !done) {
          done = true
          cleanup()
          reject(new Error("sign-in cancelled (popup closed)"))
        }
      }, 500)
      const timer = setTimeout(() => {
        if (!done) {
          done = true
          cleanup()
          try {
            popup.close()
          } catch {}
          reject(new Error("sign-in timed out"))
        }
      }, timeoutMs)
      window.addEventListener("message", onMessage)
    })
  }

  /** Same-tab redirect (fallback when popups are unavailable). */
  async signInWithRedirect() {
    if (!this.clientId) throw new Error("DittoAuth: clientId is not set")
    location.href = await this._authorizeUrl()
  }

  /**
   * Call once on every page load. When this page is the popup landing on the
   * redirect URI, it forwards the code to the opener and closes (returns null).
   * For a same-tab redirect it completes the exchange and returns the result.
   * Otherwise returns null.
   */
  async handleRedirect() {
    const params = new URLSearchParams(location.search)
    const code = params.get("code")
    const error = params.get("error")
    if (!code && !error) return null

    if (window.opener && window.opener !== window) {
      window.opener.postMessage(
        { type: MESSAGE_TYPE, code, state: params.get("state"), error },
        location.origin
      )
      window.close()
      return null
    }
    // Same-tab fallback: strip the query and complete here.
    history.replaceState({}, "", this.redirectUri)
    if (error) throw new Error(error)
    return await this._exchange(code, params.get("state"))
  }

  async getUserInfo(accessToken) {
    const cfg = await this.discover()
    if (!cfg.userinfo_endpoint) return null
    const res = await fetch(cfg.userinfo_endpoint, {
      headers: { Authorization: "Bearer " + accessToken },
    })
    return res.ok ? res.json() : { error: "HTTP " + res.status }
  }

  // ----- internals ---------------------------------------------------------
  async _authorizeUrl() {
    this.onStatus("Opening Ditto…")
    const cfg = await this.discover()
    const verifier = randUrl(64)
    const state = randUrl()
    const nonce = randUrl()
    // The verifier/state/nonce stay in THIS window; the popup only ever carries
    // the authorization code back, so a compromised redirect can't complete PKCE.
    sessionStorage.setItem(
      this._storeKey,
      JSON.stringify({ verifier, state, nonce })
    )
    const u = new URL(cfg.authorization_endpoint)
    u.search = new URLSearchParams({
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      scope: this.scope,
      state,
      nonce,
      code_challenge: await s256(verifier),
      code_challenge_method: "S256",
    }).toString()
    return u.toString()
  }

  async _exchange(code, state) {
    const saved = JSON.parse(sessionStorage.getItem(this._storeKey) || "null")
    if (!saved) throw new Error("missing PKCE state — start sign-in again")
    if (state !== saved.state) throw new Error("state mismatch (possible CSRF)")
    sessionStorage.removeItem(this._storeKey)
    this.onStatus("Exchanging authorization code…")
    const cfg = await this.discover()
    const res = await fetch(cfg.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: saved.verifier,
        client_id: this.clientId,
        redirect_uri: this.redirectUri,
      }),
    })
    const tok = await res.json().catch(() => ({}))
    if (!res.ok)
      throw new Error(
        tok.error_description || tok.error || `HTTP ${res.status}`
      )
    if (!tok.id_token)
      throw new Error("no id_token (the issuer may not have OIDC enabled)")
    const claims = decodeJwt(tok.id_token)
    if (claims.nonce !== saved.nonce)
      throw new Error("nonce mismatch — possible token replay")
    const userInfo = tok.access_token
      ? await this.getUserInfo(tok.access_token).catch(() => null)
      : null
    return {
      idToken: tok.id_token,
      accessToken: tok.access_token,
      scope: tok.scope,
      claims,
      userInfo,
    }
  }
}

export function createDittoAuth(opts) {
  return new DittoAuth(opts)
}
