import { randomBytes, timingSafeEqual } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http"
import type { AddressInfo } from "node:net"
import {
  BROWSER_SIGN_IN_PROVIDERS,
  type BrowserSignInProvider,
} from "./browserSignInProviders"

/**
 * Social sign-in for the desktop app runs in the person's default browser,
 * where their Google, Apple, GitHub, X or Microsoft session already lives, instead of an
 * embedded Electron window that starts with no cookies.
 *
 * The app opens `<app origin>/oauth/desktop-sign-in?provider=…&port=…&state=…&code=…`.
 * The `/oauth/` path is one every shipped service worker leaves to the
 * network, so a browser holding an older cached build still gets this page.
 * After the person confirms the pairing code the app is showing, the page
 * signs in with a popup and form-POSTs the serialized Firebase OAuth
 * credential to this loopback listener, which only accepts one request
 * carrying the matching one-time state. The renderer then rebuilds the
 * credential and exchanges it with Firebase.
 */

export const DESKTOP_SIGN_IN_PATH = "/oauth/desktop-sign-in"
export const DESKTOP_AUTH_SIGN_IN_PATH = "/desktop-sign-in"
const CALLBACK_PATH = "/callback"
const MAX_BODY_BYTES = 64 * 1024
const MAX_FIELD_LENGTH = 16 * 1024
export const BROWSER_SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000
export const PAIRING_CODE_PATTERN = /^\d{6}$/

export { BROWSER_SIGN_IN_PROVIDERS, type BrowserSignInProvider }

export function isBrowserSignInProvider(
  value: unknown
): value is BrowserSignInProvider {
  return (
    typeof value === "string" && Object.hasOwn(BROWSER_SIGN_IN_PROVIDERS, value)
  )
}

export type BrowserSignInResult =
  | {
      ok: true
      /** `OAuthCredential.toJSON()` output, for `OAuthCredential.fromJSON`. */
      credential: string
    }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

export type BrowserSignInOptions = {
  /** Origin of the hosted app the desktop window loads. */
  appOrigin: string
  provider: BrowserSignInProvider
  /**
   * Six digits the app shows next to its sign-in button. The browser page
   * shows the same digits and only starts sign-in after the person confirms
   * them, so a link the app did not open cannot quietly collect a credential
   * for some other local listener.
   */
  pairingCode: string
  openExternal(url: string): Promise<void>
  timeoutMs?: number
  /** Overridable for tests. */
  createState?: () => string
}

export type BrowserSignInHandle = {
  result: Promise<BrowserSignInResult>
  cancel(): void
}

const DONE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Signed in to Ditto</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#0b1220;color:#e6edf7}main{text-align:center;padding:24px}</style>
</head><body><main><h1>You're signed in</h1><p>Return to the Ditto app. You can close this tab.</p></main></body></html>`

function sameSecret(expected: string, actual: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readBody(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on("data", (chunk: Buffer) => {
      size += chunk.length
      // Keep draining so the 413 below still reaches the browser.
      if (size > MAX_BODY_BYTES) {
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    request.on("error", () => resolve(null))
  })
}

/**
 * Accepts only a serialized credential for the provider this sign-in asked
 * for, so a page cannot hand back a different provider's account.
 */
function readCredential(
  form: URLSearchParams,
  provider: BrowserSignInProvider
): string | null {
  const raw = form.get("credential")
  if (!raw || raw.length > MAX_FIELD_LENGTH) return null
  try {
    const parsed = JSON.parse(raw) as { providerId?: unknown }
    if (parsed?.providerId !== BROWSER_SIGN_IN_PROVIDERS[provider]) return null
  } catch {
    return null
  }
  return raw
}

function reply(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type":
      status === 200 ? "text/html; charset=utf-8" : "text/plain; charset=utf-8",
    "Referrer-Policy": "no-referrer",
  })
  response.end(body)
}

export function buildSignInURL(
  appOrigin: string,
  provider: BrowserSignInProvider,
  port: number,
  state: string,
  pairingCode: string
): string {
  const url = new URL(DESKTOP_SIGN_IN_PATH, appOrigin)
  url.searchParams.set("provider", provider)
  url.searchParams.set("port", String(port))
  url.searchParams.set("state", state)
  url.searchParams.set("code", pairingCode)
  return url.toString()
}

