import { mkdtempSync, rmSync } from "node:fs"
import { createServer, type Server, Socket } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import WebSocket, { WebSocketServer } from "ws"
import { AccountVault, type SecretCipher } from "./accountVault"
import {
  DesktopIdentity,
  type DevicesLike,
  type IdentityDeps,
  type IdentityEvent,
  type RemoteLike,
} from "./identityService"
import type { TailscaleControl } from "./tailnet"

/** A reversible stand-in for the OS keychain; the plaintext never hits disk. */
export function fakeCipher(
  available = true
): SecretCipher & { available: boolean } {
  return {
    available,
    isEncryptionAvailable() {
      return this.available
    },
    encryptString: (text) =>
      Buffer.concat([
        Buffer.from("enc:"),
        Buffer.from(text).map((byte) => byte ^ 0x5a),
      ]),
    decryptString: (buffer) => {
      if (buffer.subarray(0, 4).toString() !== "enc:") throw new Error("bad")
      return Buffer.from(
        buffer.subarray(4).map((byte) => byte ^ 0x5a)
      ).toString()
    },
  }
}

export function tempDir(prefix: string): { path: string; remove(): void } {
  const path = mkdtempSync(join(tmpdir(), prefix))
  return { path, remove: () => rmSync(path, { recursive: true, force: true }) }
}

export class FakeDevices implements DevicesLike {
  hostId: string | null = null
  started = 0
  stopped = 0
  enabled = false
  constructor(readonly options: Parameters<IdentityDeps["createDevices"]>[0]) {}
  status() {
    return { enabled: this.enabled }
  }
  start() {
    this.options.getKey()
    this.started++
    this.enabled = true
    return this.status()
  }
  stop() {
    this.stopped++
    this.enabled = false
    return this.status()
  }
  list = async () => []
  pairCode = async () => ({ code: "123456" })
  claim = async (code: unknown) => ({ claimed: code })
  unpair = async (peer: unknown) => ({ unpaired: peer })
  request = async (peer: unknown, method: unknown) => ({ peer, method })
}

export class FakeRemote implements RemoteLike {
  starts: { provider: unknown; key: string; cwd: string }[] = []
  stops = 0
  status() {
    return { running: this.starts.length > this.stops }
  }
  start(provider: unknown, options: { key: string; cwd: string }) {
    this.starts.push({ provider, ...options })
    return this.status()
  }
  stop() {
    this.stops++
    return this.status()
  }
}

/**
 * Plays `tailscale serve`: a fixed "tailnet" port that forwards to whatever
 * loopback port the endpoint currently listens on, exactly like a serve rule
 * that is repointed after each launch.
 */
export class FakeTailscale implements TailscaleControl {
  serves: { localPort: number; servePort: number }[] = []
  offs: number[] = []
  target: number | null = null
  private proxy: Server | null = null
  private readonly sockets = new Set<Socket>()
  proxyPort = 0
  constructor(
    private readonly magicDnsName: string | null = "studio.tail0.ts.net"
  ) {}
  async start(): Promise<void> {
    this.proxy = createServer((client) => {
      this.sockets.add(client)
      client.on("close", () => this.sockets.delete(client))
      if (this.target === null) return client.destroy()
      const upstream = new Socket()
      this.sockets.add(upstream)
      upstream.on("close", () => this.sockets.delete(upstream))
      upstream.connect(this.target, "127.0.0.1")
      client.pipe(upstream).pipe(client)
      upstream.on("error", () => client.destroy())
      client.on("error", () => upstream.destroy())
    })
    await new Promise<void>((resolve) =>
      this.proxy!.listen(0, "127.0.0.1", resolve)
    )
    this.proxyPort = (this.proxy.address() as { port: number }).port
  }
  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy()
    await new Promise<void>((resolve) =>
      this.proxy ? this.proxy.close(() => resolve()) : resolve()
    )
  }
  async status() {
    return {
      magicDnsName: this.magicDnsName,
      tailnetIpv4Addresses: ["100.64.0.2"],
      httpsServeEnabled: this.target !== null,
    }
  }
  async serve(localPort: number, servePort: number) {
    this.serves.push({ localPort, servePort })
    this.target = localPort
  }
  async serveOff(servePort: number) {
    this.offs.push(servePort)
    this.target = null
  }
  /** The pairing link as the other machine would reach it through the tailnet. */
  loopbackLink(pairingUrl: string): string {
    const url = new URL(pairingUrl)
    return `http://127.0.0.1:${this.proxyPort}/${url.hash}`
  }
}

export interface Harness {
  identity: DesktopIdentity
  vault: AccountVault
  cipher: ReturnType<typeof fakeCipher>
  events: IdentityEvent[]
  devices: FakeDevices[]
  remotes: FakeRemote[]
  cli: { args: string[]; key?: string; stateDir: string }[]
  opened: string[]
  tailscale: FakeTailscale
  dir: string
  clock: { now: number }
}

export function harness(
  overrides: Partial<IdentityDeps> & { dir: string; tailscale?: FakeTailscale }
): Harness {
  const cipher = fakeCipher()
  const vault = new AccountVault(overrides.dir, cipher)
  const events: IdentityEvent[] = []
  const devices: FakeDevices[] = []
  const remotes: FakeRemote[] = []
  const cli: Harness["cli"] = []
  const opened: string[] = []
  const tailscale = overrides.tailscale ?? new FakeTailscale()
  const clock = { now: Date.parse("2026-10-29T12:00:00Z") }
  const identity = new DesktopIdentity({
    vault,
    apiBase: "https://api.heyditto.test",
    version: "0.0.0-test",
    emit: (event) => events.push(event),
    createDevices: (options) => {
      const device = new FakeDevices(options)
      devices.push(device)
      return device
    },
    createRemote: () => {
      const remote = new FakeRemote()
      remotes.push(remote)
      return remote
    },
    runCli: async (args, options) => {
      cli.push({ args, key: options.key, stateDir: options.stateDir })
      return JSON.stringify({ args })
    },
    cliAvailable: () => true,
    maintenance: {
      status: () => ({ engines: [] }),
      update: () => ({ updated: true }),
    },
    binaryFor: (provider) => `/usr/local/bin/${provider}`,
    selectedWorkspace: () => "/tmp/project",
    homeDir: "/tmp/home",
    openExternal: async (url) => {
      opened.push(url)
      return true
    },
    tailscale,
    ws: { WebSocket, WebSocketServer },
    allowLoopbackPeers: true,
    now: () => clock.now,
    ...overrides,
  })
  return {
    identity,
    vault,
    cipher,
    events,
    devices,
    remotes,
    cli,
    opened,
    tailscale,
    dir: overrides.dir,
    clock,
  }
}

/** A scripted Ditto device-code backend. */
export function deviceCodeBackend(script: {
  tokens: Record<string, unknown>[]
}) {
  const requests: { route: string; body: Record<string, unknown> }[] = []
  let issued = 0
  const fetchImpl = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = JSON.parse(String(init?.body ?? "{}"))
    requests.push({ route: url.pathname, body })
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      })
    if (url.pathname === "/api/v2/mcp/device-code") {
      issued++
      return json({
        device_code: `device-secret-${issued}`,
        user_code: `ABCD-EFG${issued}`,
        verification_url: "https://assistant.heyditto.ai/device",
        expires_in: 600,
        interval: 5,
      })
    }
    if (url.pathname === "/api/v2/mcp/device-token")
      return json(script.tokens.shift() ?? { error: "authorization_pending" })
    return json({ error: "not_found" }, 404)
  }) as typeof fetch
  return { fetchImpl, requests }
}
