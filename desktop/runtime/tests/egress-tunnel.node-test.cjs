"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const net = require("node:net")
const os = require("node:os")
const path = require("node:path")
const { WebSocketServer } = require("ws")
const { randomUUID } = require("node:crypto")
const {
  EgressTunnelClient,
  egressRelayURL,
} = require("../src/egress-tunnel.cjs")
const { collectBrowserEnvironment } = require("../src/egress-env.cjs")
const { safeDial } = require("../src/egress-policy.cjs")
const proto = require("../src/egress-protocol.cjs")
const {
  createEgressTunnelHost,
  SETTINGS_FILE,
} = require("../egress-tunnel-host.cjs")

function makeTestJwt(uid, expOffsetSec = 3600) {
  const hdr = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url")
  const payload = Buffer.from(
    JSON.stringify({ sub: uid, exp: Math.floor(Date.now() / 1000) + expOffsetSec })
  ).toString("base64url")
  return `${hdr}.${payload}.sig`
}

test("egressRelayURL allows Ditto API hosts and gates localhost behind allowLocal", () => {
  assert.equal(
    egressRelayURL("https://api.heyditto.ai").toString(),
    "wss://api.heyditto.ai/api/v5/desktop/egress/ws"
  )
  assert.equal(
    egressRelayURL("https://pr-42-api.heyditto.ai").toString(),
    "wss://pr-42-api.heyditto.ai/api/v5/desktop/egress/ws"
  )
  assert.throws(() => egressRelayURL("https://evil.example.com"))
  assert.throws(() => egressRelayURL("http://127.0.0.1:3400", false))
  assert.equal(
    egressRelayURL("http://127.0.0.1:3400", true).toString(),
    "ws://127.0.0.1:3400/api/v5/desktop/egress/ws"
  )
})

test("collectBrowserEnvironment emits clean Chrome UA with matching platform, locale, and timezone", () => {
  const mac = collectBrowserEnvironment({
    nodePlatform: "darwin",
    release: "24.2.0",
    arch: "arm64",
    chromeVersion: "136.0.7103.92",
    locale: "en-US",
    preferredLanguages: ["en-US", "fr-FR"],
    timezone: "America/New_York",
  })
  assert.equal(mac.platform, "macOS")
  assert.equal(mac.navigatorPlatform, "MacIntel")
  assert.equal(mac.arch, "arm")
  assert.equal(mac.bitness, "64")
  assert.equal(mac.timezone, "America/New_York")
  assert.equal(mac.locale, "en-US")
  assert.match(mac.acceptLanguage, /^en-US,fr-FR;q=0\.9,en;q=0\.8$/)
  assert.match(mac.userAgent, /Macintosh; Intel Mac OS X 10_15_7.*Chrome\/136\.0\.0\.0/)
  assert.equal(mac.userAgent.includes("Electron"), false)
  assert.equal(mac.userAgent.includes("Ditto"), false)
})

