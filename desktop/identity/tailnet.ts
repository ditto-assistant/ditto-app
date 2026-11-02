import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import type WebSocket from "ws"
import type { WebSocketServer } from "ws"
import {
  resolveRemotePairingTarget,
  setPairingTokenOnUrl,
} from "../transport/remote"
import { buildTailscaleHttpsBaseUrl } from "../transport/tailscale"

/**
 * Direct machine-to-machine pairing over the person's own tailnet, carried
 * forward from t3connect: a loopback endpoint published with `tailscale serve`,
 * a short-lived one-time pairing code in the URL fragment, exchanged for a
 * per-peer token that is stored encrypted and can be revoked one peer at a time.
 * Requests carry ids; a reconnect that redelivers one is answered from cache.
 */

/**
 * The `ws` module, passed in rather than imported: the Electron main bundle is
 * ESM and must not inline CommonJS `ws` (its `__dirname` shim fails the desktop
 * security audit). The app loads it from desktop/runtime/src/ws.cjs.
 */
export interface WsModule {
  WebSocket: typeof WebSocket
  WebSocketServer: typeof WebSocketServer
}

export const TAILNET_RPC_PATH = "/ditto-desktop/v1"
export const TAILNET_PAIR_PATH = "/ditto-desktop/v1/pair"
export const TAILNET_PROBE_PATH = "/.well-known/t3/environment"
/** Not 443, so enrolling never replaces an existing `tailscale serve` site. */
export const DEFAULT_TAILNET_SERVE_PORT = 47443
const PAIRING_CODE_TTL_MS = 10 * 60 * 1000
const MAX_FRAME = 64 * 1024
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const ENGINES = ["codex", "claude", "cursor", "grok"]

export const TAILNET_METHODS = [
  "desktop.status",
  "engines.status",
  "engines.update",
] as const
export type TailnetMethod = (typeof TAILNET_METHODS)[number]

export interface TailscaleControl {
  status(): Promise<{
    magicDnsName: string | null
    tailnetIpv4Addresses: readonly string[]
    httpsServeEnabled: boolean | null
  }>
  serve(localPort: number, servePort: number): Promise<void>
  serveOff(servePort: number): Promise<void>
}

/** A peer this computer may call; the token is held in the encrypted vault. */
export interface TailnetPeer {
  id: string
  label: string
  httpBaseUrl: string
  wsBaseUrl: string
  token: string
  pairedAt: string
}

/** A peer allowed to call this computer, stored only as a token hash. */
export interface TailnetGrant {
  id: string
  label: string
  tokenHash: string
  pairedAt: string
}

export interface TailnetHandlers {
  call(method: TailnetMethod, params: unknown): Promise<unknown>
}

export function validateTailnetRequest(
  request: unknown
): { id: string; method: TailnetMethod; params?: { provider: string } } | null {
  if (!request || typeof request !== "object") return null
  const { id, version, method, params } = request as Record<string, unknown>
  if (typeof id !== "string" || !UUID.test(id) || version !== 1) return null
  if (!TAILNET_METHODS.includes(method as TailnetMethod)) return null
  if (method === "engines.update") {
    if (
      !params ||
      typeof params !== "object" ||
      Object.keys(params).length !== 1 ||
      !ENGINES.includes((params as { provider?: unknown }).provider as string)
    )
      return null
    return {
      id,
      method,
      params: { provider: (params as { provider: string }).provider },
    }
  }
  if (params !== undefined) return null
  return { id, method: method as TailnetMethod }
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex")
  const right = Buffer.from(b, "hex")
  return left.length === right.length && timingSafeEqual(left, right)
}

function bearer(request: IncomingMessage): string | null {
  const header = request.headers.authorization
  return typeof header === "string" && header.startsWith("Bearer ")
    ? header.slice(7)
    : null
}

/**
 * The listening side. It binds loopback only; reachability from other machines
 * exists solely through the tailnet `serve` the person explicitly enrolled.
 */
export class TailnetEndpoint {
  private server: Server | null = null
  private sockets: WebSocketServer | null = null
  private pairingCode: { hash: string; expires: number } | null = null
  private readonly replays = new Map<
    string,
    { fingerprint: string; at: number; result: Promise<unknown> }
  >()

  constructor(
    private readonly options: {
      ws: WsModule
      handlers: TailnetHandlers
      grants(): TailnetGrant[]
      saveGrants(grants: TailnetGrant[]): void
      name: string
      version: string
      now?: () => number
    }
  ) {}

  get port(): number | null {
    const address = this.server?.address() as AddressInfo | null | undefined
    return address?.port ?? null
  }

