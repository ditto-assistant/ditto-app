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
  CLOSE_CODE_REPLACED,
} = require("../src/egress-tunnel.cjs")
const {
  buildAcceptLanguage,
  collectBrowserEnvironment,
  normalizeVersionTriplet,
  quantizeDeviceMemoryGB,
} = require("../src/egress-env.cjs")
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
  assert.match(mac.acceptLanguage, /^en-US,en;q=0\.9,fr-FR;q=0\.8$/)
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

test("createEgressTunnelHost stays off when saved settings cannot be read", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-egress-unreadable-"))
  const file = path.join(dir, SETTINGS_FILE)
  try {
    for (const contents of ["{\"enabled\":fal", "[]", "{\"enabled\":\"false\"}"]) {
      fs.writeFileSync(file, contents)
      const host = createEgressTunnelHost({ userDataDir: dir, allowLocal: true })
      assert.equal(host.status().enabled, false, `expected ${contents} to keep the tunnel off`)
      await host.close()
      const reloaded = createEgressTunnelHost({ userDataDir: dir, allowLocal: true })
      assert.equal(reloaded.status().enabled, false)
      await reloaded.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("egress-env orders primary language fallback before secondary locales and derives Windows platformVersion", () => {
  assert.equal(
    buildAcceptLanguage("en-GB", ["en-GB", "fr-FR"]),
    "en-GB,en;q=0.9,fr-FR;q=0.8"
  )
  const win10 = collectBrowserEnvironment({
    nodePlatform: "win32",
    release: "10.0.19045",
    arch: "x64",
  })
  assert.equal(win10.platformVersion, "10.0.0")
  const win11_22h2 = collectBrowserEnvironment({
    nodePlatform: "win32",
    release: "10.0.22621",
    arch: "x64",
  })
  assert.equal(win11_22h2.platformVersion, "13.0.0")
  const win11_23h2 = collectBrowserEnvironment({
    nodePlatform: "win32",
    release: "10.0.22631",
    arch: "x64",
  })
  assert.equal(win11_23h2.platformVersion, "14.0.0")
  const win11_24h2 = collectBrowserEnvironment({
    nodePlatform: "win32",
    release: "10.0.26100",
    arch: "x64",
  })
  assert.equal(win11_24h2.platformVersion, "15.0.0")
})

test("EgressTunnelClient resets stream cap on reconnect, coalesces concurrent links, and buffers DATA while dialing", async () => {
  const { PassThrough } = require("node:stream")
  let releaseDial = null
  const dialStarted = new Promise((r) => {
    releaseDial = r
  })
  const writtenChunks = []

  const wssLow = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  const wssHigh = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await Promise.all([
    new Promise((r) => wssLow.once("listening", r)),
    new Promise((r) => wssHigh.once("listening", r)),
  ])
  let lowConnections = 0
  let highSocket = null
  wssLow.on("connection", (ws) => {
    lowConnections++
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 2 }))
  })
  wssHigh.on("connection", (ws) => {
    highSocket = ws
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 32 }))
  })

  let finishDial = null
  let resolveData = null
  const dataReceived = new Promise((r) => {
    resolveData = r
  })
  const client = new EgressTunnelClient({
    allowLocal: true,
    skipJwtClaimCheck: true,
    maxStreams: 16,
    dial: async () => {
      releaseDial()
      await new Promise((r) => {
        finishDial = r
      })
      const pt = new PassThrough()
      pt.on("data", (c) => {
        writtenChunks.push(c.toString("utf8"))
        if (writtenChunks.join("") === "early-payload") resolveData()
      })
      return pt
    },
  })

  try {
    // Concurrent links with same credentials share one in-flight handshake.
    const urlLow = `http://127.0.0.1:${wssLow.address().port}`
    const [s1, s2] = await Promise.all([
      client.link("u1", "tok1", urlLow),
      client.link("u1", "tok1", urlLow),
    ])
    assert.equal(s1.connected, true)
    assert.equal(s2.connected, true)
    assert.equal(lowConnections, 1)
    assert.equal(client.maxStreams, 2)

    // Reconnecting to a higher-cap relay resets cap from configuredMaxStreams (16), not stale 2.
    const urlHigh = `http://127.0.0.1:${wssHigh.address().port}`
    await client.link("u1", "tok1", urlHigh)
    assert.equal(client.maxStreams, 16)

    // FRAME_DATA arriving while dial() is still pending is buffered and flushed after dial resolves.
    const openOkPromise = new Promise((resolve) => {
      highSocket.on("message", (data, isBinary) => {
        if (!isBinary) return
        const f = proto.decodeFrame(Buffer.from(data))
        if (f && f.streamId === 7 && f.type === proto.FRAME_OPEN_OK) resolve(f)
      })
    })
    highSocket.send(
      proto.encodeFrame(
        proto.FRAME_OPEN,
        7,
        Buffer.from(JSON.stringify({ host: "example.com", port: 443 }))
      ),
      { binary: true }
    )
    await dialStarted
    highSocket.send(
      proto.encodeFrame(proto.FRAME_DATA, 7, Buffer.from("early-payload")),
      { binary: true }
    )
    // Wait until the client receives and buffers the early FRAME_DATA while still dialing.
    while ((client.streams.get(7)?.pendingWrites?.length || 0) === 0) {
      await new Promise((r) => setImmediate(r))
    }
    assert.equal(client.streams.get(7).opening, true)
    finishDial()
    await openOkPromise
    await dataReceived
    assert.equal(writtenChunks.join(""), "early-payload")
  } finally {
    client.stop()
    wssLow.close()
    wssHigh.close()
  }
})