test("EgressTunnelClient round-trips opaque stream data and enforces SSRF/port policy", async () => {
  // Start a local TCP echo server simulating an upstream HTTPS target.
  const targetServer = net.createServer((sock) => {
    sock.on("data", (chunk) => {
      sock.write(Buffer.concat([Buffer.from("RESIDENTIAL:"), chunk]))
      sock.end()
    })
  })
  await new Promise((r) => targetServer.listen(0, "127.0.0.1", r))
  const targetPort = targetServer.address().port

  // Start mock Ditto Backend WebSocket server.
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))
  const wsPort = wss.address().port
  const leaseId = randomUUID()

  let serverSocket = null
  let resolveHello
  const helloPromise = new Promise((r) => {
    resolveHello = r
  })
  const receivedFrames = []
  const waitForFrame = (predicate) =>
    new Promise((resolve, reject) => {
      const existing = receivedFrames.find(predicate)
      if (existing) return resolve(existing)
      const timeout = setTimeout(() => reject(new Error("timed out waiting for frame")), 3000)
      const check = (frame) => {
        if (predicate(frame)) {
          clearTimeout(timeout)
          serverSocket.off("egressFrame", check)
          resolve(frame)
        }
      }
      serverSocket.on("egressFrame", check)
    })

  wss.on("connection", (ws, req) => {
    assert.equal(req.url, "/api/v5/desktop/egress/ws")
    assert.match(req.headers.authorization || "", /^Bearer /)
    serverSocket = ws
    ws.send(JSON.stringify({ type: "ready", leaseId, maxStreams: 64, initialWindow: 262144 }))
    ws.on("message", (data, isBinary) => {
      if (!isBinary) {
        const msg = JSON.parse(data.toString("utf8"))
        if (msg.type === "hello") resolveHello(msg.env)
        return
      }
      const frame = proto.decodeFrame(data)
      receivedFrames.push(frame)
      ws.emit("egressFrame", frame)
    })
  })

  // Use real unmodified safeDial + default port 80/443 & isBlockedIP policy;
  // only redirect the validated public IP 93.184.216.34:443 to our local echo server.
  const client = new EgressTunnelClient({
    allowLocal: true,
    getEnv: () =>
      collectBrowserEnvironment({
        nodePlatform: "darwin",
        arch: "arm64",
        locale: "en-US",
        timezone: "America/Chicago",
      }),
    dial: (opts) =>
      safeDial({
        ...opts,
        lookup: async (hostname) => {
          if (hostname === "public-target.test") {
            return [{ address: "93.184.216.34", family: 4 }]
          }
          if (hostname === "rebind-private.test") {
            return [{ address: "192.168.1.50", family: 4 }]
          }
          return [{ address: "127.0.0.1", family: 4 }]
        },
        createConnection: (connOpts) => {
          assert.equal(connOpts.host, "93.184.216.34")
          assert.equal(connOpts.port, 443)
          return net.createConnection({ host: "127.0.0.1", port: targetPort })
        },
        bypassRemoteAddressCheck: true,
      }),
  })

  try {
    const st = await client.link("user-1", makeTestJwt("user-1"), `http://127.0.0.1:${wsPort}`)
    assert.equal(st.connected, true)
    assert.equal(st.leaseID, leaseId)

    const helloEnv = await helloPromise
    assert.equal(helloEnv.timezone, "America/Chicago")
    assert.equal(helloEnv.platform, "macOS")

    // 1. Allowed public target on port 443 succeeds and streams bidirectionally.
    serverSocket.send(
      proto.encodeFrame(
        proto.FRAME_OPEN,
        1,
        Buffer.from(JSON.stringify({ host: "public-target.test", port: 443 }))
      ),
      { binary: true }
    )
    const okFrame = await waitForFrame((f) => f.streamId === 1 && f.type === proto.FRAME_OPEN_OK)
    assert.equal(okFrame.type, proto.FRAME_OPEN_OK)

    serverSocket.send(
      proto.encodeFrame(proto.FRAME_DATA, 1, Buffer.from("hello-from-cloud-chromium")),
      { binary: true }
    )
    const dataFrame = await waitForFrame((f) => f.streamId === 1 && f.type === proto.FRAME_DATA)
    assert.equal(dataFrame.payload.toString("utf8"), "RESIDENTIAL:hello-from-cloud-chromium")

    // 2. SSRF private DNS resolution is rejected with blocked_ip.
    serverSocket.send(
      proto.encodeFrame(
        proto.FRAME_OPEN,
        2,
        Buffer.from(JSON.stringify({ host: "rebind-private.test", port: 443 }))
      ),
      { binary: true }
    )
    const errPriv = await waitForFrame((f) => f.streamId === 2 && f.type === proto.FRAME_OPEN_ERR)
    assert.equal(JSON.parse(errPriv.payload.toString("utf8")).code, "blocked_ip")

    // 3. Disallowed port 22 is rejected with blocked_port.
    serverSocket.send(
      proto.encodeFrame(
        proto.FRAME_OPEN,
        3,
        Buffer.from(JSON.stringify({ host: "public-target.test", port: 22 }))
      ),
      { binary: true }
    )
    const errPort = await waitForFrame((f) => f.streamId === 3 && f.type === proto.FRAME_OPEN_ERR)
    assert.equal(JSON.parse(errPort.payload.toString("utf8")).code, "blocked_port")
  } finally {
    client.stop()
    wss.close()
    targetServer.close()
  }
})

test("createEgressTunnelHost persists toggle in 0600 settings file and disconnects on disable/suspend", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-egress-host-"))
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))
  const wsPort = wss.address().port
  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 64 }))
  })

  const host = createEgressTunnelHost({
    userDataDir: dir,
    allowLocal: true,
    skipJwtClaimCheck: true,
  })
  try {
    const initial = await host.handle("status")
    assert.equal(initial.ok, true)
    assert.equal(initial.value.enabled, true)

    const linked = await host.handle("link", "u1", "tok", `http://127.0.0.1:${wsPort}`)
    assert.equal(linked.ok, true)
    assert.equal(linked.value.connected, true)

    // Suspend disconnects immediately.
    host.stopForSuspend()
    assert.equal(host.status().connected, false)

    // Disabling persists enabled: false with 0600 permissions.
    const disabled = await host.handle("set-enabled", false)
    assert.equal(disabled.ok, true)
    assert.equal(disabled.value.enabled, false)
    assert.equal(disabled.value.state, "off")
    const mode = fs.statSync(path.join(dir, SETTINGS_FILE)).mode & 0o777
    assert.equal(mode, 0o600)

    // Reloading from same dir remembers enabled: false.
    const host2 = createEgressTunnelHost({ userDataDir: dir, allowLocal: true })
    assert.equal(host2.status().enabled, false)
    await host2.close()
  } finally {
    await host.close()
    wss.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