export function startBrowserSignIn(
  options: BrowserSignInOptions
): BrowserSignInHandle {
  const state = options.createState?.() ?? randomBytes(32).toString("base64url")
  const appOrigin = new URL(options.appOrigin).origin
  if (!isBrowserSignInProvider(options.provider)) {
    throw new Error("Unsupported sign-in provider.")
  }
  if (!PAIRING_CODE_PATTERN.test(options.pairingCode)) {
    throw new Error("Sign-in needs a six-digit pairing code.")
  }
  let settle: (result: BrowserSignInResult) => void = () => undefined
  let settled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let server: Server | undefined
  let claimed = false

  const result = new Promise<BrowserSignInResult>((resolve) => {
    settle = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      server?.close()
      server?.closeAllConnections()
      resolve(value)
    }
  })

  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (request.method !== "POST" || url.pathname !== CALLBACK_PATH) {
      reply(response, 404, "Not found")
      return
    }
    // The one-time state below is what authenticates the request. Chrome sends
    // `Origin: null` for this https-to-http form POST, so a named origin is
    // only used to turn away other sites.
    const origin = request.headers.origin
    if (origin !== appOrigin && origin !== "null") {
      reply(response, 403, "Forbidden")
      return
    }
    const body = await readBody(request)
    if (body === null) {
      reply(response, 413, "Request too large")
      return
    }
    const form = new URLSearchParams(body)
    if (!sameSecret(state, form.get("state") ?? "")) {
      reply(response, 403, "This sign-in link has expired. Try again in Ditto.")
      return
    }
    if (settled || claimed) {
      reply(response, 409, "This sign-in has already finished.")
      return
    }
    claimed = true
    const credential = readCredential(form, options.provider)
    // Settle (which closes the listener) only once the page has been written.
    // A browser that disconnects mid-response emits close without finish.
    if (!credential) {
      const fail = () => settle({ ok: false, code: "failed" })
      response.once("finish", fail).once("close", fail)
      reply(response, 400, "The sign-in did not return a credential.")
      // close fired before the listeners existed; settle() ignores repeats.
      if (response.destroyed) fail()
      return
    }
    const succeed = () => settle({ ok: true, credential })
    response.once("finish", succeed).once("close", succeed)
    reply(response, 200, DONE_PAGE)
    if (response.destroyed) succeed()
  })

  server.on("error", () => settle({ ok: false, code: "failed" }))
  server.listen(0, "127.0.0.1", () => {
    if (settled) return
    const { port } = server!.address() as AddressInfo
    timer = setTimeout(
      () => settle({ ok: false, code: "timeout" }),
      options.timeoutMs ?? BROWSER_SIGN_IN_TIMEOUT_MS
    )
    options
      .openExternal(
        buildSignInURL(
          appOrigin,
          options.provider,
          port,
          state,
          options.pairingCode
        )
      )
      .catch(() => settle({ ok: false, code: "failed" }))
  })

  return {
    result,
    cancel: () => settle({ ok: false, code: "cancelled" }),
  }
}

export type DittoAuthSignInResult =
  | { ok: true; customToken: string }
  | { ok: false; code: "cancelled" | "timeout" | "failed" }

export type DittoAuthSignInOptions = {
  /** Origin of auth.heyditto.ai (or staging/preview/local equivalent). */
  authOrigin: string
  pairingCode: string
  openExternal(url: string): Promise<void>
  timeoutMs?: number
  /** Overridable for tests. */
  createState?: () => string
}

export type DittoAuthSignInHandle = {
  result: Promise<DittoAuthSignInResult>
  cancel(): void
}

const PREVIEW_APP_HOST = /^(pr|be|br)-([1-9][0-9]*)-app\.heyditto\.ai$/
const DEFAULT_HOSTED_APP_ORIGIN = "https://assistant.heyditto.ai"

/**
 * Resolves an HTTP(S) Ditto app origin that the system browser can open for
 * the legacy social sign-in handoff (`/oauth/desktop-sign-in`). Packaged
 * builds run the renderer on the local `ditto-desktop://app` scheme, which the
 * external browser cannot open directly, so they map to the hosted web origin
 * for their release channel.
 */
export function resolveDesktopHostedAppOrigin(
  appOrigin: string,
  releaseChannel?: string
): string {
  try {
    const parsed = new URL(appOrigin)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.origin
    }
  } catch {
    // Fall through to release-channel hosted origin.
  }

  switch (releaseChannel?.trim().toLowerCase()) {
    case "staging":
      return "https://staging-app.heyditto.ai"
    case "dev":
      return "https://ditto-app-dev.web.app"
    default:
      return DEFAULT_HOSTED_APP_ORIGIN
  }
}

/**
 * Resolves the canonical auth.heyditto.ai origin for a desktop app origin so
 * Desktop sign-in always routes through the single hosted Ditto auth surface
 * rather than duplicating OAuth providers in Electron.
 */