test("createEgressTunnelHost stops client on disable even when settings write fails", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-egress-host-err-"))
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))
  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 64 }))
  })
  const host = createEgressTunnelHost({
    userDataDir: dir,
    allowLocal: true,
    skipJwtClaimCheck: true,
    writeSettings: async () => {
      throw new Error("disk full")
    },
  })
  try {
    await host.handle("link", "u1", "tok", `http://127.0.0.1:${wss.address().port}`)
    assert.equal(host.status().connected, true)
    await assert.rejects(() => host.handle("set-enabled", false), /disk full/)
    assert.equal(host.status().connected, false)
  } finally {
    await host.close()
    wss.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("egress tunnel persists stable deviceId, handles CloseCodeReplaced (4409), emits env_update, rate-limits per host, and resumes after suspend", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-egress-v2-"))
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))
  const wsPort = wss.address().port

  const receivedMsgs = []
  const receivedFrames = []
  const msgWaiters = []
  const frameWaiters = []
  let activeServerWs = null

  const waitForMsg = (predicate) => {
    const existing = receivedMsgs.find(predicate)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => msgWaiters.push({ predicate, resolve }))
  }
  const waitForFrame = (predicate) => {
    const existing = receivedFrames.find(predicate)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => frameWaiters.push({ predicate, resolve }))
  }

  wss.on("connection", (ws) => {
    activeServerWs = ws
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 64 }))
    ws.on("message", (data, isBinary) => {
      if (!isBinary) {
        const msg = JSON.parse(data.toString("utf8"))
        receivedMsgs.push(msg)
        for (let i = msgWaiters.length - 1; i >= 0; i--) {
          if (msgWaiters[i].predicate(msg)) {
            const w = msgWaiters.splice(i, 1)[0]
            w.resolve(msg)
          }
        }
      } else {
        const frame = proto.decodeFrame(Buffer.from(data))
        receivedFrames.push(frame)
        for (let i = frameWaiters.length - 1; i >= 0; i--) {
          if (frameWaiters[i].predicate(frame)) {
            const w = frameWaiters.splice(i, 1)[0]
            w.resolve(frame)
          }
        }
      }
    })
  })

  let currentTz = "America/New_York"
  let dialCalls = 0
  const statusWaiters = []
  const waitForStatus = (predicate) =>
    new Promise((resolve) => statusWaiters.push({ predicate, resolve }))

  const host1 = createEgressTunnelHost({
    userDataDir: dir,
    allowLocal: true,
    skipJwtClaimCheck: true,
    maxOpensPerHost: 2,
    hostRateWindowMs: 10_000,
    envRefreshIntervalMs: 0,
    emit: (st) => {
      for (let i = statusWaiters.length - 1; i >= 0; i--) {
        if (statusWaiters[i].predicate(st)) {
          const w = statusWaiters.splice(i, 1)[0]
          w.resolve(st)
        }
      }
    },
    getEnv: () =>
      collectBrowserEnvironment({
        nodePlatform: "darwin",
        release: "24.2.0",
        arch: "arm64",
        locale: "en-US",
        timezone: currentTz,
        screenWidth: 2560,
        screenHeight: 1440,
        availWidth: 2560,
        availHeight: 1415,
        devicePixelRatio: 2,
        colorDepth: 30,
        hardwareConcurrency: 12,
        deviceMemory: 8,
      }),
    dial: async () => {
      dialCalls++
      const err = new Error("dial refused in test")
      err.code = "connect_failed"
      throw err
    },
  })

  try {
    const hello1Promise = waitForMsg((m) => m.type === "hello")
    await host1.handle("link", "u1", "tok", `http://127.0.0.1:${wsPort}`)
    const hello1 = await hello1Promise
    assert.ok(hello1?.deviceId, "hello must include persisted deviceId")
    assert.equal(hello1.env.screenWidth, 2560)
    assert.equal(hello1.env.hardwareConcurrency, 12)
    assert.match(hello1.env.webglRenderer, /Apple/)

    // Desktop-side per-host rate limiter rejects 3rd burst open with rate_limited without dialing.
    const err1Promise = waitForFrame((f) => f && f.streamId === 1 && f.type === proto.FRAME_OPEN_ERR)
    const err2Promise = waitForFrame((f) => f && f.streamId === 2 && f.type === proto.FRAME_OPEN_ERR)
    const err3Promise = waitForFrame((f) => f && f.streamId === 3 && f.type === proto.FRAME_OPEN_ERR)
    for (let sid = 1; sid <= 3; sid++) {
      activeServerWs.send(
        proto.encodeFrame(
          proto.FRAME_OPEN,
          sid,
          Buffer.from(JSON.stringify({ host: "discord.com", port: 443 }))
        ),
        { binary: true }
      )
    }
    const [, , thirdFrame] = await Promise.all([err1Promise, err2Promise, err3Promise])
    assert.equal(dialCalls, 2, "3rd burst open must be rate-limited before calling dial()")
    assert.equal(JSON.parse(thirdFrame.payload.toString("utf8")).code, "rate_limited")

    // Live env_update drift detection: no-op when unchanged, emits env_update when timezone changes.
    await host1.handle("refresh-env")
    const envUpdatePromise = waitForMsg((m) => m.type === "env_update")
    currentTz = "America/Los_Angeles"
    await host1.handle("refresh-env")
    const update = await envUpdatePromise
    assert.equal(receivedMsgs.filter((m) => m.type === "env_update").length, 1)
    assert.equal(update.env.timezone, "America/Los_Angeles")

    // Suspend & resume reconnects cleanly.
    host1.stopForSuspend()
    assert.equal(host1.status().connected, false)
    await host1.resumeAfterSuspend()
    assert.equal(host1.status().connected, true)

    // CloseCodeReplaced (4409) sets status.replaced = true and survives suspend/resume without stealing the slot.
    const replacedPromise = waitForStatus((st) => st.replaced === true)
    activeServerWs.close(CLOSE_CODE_REPLACED, "replaced")
    const replacedSt = await replacedPromise
    assert.equal(replacedSt.connected, false)
    assert.equal(replacedSt.replaced, true)

    host1.stopForSuspend()
    assert.equal(host1.status().replaced, true)
    const afterWake = await host1.resumeAfterSuspend()
    assert.equal(afterWake.connected, false)
    assert.equal(afterWake.replaced, true)

    await host1.close()

    // Restarting host on the same userDataDir reuses the exact same persisted deviceId.
    const helloCountBefore = receivedMsgs.filter((m) => m.type === "hello").length
    const nextHelloPromise = waitForMsg(
      (m) => m.type === "hello" && receivedMsgs.filter((x) => x.type === "hello").length > helloCountBefore
    )
    const host2 = createEgressTunnelHost({
      userDataDir: dir,
      allowLocal: true,
      skipJwtClaimCheck: true,
      envRefreshIntervalMs: 0,
    })
    try {
      await host2.handle("link", "u1", "tok", `http://127.0.0.1:${wsPort}`)
      const hello2 = await nextHelloPromise
      assert.equal(hello2.deviceId, hello1.deviceId)
    } finally {
      await host2.close()
    }
  } finally {
    wss.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }

  assert.equal(normalizeVersionTriplet("15.4"), "15.4.0")
  assert.equal(normalizeVersionTriplet("15.4.1"), "15.4.1")
  assert.equal(quantizeDeviceMemoryGB(16 * 1024 ** 3), 8)
  assert.equal(quantizeDeviceMemoryGB(4 * 1024 ** 3), 4)
})