  async listen(): Promise<number> {
    if (this.server) return this.port!
    const server = createServer((request, response) => {
      // A peer that disconnects mid-body rejects the read; answer instead of
      // letting the rejection reach the main process unhandled.
      this.onHttp(request, response).catch(() => {
        if (!response.headersSent) response.statusCode = 500
        response.end()
      })
    })
    const sockets = new this.options.ws.WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME,
    })
    server.on("upgrade", (request, socket, head) => {
      const url = new URL(request.url ?? "/", "http://loopback")
      const grant = this.grantFor(bearer(request))
      if (url.pathname !== TAILNET_RPC_PATH || !grant) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n")
        socket.destroy()
        return
      }
      sockets.handleUpgrade(request, socket, head, (client) =>
        this.onSocket(client, grant.id)
      )
    })
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", () => resolve())
    })
    this.server = server
    this.sockets = sockets
    return this.port!
  }

  async close(): Promise<void> {
    const server = this.server
    this.server = null
    this.pairingCode = null
    for (const client of this.sockets?.clients ?? []) client.terminate()
    this.sockets?.close()
    this.sockets = null
    if (server)
      await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  /** A fresh one-time code; any earlier unused code stops working. */
  issuePairingCode(): string {
    const code = randomBytes(24).toString("base64url")
    this.pairingCode = {
      hash: hashToken(code),
      expires: this.now() + PAIRING_CODE_TTL_MS,
    }
    return code
  }

  revoke(peerId: string): boolean {
    const grants = this.options.grants()
    const next = grants.filter((grant) => grant.id !== peerId)
    if (next.length === grants.length) return false
    this.options.saveGrants(next)
    for (const client of this.sockets?.clients ?? [])
      if ((client as WebSocket & { peerId?: string }).peerId === peerId)
        client.terminate()
    return true
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private grantFor(token: string | null): TailnetGrant | null {
    if (!token) return null
    const hash = hashToken(token)
    return (
      this.options.grants().find((grant) => sameHash(grant.tokenHash, hash)) ??
      null
    )
  }

  private async onHttp(
    request: IncomingMessage,
    response: import("node:http").ServerResponse
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://loopback")
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json" })
      response.end(JSON.stringify(body))
    }
    if (request.method === "GET" && url.pathname === TAILNET_PROBE_PATH)
      return send(200, { kind: "ditto-desktop", version: 1 })
    if (request.method !== "POST" || url.pathname !== TAILNET_PAIR_PATH)
      return send(404, { error: "not_found" })
    let body = ""
    for await (const chunk of request) {
      body += chunk
      if (body.length > 4096) return send(413, { error: "too_large" })
    }
    let parsed: { code?: unknown; label?: unknown }
    try {
      parsed = JSON.parse(body)
    } catch {
      return send(400, { error: "invalid_request" })
    }
    const pending = this.pairingCode
    if (
      typeof parsed.code !== "string" ||
      !pending ||
      pending.expires < this.now() ||
      !sameHash(pending.hash, hashToken(parsed.code))
    )
      return send(403, { error: "invalid_code" })
    // One-time: consume before minting so a concurrent second claim fails.
    this.pairingCode = null
    const token = randomBytes(32).toString("base64url")
    const grant: TailnetGrant = {
      id: randomUUID(),
      label:
        typeof parsed.label === "string"
          ? parsed.label.slice(0, 80)
          : "Another computer",
      tokenHash: hashToken(token),
      pairedAt: new Date(this.now()).toISOString(),
    }
    this.options.saveGrants([...this.options.grants(), grant].slice(-16))
    send(200, {
      peerId: grant.id,
      token,
      name: this.options.name,
      version: this.options.version,
    })
  }

  private onSocket(client: WebSocket, peerId: string): void {
    ;(client as WebSocket & { peerId?: string }).peerId = peerId
    let pending = 0
    client.on("message", async (bytes) => {
      if (pending >= 4) return client.close(1008, "Request limit exceeded.")
      let request: ReturnType<typeof validateTailnetRequest>
      try {
        request = validateTailnetRequest(JSON.parse(bytes.toString()))
      } catch {
        request = null
      }
      if (!request) return client.close(1008, "Invalid Desktop request.")
      pending++
      const key = `${peerId}:${request.id}`
      const fingerprint = hashToken(
        JSON.stringify([request.method, request.params ?? null])
      )
      for (const [stale, entry] of this.replays)
        if (this.now() - entry.at > 600_000) this.replays.delete(stale)
      let entry = this.replays.get(key)
      if (entry && entry.fingerprint !== fingerprint) {
        pending--
        return client.close(1008, "Request ID reused.")
      }
      if (!entry) {
        entry = {
          fingerprint,
          at: this.now(),
          result: Promise.resolve()
            .then(() => {
              // The grant may be revoked between delivery and execution.
              if (!this.options.grants().some((grant) => grant.id === peerId))
                throw new Error("Device pairing removed.")
              return this.options.handlers.call(request.method, request.params)
            })
            .then(
              (result) => ({ version: 1, id: request.id, result }),
              (error: unknown) => ({
                version: 1,
                id: request.id,
                error: String(
                  error instanceof Error ? error.message : error
                ).slice(0, 1000),
              })
            ),
        }
        if (this.replays.size >= 256) {
          pending--
          return client.close(1008, "Request limit exceeded.")
        }
        this.replays.set(key, entry)
      }
      try {
        const response = await entry.result
        if (client.readyState === this.options.ws.WebSocket.OPEN)
          client.send(JSON.stringify(response))
      } finally {
        pending--
      }
    })
  }
}

