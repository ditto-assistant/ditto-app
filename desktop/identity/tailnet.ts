import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto"
import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
} from "node:fs"
import { createServer, type IncomingMessage, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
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
export const TAILNET_UPLOAD_PATH = "/ditto-desktop/v1/uploads"
export const TAILNET_PROBE_PATH = "/.well-known/t3/environment"
/** Not 443, so enrolling never replaces an existing `tailscale serve` site. */
export const DEFAULT_TAILNET_SERVE_PORT = 47443
/** Maximum streamed attachment/video upload size over a paired tailnet link. */
export const MAX_TAILNET_UPLOAD_BYTES = 250 * 1024 * 1024
const PAIRING_CODE_TTL_MS = 10 * 60 * 1000
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000
const MAX_UPLOADS_PER_PEER = 32
const MAX_FRAME = 64 * 1024
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const SHA256_HEX = /^[a-f0-9]{64}$/i
const MIME_TYPE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/i
const ENGINES = ["codex", "claude", "cursor", "grok"]
const TASK_ENGINES = ["local", "t3", "claude", "codex"] as const

export const TAILNET_METHODS = [
  "desktop.status",
  "engines.status",
  "engines.update",
  "tasks.dispatch",
  "tasks.status",
  "tasks.cancel",
] as const
export type TailnetMethod = (typeof TAILNET_METHODS)[number]

export interface TailnetUploadRecord {
  uploadId: string
  peerId: string
  bytes: number
  sha256: string
  mimeType: string
  filePath: string
  createdAt: number
}

export interface TailnetCallContext {
  peerId: string
  resolveUpload(uploadId: string): TailnetUploadRecord | null
  /** Pins an upload against TTL expiry while an active remote task uses it. */
  leaseUpload(uploadId: string): void
  /** Releases one task's lease on an upload, deleting it once unreferenced. */
  releaseUpload(uploadId: string): void
}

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
  call(
    method: TailnetMethod,
    params: unknown,
    context?: TailnetCallContext
  ): Promise<unknown>
}

export type TailnetDispatchParams = {
  prompt: string
  title?: string
  engine?: (typeof TASK_ENGINES)[number]
  uploadIds?: string[]
}