test("stopForSuspend cancels an in-flight resume waiting on settings save", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-egress-suspend-gen-"))
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))
  let connections = 0
  wss.on("connection", (ws) => {
    connections += 1
    ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 64 }))
  })

  let writeCount = 0
  let releaseDeferredSave = null
  let deferredSaveStarted = null
  const deferredSaveReady = new Promise((r) => {
    deferredSaveStarted = r
  })
  const host = createEgressTunnelHost({
    userDataDir: dir,
    allowLocal: true,
    skipJwtClaimCheck: true,
    envRefreshIntervalMs: 0,
    writeSettings: async () => {
      writeCount += 1
      if (writeCount <= 2) {
        throw new Error("transient disk error")
      }
      if (writeCount === 3) {
        deferredSaveStarted()
        await new Promise((r) => {
          releaseDeferredSave = r
        })
      }
    },
  })

  try {
    await host.handle("link", "u1", "tok", `http://127.0.0.1:${wss.address().port}`)
    assert.equal(host.status().connected, true)
    assert.equal(connections, 1)

    host.stopForSuspend()
    assert.equal(host.status().connected, false)

    const resumePromise = host.resumeAfterSuspend()
    await deferredSaveReady
    // Suspend again while resumeAfterSuspend is paused on the deferred saveSettings().
    host.stopForSuspend()
    releaseDeferredSave()
    await resumePromise
    assert.equal(host.status().connected, false)
    assert.equal(connections, 1, "superseded resume must not dial after stopForSuspend")

    // A subsequent resume reconnects cleanly.
    await host.resumeAfterSuspend()
    assert.equal(host.status().connected, true)
    assert.equal(connections, 2)
  } finally {
    await host.close()
    wss.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})