export function resolveDesktopAuthOrigin(
  appOrigin: string,
  envOverride?: string,
  releaseChannel?: string
): string {
  if (envOverride) {
    try {
      const parsed = new URL(envOverride)
      const isHttpsDitto =
        parsed.protocol === "https:" &&
        (parsed.hostname === "auth.heyditto.ai" ||
          parsed.hostname === "staging-auth.heyditto.ai" ||
          /^(pr|be|br)-[1-9][0-9]*-auth\.heyditto\.ai$/.test(parsed.hostname))
      const isLoopback =
        parsed.protocol === "http:" &&
        (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
      if (isHttpsDitto || isLoopback) return parsed.origin
    } catch {
      // Ignore malformed override and fall back to derived origin.
    }
  }
  const parsed = new URL(appOrigin)
  if (
    parsed.hostname === "staging-app.heyditto.ai" ||
    releaseChannel?.trim().toLowerCase() === "staging"
  ) {
    return "https://staging-auth.heyditto.ai"
  }
  const preview = PREVIEW_APP_HOST.exec(parsed.hostname)
  if (preview) {
    return `https://${preview[1]}-${preview[2]}-auth.heyditto.ai`
  }
  return "https://auth.heyditto.ai"
}

export function buildDittoAuthSignInURL(
  authOrigin: string,
  port: number,
  state: string,
  pairingCode: string
): string {
  const url = new URL(DESKTOP_AUTH_SIGN_IN_PATH, authOrigin)
  url.searchParams.set("port", String(port))
  url.searchParams.set("state", state)
  url.searchParams.set("code", pairingCode)
  return url.toString()
}

function readCustomToken(form: URLSearchParams): string | null {
  const token = form.get("customToken")
  if (!token || token.length > MAX_FIELD_LENGTH || /\s/.test(token)) return null
  return token
}

/**
 * Single-button "Sign in with Ditto" browser handoff via auth.heyditto.ai.
 * Opens the person's default browser to `<authOrigin>/desktop-sign-in`,
 * verifies the pairing code on auth.heyditto.ai, and receives a one-time
 * Firebase custom token on this loopback callback.
 */
export function startDittoAuthSignIn(
  options: DittoAuthSignInOptions
): DittoAuthSignInHandle {
  const state = options.createState?.() ?? randomBytes(32).toString("base64url")
  const authOrigin = new URL(options.authOrigin).origin
  if (!PAIRING_CODE_PATTERN.test(options.pairingCode)) {
    throw new Error("Sign-in needs a six-digit pairing code.")
  }
  let settle: (result: DittoAuthSignInResult) => void = () => undefined
  let settled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let server: Server | undefined
  let claimed = false

  const result = new Promise<DittoAuthSignInResult>((resolve) => {
    settle = (value) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      server?.close()
      server?.closeAllConnections()
      resolve(value)
    }
  })

  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (request.method !== "POST" || url.pathname !== CALLBACK_PATH) {
      reply(response, 404, "Not found")
      return
    }
    const origin = request.headers.origin
    if (origin !== authOrigin && origin !== "null") {
      reply(response, 403, "Forbidden")
      return
    }
    const body = await readBody(request)
    if (body === null) {
      reply(response, 413, "Request too large")
      return
    }
    const form = new URLSearchParams(body)
    if (!sameSecret(state, form.get("state") ?? "")) {
      reply(response, 403, "This sign-in link has expired. Try again in Ditto.")
      return
    }
    if (settled || claimed) {
      reply(response, 409, "This sign-in has already finished.")
      return
    }
    claimed = true
    const customToken = readCustomToken(form)
    if (!customToken) {
      const fail = () => settle({ ok: false, code: "failed" })
      response.once("finish", fail).once("close", fail)
      reply(response, 400, "The sign-in did not return a session token.")
      if (response.destroyed) fail()
      return
    }
    const succeed = () => settle({ ok: true, customToken })
    response.once("finish", succeed).once("close", succeed)
    reply(response, 200, DONE_PAGE)
    if (response.destroyed) succeed()
  })

  server.on("error", () => settle({ ok: false, code: "failed" }))
  server.listen(0, "127.0.0.1", () => {
    if (settled) return
    const { port } = server!.address() as AddressInfo
    timer = setTimeout(
      () => settle({ ok: false, code: "timeout" }),
      options.timeoutMs ?? BROWSER_SIGN_IN_TIMEOUT_MS
    )
    options
      .openExternal(
        buildDittoAuthSignInURL(authOrigin, port, state, options.pairingCode)
      )
      .catch(() => settle({ ok: false, code: "failed" }))
  })

  return {
    result,
    cancel: () => settle({ ok: false, code: "cancelled" }),
  }
}