export function validateTailnetRequest(request: unknown): {
  id: string
  method: TailnetMethod
  params?: { provider: string } | TailnetDispatchParams | { taskId: string }
} | null {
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
  if (method === "tasks.dispatch") {
    if (!params || typeof params !== "object" || Array.isArray(params))
      return null
    const raw = params as Record<string, unknown>
    const allowedKeys = new Set(["prompt", "title", "engine", "uploadIds"])
    for (const key of Object.keys(raw)) {
      if (!allowedKeys.has(key)) return null
    }
    if (
      typeof raw.prompt !== "string" ||
      !raw.prompt.trim() ||
      raw.prompt.length > 32_000 ||
      raw.prompt.includes("\0")
    )
      return null
    // Preserve leading/trailing whitespace (e.g. indented code snippets).
    const out: TailnetDispatchParams = { prompt: raw.prompt }
    if (raw.title !== undefined) {
      if (
        typeof raw.title !== "string" ||
        raw.title.length > 140 ||
        raw.title.includes("\0")
      )
        return null
      if (raw.title.trim()) out.title = raw.title.trim()
    }
    if (raw.engine !== undefined) {
      if (
        typeof raw.engine !== "string" ||
        !(TASK_ENGINES as readonly string[]).includes(raw.engine)
      )
        return null
      out.engine = raw.engine as (typeof TASK_ENGINES)[number]
    }
    if (raw.uploadIds !== undefined) {
      if (!Array.isArray(raw.uploadIds) || raw.uploadIds.length > 16)
        return null
      const ids: string[] = []
      for (const item of raw.uploadIds) {
        if (typeof item !== "string" || !UUID.test(item)) return null
        ids.push(item)
      }
      out.uploadIds = ids
    }
    // Bound serialized JSON byte size so escaped control/Unicode chars fit
    // safely inside the 64 KiB WebSocket frame limit.
    if (Buffer.byteLength(JSON.stringify(out), "utf8") > MAX_FRAME - 4096) {
      return null
    }
    return { id, method, params: out }
  }
  if (method === "tasks.status" || method === "tasks.cancel") {
    if (
      !params ||
      typeof params !== "object" ||
      Array.isArray(params) ||
      Object.keys(params).length !== 1
    )
      return null
    const taskId = (params as { taskId?: unknown }).taskId
    if (typeof taskId !== "string" || !UUID.test(taskId)) return null
    return { id, method, params: { taskId } }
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
  private readonly uploads = new Map<string, TailnetUploadRecord>()
  private readonly leasedUploads = new Map<string, number>()
  private readonly inFlightUploads = new Map<string, number>()
  private readonly uploadAuthFailures = new Map<
    string,
    { count: number; resetAt: number }
  >()

  constructor(
    private readonly options: {
      ws: WsModule
      handlers: TailnetHandlers
      grants(): TailnetGrant[]
      saveGrants(grants: TailnetGrant[]): void
      name: string
      version: string
      uploadsDir?: string
      maxUploadBytes?: number
      now?: () => number
    }
  ) {}

  get port(): number | null {
    const address = this.server?.address() as AddressInfo | null | undefined
    return address?.port ?? null
  }

  async listen(): Promise<number> {
    if (this.server) return this.port!
    // Purge any orphaned upload files left behind by an earlier unclean exit.
    this.purgeAllUploads()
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
    this.purgeAllUploads()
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
    this.purgePeerUploads(peerId)
    return true
  }

  private resolveUpload(
    peerId: string,
    uploadId: string
  ): TailnetUploadRecord | null {
    this.sweepExpiredUploads()
    const record = this.uploads.get(`${peerId}:${uploadId}`)
    if (!record || record.peerId !== peerId) return null
    if (!existsSync(record.filePath)) {
      this.uploads.delete(`${peerId}:${uploadId}`)
      return null
    }
    return record
  }

  private leaseUpload(peerId: string, uploadId: string): void {
    const key = `${peerId}:${uploadId}`
    if (!this.uploads.has(key)) return
    this.leasedUploads.set(key, (this.leasedUploads.get(key) ?? 0) + 1)
  }

  private releaseUpload(peerId: string, uploadId: string): void {
    const key = `${peerId}:${uploadId}`
    const remaining = (this.leasedUploads.get(key) ?? 1) - 1
    if (remaining > 0) {
      this.leasedUploads.set(key, remaining)
      return
    }
    this.leasedUploads.delete(key)
    const record = this.uploads.get(key)
    if (!record || record.peerId !== peerId) return
    this.uploads.delete(key)
    rmSync(record.filePath, { force: true })
  }

  private sweepExpiredUploads(): void {
    const cutoff = this.now() - UPLOAD_TTL_MS
    for (const [key, record] of this.uploads) {
      if ((this.leasedUploads.get(key) ?? 0) > 0) continue
      if (record.createdAt < cutoff) {
        this.uploads.delete(key)
        rmSync(record.filePath, { force: true })
      }
    }
  }

  private purgePeerUploads(peerId: string): void {
    for (const [key, record] of this.uploads) {
      if (record.peerId === peerId) {
        this.uploads.delete(key)
        this.leasedUploads.delete(key)
        rmSync(record.filePath, { force: true })
      }
    }
    if (this.options.uploadsDir && UUID.test(peerId)) {
      rmSync(join(this.options.uploadsDir, peerId), {
        recursive: true,
        force: true,
      })
    }
  }

  private purgeAllUploads(): void {
    for (const record of this.uploads.values()) {
      rmSync(record.filePath, { force: true })
    }
    this.uploads.clear()
    this.leasedUploads.clear()
    if (this.options.uploadsDir) {
      rmSync(this.options.uploadsDir, { recursive: true, force: true })
    }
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
    const send = (
      status: number,
      body: unknown,
      { close = false }: { close?: boolean } = {}
    ) => {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      }
      if (close) headers.Connection = "close"
      response.writeHead(status, headers)
      response.end(JSON.stringify(body), () => {
        if (close) request.destroy()
      })
    }
    if (request.method === "GET" && url.pathname === TAILNET_PROBE_PATH)
      return send(200, { kind: "ditto-desktop", version: 1 })
    if (request.method === "POST" && url.pathname === TAILNET_UPLOAD_PATH)
      return this.onUpload(request, send)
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
    const allGrants = [...this.options.grants(), grant]
    const kept = allGrants.slice(-16)
    const evicted = allGrants.slice(0, Math.max(0, allGrants.length - 16))
    this.options.saveGrants(kept)
    for (const old of evicted) this.purgePeerUploads(old.id)
    send(200, {
      peerId: grant.id,
      token,
      name: this.options.name,
      version: this.options.version,
    })
  }

  /**
   * Streams an authenticated media/attachment upload directly to a peer-scoped
   * directory with bounded size, SHA-256 verification, and opaque upload IDs.
   * Never trusts client-supplied file paths or names.
   */
  private async onUpload(
    request: IncomingMessage,
    send: (status: number, body: unknown, options?: { close?: boolean }) => void
  ): Promise<void> {
    const now = this.now()
    for (const [key, entry] of this.uploadAuthFailures) {
      if (entry.resetAt <= now) this.uploadAuthFailures.delete(key)
    }
    const token = bearer(request)
    // Only trust Tailscale forwarded headers when arriving over loopback;
    // bound the failure map size so spoofed headers can never leak memory.
    const remoteAddr = request.socket.remoteAddress || ""
    const isLoopback =
      remoteAddr === "127.0.0.1" ||
      remoteAddr === "::1" ||
      remoteAddr === "::ffff:127.0.0.1"
    const forwardedUser = isLoopback
      ? String(request.headers["tailscale-user-login"] ?? "")
          .trim()
          .slice(0, 128)
      : ""
    const forwardedFor = isLoopback
      ? String(request.headers["x-forwarded-for"] ?? "")
          .split(",")[0]
          .trim()
          .slice(0, 64)
      : ""
    const failureKey = forwardedUser
      ? `ts:${forwardedUser}`
      : forwardedFor
        ? `xff:${forwardedFor}`
        : token
          ? `tok:${hashToken(token).slice(0, 16)}`
          : null
    if (failureKey) {
      const failures = this.uploadAuthFailures.get(failureKey)
      if (failures && failures.count >= 30 && failures.resetAt > now) {
        return send(429, { error: "too_many_auth_failures" }, { close: true })
      }
    }
    const grant =
      token && /^[A-Za-z0-9_-]{32,128}$/.test(token)
        ? this.grantFor(token)
        : null
    if (!grant) {
      if (failureKey) {
        const current = this.uploadAuthFailures.get(failureKey)
        if (!current || current.resetAt <= now) {
          if (this.uploadAuthFailures.size >= 1024) {
            const oldest = this.uploadAuthFailures.keys().next().value
            if (oldest) this.uploadAuthFailures.delete(oldest)
          }
          this.uploadAuthFailures.set(failureKey, {
            count: 1,
            resetAt: now + 60_000,
          })
        } else {
          current.count += 1
        }
      }
      return send(401, { error: "unauthorized" }, { close: true })
    }
    if (!this.options.uploadsDir)
      return send(501, { error: "uploads_disabled" })
    if (!UUID.test(grant.id)) return send(401, { error: "unauthorized" })

    const maxBytes = this.options.maxUploadBytes ?? MAX_TAILNET_UPLOAD_BYTES
    const rawLength = request.headers["content-length"]
    if (rawLength !== undefined) {
      const declared = Number(rawLength)
      if (!Number.isFinite(declared) || declared < 0) {
        return send(400, { error: "invalid_content_length" })
      }
      if (declared > maxBytes) {
        return send(413, { error: "too_large" })
      }
    }

    const expectedShaHeader = request.headers["x-content-sha256"]
    let expectedSha: string | null = null
    if (expectedShaHeader !== undefined) {
      const value = Array.isArray(expectedShaHeader)
        ? expectedShaHeader[0]
        : expectedShaHeader
      if (typeof value !== "string" || !SHA256_HEX.test(value.trim())) {
        return send(400, { error: "invalid_checksum_header" })
      }
      expectedSha = value.trim().toLowerCase()
    }

    const rawMime = String(request.headers["content-type"] ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase()
    const mimeType = MIME_TYPE.test(rawMime)
      ? rawMime
      : "application/octet-stream"

    this.sweepExpiredUploads()
    let peerCompleted = 0
    for (const record of this.uploads.values()) {
      if (record.peerId === grant.id) peerCompleted++
    }
    let totalInFlight = 0
    for (const count of this.inFlightUploads.values()) {
      totalInFlight += count
    }
    const peerInFlight = this.inFlightUploads.get(grant.id) ?? 0
    if (
      peerCompleted + peerInFlight >= MAX_UPLOADS_PER_PEER ||
      this.uploads.size + totalInFlight >= MAX_UPLOADS_PER_PEER * 4
    ) {
      return send(429, { error: "upload_quota_exceeded" }, { close: true })
    }
    this.inFlightUploads.set(grant.id, peerInFlight + 1)

    try {
      mkdirSync(this.options.uploadsDir, { recursive: true, mode: 0o700 })
      if (lstatSync(this.options.uploadsDir).isSymbolicLink()) {
        return send(500, { error: "invalid_upload_storage" })
      }
      const peerDir = join(this.options.uploadsDir, grant.id)
      mkdirSync(peerDir, { recursive: true, mode: 0o700 })
      if (lstatSync(peerDir).isSymbolicLink()) {
        return send(500, { error: "invalid_upload_storage" })
      }

      const uploadId = randomUUID()
      const partPath = join(peerDir, `${uploadId}.part`)
      const finalPath = join(peerDir, `${uploadId}.bin`)
      const hasher = createHash("sha256")
      const out = createWriteStream(partPath, { flags: "wx", mode: 0o600 })
      let writeError: Error | null = null
      // Always attach an error listener immediately so an early disk error can
      // never become an uncaught EventEmitter crash in the Electron main process.
      out.on("error", (err) => {
        writeError = err
        request.destroy(err)
      })
      let bytes = 0
      let tooLarge = false

      const cleanupPart = () => {
        try {
          out.destroy()
        } catch {
          // Ignore stream destroy errors.
        }
        rmSync(partPath, { force: true })
      }

      try {
        for await (const chunk of request.iterator({
          destroyOnReturn: false,
        })) {
          if (writeError) throw writeError
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          bytes += buf.length
          if (bytes > maxBytes) {
            tooLarge = true
            break
          }
          hasher.update(buf)
          if (!out.write(buf)) {
            await new Promise<void>((resolve, reject) => {
              const onDrain = () => {
                out.off("error", onErr)
                resolve()
              }
              const onErr = (err: Error) => {
                out.off("drain", onDrain)
                reject(err)
              }
              out.once("drain", onDrain)
              out.once("error", onErr)
            })
          }
        }
        if (tooLarge) {
          cleanupPart()
          send(413, { error: "too_large" })
          // Drain remaining body without aborting the socket so the 413 reaches the peer.
          request.resume()
          return
        }
        if (writeError) throw writeError
        await new Promise<void>((resolve, reject) => {
          out.once("finish", resolve)
          out.once("error", reject)
          out.end()
        })
      } catch {
        cleanupPart()
        return send(writeError ? 500 : 400, {
          error: writeError ? "upload_write_failed" : "upload_interrupted",
        })
      }

      const sha256 = hasher.digest("hex")
      if (expectedSha && !sameHash(sha256, expectedSha)) {
        rmSync(partPath, { force: true })
        return send(422, { error: "checksum_mismatch" })
      }
      // Re-check grant in case the peer was revoked while streaming a large video.
      if (
        !this.options.grants().some((candidate) => candidate.id === grant.id)
      ) {
        rmSync(partPath, { force: true })
        return send(401, { error: "unauthorized" })
      }

      renameSync(partPath, finalPath)
      const record: TailnetUploadRecord = {
        uploadId,
        peerId: grant.id,
        bytes,
        sha256,
        mimeType,
        filePath: finalPath,
        createdAt: this.now(),
      }
      this.uploads.set(`${grant.id}:${uploadId}`, record)
      send(201, { uploadId, bytes, sha256, mimeType })
    } finally {
      const remaining = (this.inFlightUploads.get(grant.id) ?? 1) - 1
      if (remaining <= 0) this.inFlightUploads.delete(grant.id)
      else this.inFlightUploads.set(grant.id, remaining)
    }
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
              return this.options.handlers.call(
                request.method,
                request.params,
                {
                  peerId,
                  resolveUpload: (uploadId) =>
                    this.resolveUpload(peerId, uploadId),
                  leaseUpload: (uploadId) => this.leaseUpload(peerId, uploadId),
                  releaseUpload: (uploadId) =>
                    this.releaseUpload(peerId, uploadId),
                }
              )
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

export async function uploadTailnetFile(
  peer: Pick<TailnetPeer, "httpBaseUrl" | "token">,
  body: Uint8Array | ReadableStream<Uint8Array>,
  {
    mimeType = "application/octet-stream",
    sha256,
    fetchImpl = fetch,
    timeoutMs,
  }: {
    mimeType?: string
    sha256?: string
    fetchImpl?: typeof fetch
    /** Opt-in deadline; omitted by default so large 250 MiB video transfers over slow links are not aborted. */
    timeoutMs?: number
  } = {}
): Promise<{
  uploadId: string
  bytes: number
  sha256: string
  mimeType: string
}> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${peer.token}`,
    "Content-Type": MIME_TYPE.test(mimeType)
      ? mimeType
      : "application/octet-stream",
  }
  if (sha256) headers["X-Content-SHA256"] = sha256
  const init: RequestInit & { duplex?: "half" } = {
    method: "POST",
    headers,
    body: body as BodyInit,
    ...(typeof timeoutMs === "number" && timeoutMs > 0
      ? { signal: AbortSignal.timeout(timeoutMs) }
      : {}),
    redirect: "error",
  }
  if (!(body instanceof Uint8Array)) {
    init.duplex = "half"
  }
  const response = await fetchImpl(
    new URL(TAILNET_UPLOAD_PATH, peer.httpBaseUrl),
    init
  )
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {})
    if (response.status === 401)
      throw new Error("This pairing was removed on the other computer.")
    if (response.status === 413)
      throw new Error("Attachment exceeds the tailnet upload size limit.")
    if (response.status === 422)
      throw new Error("Attachment checksum did not match.")
    throw new Error(
      `The other computer refused the upload (HTTP ${response.status}).`
    )
  }
  const data = (await response.json()) as Record<string, unknown>
  if (
    typeof data.uploadId !== "string" ||
    !UUID.test(data.uploadId) ||
    typeof data.bytes !== "number" ||
    typeof data.sha256 !== "string" ||
    typeof data.mimeType !== "string"
  ) {
    throw new Error("The other computer returned an invalid upload receipt.")
  }
  return {
    uploadId: data.uploadId,
    bytes: data.bytes,
    sha256: data.sha256,
    mimeType: data.mimeType,
  }
}