test("egress tunnel signs auth.challenge and stops reconnecting on 4403 revocation", async () => {
  const { once } = require("node:events")
  const { CLOSE_CODE_REVOKED } = require("../src/egress-tunnel.cjs")
  const { readOrCreateDesktopDeviceId } = require("../egress-tunnel-host.cjs")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "egress-auth-test-"))
  const sharedDeviceId = readOrCreateDesktopDeviceId(dir)
  assert.ok(sharedDeviceId && sharedDeviceId.length >= 4)

  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  try {
    await once(wss, "listening")
    let serverWs = null
    const challenge =
      "ditto-host-auth-v1\nhost:11111111-2222-3333-4444-555555555555\nnonce:abcDEF0123456789_-xyz\npurpose:desktop_egress\nts:1700000000"

    let authResponseReceived = false
    wss.on("connection", (ws) => {
      serverWs = ws
      ws.send(JSON.stringify({ type: "ready", leaseId: randomUUID(), maxStreams: 16 }))
      ws.on("message", (data, isBinary) => {
        if (isBinary) return
        const msg = JSON.parse(data.toString("utf8"))
        if (msg.type === "hello") {
          ws.send(
            JSON.stringify({
              type: "auth.challenge",
              hostId: "11111111-2222-3333-4444-555555555555",
              nonce: "abcDEF0123456789_-xyz",
              purpose: "desktop_egress",
              challenge,
            })
          )
        } else if (msg.type === "auth.response") {
          assert.equal(msg.hostId, "11111111-2222-3333-4444-555555555555")
          assert.equal(msg.nonce, "abcDEF0123456789_-xyz")
          assert.equal(msg.signature, "egress-sig-ok")
          authResponseReceived = true
        }
      })
    })

    let revokedUid = ""
    const host = createEgressTunnelHost({
      userDataDir: dir,
      allowLocal: true,
      skipJwtClaimCheck: true,
      envRefreshIntervalMs: 0,
      signChallenge: (uid, ch) => {
        assert.equal(uid, "u-auth")
        assert.equal(ch, challenge)
        return "egress-sig-ok"
      },
      onRevoked: (uid) => {
        revokedUid = uid
      },
    })

    try {
      assert.equal(host.status().deviceId, sharedDeviceId)
      await host.handle("link", "u-auth", "tok", `http://127.0.0.1:${wss.address().port}`)
      assert.equal(host.status().connected, true)
      await new Promise((resolve, reject) => {
        const start = Date.now()
        const check = () => {
          if (authResponseReceived) return resolve()
          if (Date.now() - start > 2000) return reject(new Error("timed out waiting for auth.response"))
          setTimeout(check, 20)
        }
        check()
      })

      // Server revokes the device with 4403.
      serverWs.close(CLOSE_CODE_REVOKED, "host_revoked")
      await new Promise((resolve, reject) => {
        const start = Date.now()
        const check = () => {
          if (revokedUid === "u-auth") return resolve()
          if (Date.now() - start > 2000) return reject(new Error("timed out waiting for egress revoke"))
          setTimeout(check, 20)
        }
        check()
      })
      assert.equal(host.status().revoked, true)
      assert.equal(host.status().connected, false)

      // Suspend and resume must preserve the revocation latch and not reconnect.
      host.stopForSuspend()
      assert.equal(host.status().revoked, true)
      const afterWake = await host.resumeAfterSuspend()
      assert.equal(afterWake.connected, false)
      assert.equal(afterWake.revoked, true)
    } finally {
      await host.close()
    }
  } finally {
    wss.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("egress tunnel sends deviceKind, deviceName, and periodic heartbeat with heartbeat.ack handling", async () => {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  await new Promise((r) => wss.once("listening", r))

  let receivedHello = null
  const heartbeats = []
  const leaseId = randomUUID()
  const initialExpiry = "2026-12-05T20:36:30Z"
  const extendedExpiry = "2026-12-05T20:38:00Z"

  wss.on("connection", (ws) => {
    ws.send(
      JSON.stringify({
        type: "ready",
        leaseId,
        maxStreams: 64,
        initialWindow: 262144,
        heartbeatIntervalSec: 30,
        leaseTtlSec: 90,
        leaseExpiresAt: initialExpiry,
      })
    )
    ws.on("message", (data, isBinary) => {
      if (isBinary) return
      const msg = JSON.parse(data.toString("utf8"))
      if (msg.type === "hello") {
        receivedHello = msg
      } else if (msg.type === "heartbeat") {
        heartbeats.push(msg)
        ws.send(
          JSON.stringify({
            type: "heartbeat.ack",
            leaseId,
            leaseExpiresAt: extendedExpiry,
            leaseTtlSec: 90,
          })
        )
      }
    })
  })

  const client = new EgressTunnelClient({
    deviceId: "dev-registry-test",
    deviceKind: "desktop",
    deviceName: "Peyton's MacBook Pro",
    allowLocal: true,
    skipJwtClaimCheck: true,
    envRefreshIntervalMs: 0,
    registryHeartbeatIntervalMs: 40,
  })

  try {
    const connected = await client.link(
      "u-registry",
      "tok",
      `http://127.0.0.1:${wss.address().port}`
    )
    assert.equal(connected.connected, true)
    assert.equal(connected.deviceKind, "desktop")
    assert.equal(connected.leaseExpiresAt, initialExpiry)

    await new Promise((resolve, reject) => {
      const start = Date.now()
      const check = () => {
        if (receivedHello && heartbeats.length >= 1 && client.status().leaseExpiresAt === extendedExpiry) {
          return resolve()
        }
        if (Date.now() - start > 2000) {
          return reject(new Error("timed out waiting for hello + heartbeat.ack"))
        }
        setTimeout(check, 20)
      }
      check()
    })

    assert.equal(receivedHello.deviceId, "dev-registry-test")
    assert.equal(receivedHello.deviceKind, "desktop")
    assert.equal(receivedHello.deviceName, "Peyton's MacBook Pro")
    assert.equal(typeof heartbeats[0].ts, "number")
    assert.equal(heartbeats[0].activeStreams, 0)
    assert.equal(client.status().leaseExpiresAt, extendedExpiry)
  } finally {
    client.stop()
    wss.close()
  }
})
