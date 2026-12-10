import http from "node:http"
import type { AddressInfo } from "node:net"

/**
 * MCP OAuth loopback relay (backend docs/mcp-oauth-loopback-relay.md).
 *
 * Some MCP authorization servers accept only allowlisted web callbacks plus
 * loopback ones (RFC 8252). When Ditto's backend chooses loopback for a flow
 * (Backroom flags, per connector), the authorization server sends the browser
 * to http://127.0.0.1:<port>/callback. This one-shot listener answers that
 * request with a redirect to Ditto's normal callback, carrying the
 * authorization response unchanged. It relays only a /callback whose `state`
 * is the one the renderer armed it with (expectOAuthLoopbackState) once the
 * backend answered; anything else gets a 404 and the relay keeps waiting, so
 * a forged local request cannot use it up. The backend still validates the state and
 * issuer and exchanges the code; this process never reads the code.
 */

/** The port the backend expects a listening client to try first. */
export const OAUTH_LOOPBACK_DEFAULT_PORT = 53682

/** How long a relay waits for the browser before giving up. */
export const OAUTH_LOOPBACK_TIMEOUT_MS = 10 * 60 * 1000

const MCP_OAUTH_CALLBACK_PATH = "/api/v2/mcp/oauth/callback"

export type OAuthLoopbackStartResult =
  | { ok: true; port: number }
  | { ok: false; error: string }

/**
 * Accepts only an API origin: https, or http on a loopback host for local
 * development. No credentials, path, query or fragment.
 */
export function oauthLoopbackAPIBase(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return undefined
  }
  const loopbackHost = ["localhost", "127.0.0.1", "[::1]"].includes(
    url.hostname
  )
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopbackHost))
    return undefined
  if (url.username || url.password || url.search || url.hash) return undefined
  if (url.pathname !== "/" && url.pathname !== "") return undefined
  return url.origin
}

/** The address the relay redirects a /callback request to. */
export function oauthLoopbackLocation(
  apiOrigin: string,
  rawQuery: string
): string {
  return `${apiOrigin}${MCP_OAUTH_CALLBACK_PATH}${rawQuery ? `?${rawQuery}` : ""}`
}

interface Relay {
  server: http.Server
  timer: NodeJS.Timeout
  onStop?: () => void
  /** The flow's OAuth state; until set, every /callback is refused. */
  expectedState?: string
}

const MAX_STATE_LENGTH = 512

const relays = new Map<number, Relay>()

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("listening", onListening)
      reject(err)
    }
    const onListening = () => {
      server.off("error", onError)
      const bound = (server.address() as AddressInfo).port
      // A listening server with no error listener crashes the process on a
      // later socket error; stop the relay instead.
      server.on("error", () => stopOAuthLoopback(bound))
      resolve(bound)
    }
    server.once("error", onError)
    server.once("listening", onListening)
    server.listen(port, "127.0.0.1")
  })
}

/** Stops the relay on port, if one is running. */
export function stopOAuthLoopback(port: unknown): void {
  if (typeof port !== "number") return
  const relay = relays.get(port)
  if (!relay) return
  relays.delete(port)
  clearTimeout(relay.timer)
  relay.server.close(() => relay.onStop?.())
  relay.server.closeAllConnections()
}

/**
 * Arms the relay on port with the flow's OAuth state, taken from the
 * authorization URL the backend returned. Returns whether a relay took it.
 */
export function expectOAuthLoopbackState(
  port: unknown,
  state: unknown
): boolean {
  if (typeof port !== "number" || typeof state !== "string") return false
  if (!state || state.length > MAX_STATE_LENGTH) return false
  const relay = relays.get(port)
  if (!relay) return false
  relay.expectedState = state
  return true
}

/**
 * Starts a one-shot relay on 127.0.0.1: the default port when it is free, any
 * free port otherwise. It stops after relaying one /callback or after the
 * timeout.
 */
export async function startOAuthLoopback(
  apiBase: unknown,
  options: {
    preferredPort?: number
    timeoutMs?: number
    /** Called once the listener has closed. */
    onStop?: () => void
  } = {}
): Promise<OAuthLoopbackStartResult> {
  const apiOrigin = oauthLoopbackAPIBase(apiBase)
  if (!apiOrigin) return { ok: false, error: "Invalid API base" }
  let port = 0
  const server = http.createServer((req, res) => {
    let url: URL
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1")
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
      res.end("Bad request")
      return
    }
    const expected = relays.get(port)?.expectedState
    if (
      req.method !== "GET" ||
      url.pathname !== "/callback" ||
      !expected ||
      url.searchParams.get("state") !== expected
    ) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
      res.end("Not found")
      return
    }
    const rawQuery = (req.url ?? "").split("?").slice(1).join("?")
    res.writeHead(302, {
      Location: oauthLoopbackLocation(apiOrigin, rawQuery),
      "Cache-Control": "no-store",
      Connection: "close",
    })
    res.end(() => stopOAuthLoopback(port))
  })
  try {
    port = await listen(
      server,
      options.preferredPort ?? OAUTH_LOOPBACK_DEFAULT_PORT
    )
  } catch {
    try {
      port = await listen(server, 0)
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "listen failed",
      }
    }
  }
  const timer = setTimeout(
    () => stopOAuthLoopback(port),
    options.timeoutMs ?? OAUTH_LOOPBACK_TIMEOUT_MS
  )
  timer.unref?.()
  relays.set(port, { server, timer, onStop: options.onStop })
  return { ok: true, port }
}