/** Builds the URL another machine pastes to pair; the code is only in the fragment. */
export function buildTailnetPairingUrl(input: {
  magicDnsName: string
  servePort: number
  code: string
}): string {
  return setPairingTokenOnUrl(
    new URL(
      buildTailscaleHttpsBaseUrl({
        magicDnsName: input.magicDnsName,
        servePort: input.servePort,
      })
    ),
    input.code
  ).toString()
}

/** Accepts only HTTPS MagicDNS hosts (or loopback when a test explicitly allows it). */
export function parseTailnetPairingUrl(
  pairingUrl: string,
  { allowLoopback = false }: { allowLoopback?: boolean } = {}
): { credential: string; httpBaseUrl: string; wsBaseUrl: string } {
  const target = resolveRemotePairingTarget({ pairingUrl })
  const url = new URL(target.httpBaseUrl)
  const loopback =
    allowLoopback &&
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost")
  if (
    !loopback &&
    (url.protocol !== "https:" || !url.hostname.endsWith(".ts.net"))
  )
    throw new Error(
      "Paste a pairing link from another computer on your tailnet."
    )
  return target
}

export async function claimTailnetPairing(
  pairingUrl: string,
  label: string,
  {
    fetchImpl = fetch,
    allowLoopback = false,
  }: { fetchImpl?: typeof fetch; allowLoopback?: boolean } = {}
): Promise<Omit<TailnetPeer, "pairedAt"> & { name: string }> {
  const target = parseTailnetPairingUrl(pairingUrl, { allowLoopback })
  const response = await fetchImpl(
    new URL(TAILNET_PAIR_PATH, target.httpBaseUrl),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: target.credential, label }),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    }
  )
  if (!response.ok)
    throw new Error(
      response.status === 403
        ? "That pairing link expired or was already used. Make a new one."
        : `The other computer refused pairing (HTTP ${response.status}).`
    )
  const data = (await response.json()) as Record<string, unknown>
  if (
    typeof data.peerId !== "string" ||
    !UUID.test(data.peerId) ||
    typeof data.token !== "string" ||
    data.token.length < 32
  )
    throw new Error("The other computer returned an invalid pairing.")
  return {
    id: data.peerId,
    token: data.token,
    label: typeof data.name === "string" ? data.name.slice(0, 80) : "Computer",
    name: typeof data.name === "string" ? data.name.slice(0, 80) : "Computer",
    httpBaseUrl: target.httpBaseUrl,
    wsBaseUrl: target.wsBaseUrl,
  }
}

export async function probeTailnetPeer(
  peer: Pick<TailnetPeer, "httpBaseUrl">,
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  try {
    const response = await fetchImpl(
      new URL(TAILNET_PROBE_PATH, peer.httpBaseUrl),
      {
        signal: AbortSignal.timeout(2_500),
        redirect: "error",
      }
    )
    return response.ok
  } catch {
    return false
  }
}

export function callTailnetPeer(
  peer: TailnetPeer,
  method: TailnetMethod,
  params: unknown,
  {
    id = randomUUID(),
    timeoutMs = method === "engines.update" ? 330_000 : 30_000,
    ws,
  }: { id?: string; timeoutMs?: number; ws: WsModule }
): Promise<unknown> {
  const request = validateTailnetRequest({
    version: 1,
    id,
    method,
    ...(params === undefined ? {} : { params }),
  })
  if (!request) return Promise.reject(new Error("Unsupported Desktop request."))
  return new Promise((resolve, reject) => {
    const client = new ws.WebSocket(new URL(TAILNET_RPC_PATH, peer.wsBaseUrl), {
      headers: { Authorization: `Bearer ${peer.token}` },
      maxPayload: MAX_FRAME,
      handshakeTimeout: 15_000,
    })
    let settled = false
    const finish = (error: Error | null, result?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      client.close()
      if (error) reject(error)
      else resolve(result)
    }
    const timer = setTimeout(
      () => finish(new Error("The other computer did not respond.")),
      timeoutMs
    )
    client.on("open", () =>
      client.send(JSON.stringify({ version: 1, ...request }))
    )
    client.on("message", (bytes) => {
      try {
        const frame = JSON.parse(bytes.toString())
        if (frame.id !== id || frame.version !== 1) return
        finish(
          frame.error ? new Error(String(frame.error)) : null,
          frame.result
        )
      } catch {
        finish(new Error("The other computer returned an invalid response."))
      }
    })
    client.on("unexpected-response", (_request, response) =>
      finish(
        new Error(
          response.statusCode === 401
            ? "This pairing was removed on the other computer."
            : `Could not reach the other computer (HTTP ${response.statusCode}).`
        )
      )
    )
    client.on("error", () =>
      finish(new Error("Could not reach the other computer on your tailnet."))
    )
    client.on("close", () =>
      finish(new Error("The other computer disconnected before answering."))
    )
  })
}
