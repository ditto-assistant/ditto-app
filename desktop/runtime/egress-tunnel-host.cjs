"use strict"

// Residential egress tunnel host for Ditto Desktop.
// - Persists user opt-in/out and stable deviceId in `<userData>/residential-egress.json` (0600).
// - Default enabled when Ditto Desktop is installed and signed in so the user's
//   cloud computer browser exits through their real residential network and
//   mirrors their real OS/locale/timezone/hardware profile.
// - Never opens any inbound port; only initiates an outbound authenticated WSS
//   connection to `/api/v5/desktop/egress/ws`.
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { EgressTunnelClient } = require("./src/egress-tunnel.cjs")
const { collectBrowserEnvironment } = require("./src/egress-env.cjs")

const OPERATIONS = Object.freeze([
  "status",
  "set-enabled",
  "link",
  "unlink",
  "refresh-env",
])
const SETTINGS_FILE = "residential-egress.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })
const SAFE_DEVICE_ID = /^[A-Za-z0-9._-]{4,64}$/

// A missing file means the user never chose, so the default applies. A file that
// cannot be read may hold an opt-out, so the tunnel stays off.
function readSettings(file) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) {
      return { enabled: false, deviceId: "", needsSave: true }
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { enabled: false, deviceId: "", needsSave: true }
    }
    const rawId =
      typeof parsed.deviceId === "string" ? parsed.deviceId.trim() : ""
    const validId = SAFE_DEVICE_ID.test(rawId) ? rawId : ""
    return {
      enabled: parsed.enabled === undefined || parsed.enabled === true,
      deviceId: validId,
      needsSave: !validId,
    }
  } catch (error) {
    return { enabled: error?.code === "ENOENT", deviceId: "", needsSave: true }
  }
}

async function writeSettings(file, value) {
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    await fsp.writeFile(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600 })
    await fsp.rename(tmp, file)
  } finally {
    await fsp.rm(tmp, { force: true })
  }
}

function readOrCreateDesktopDeviceId(userDataDir) {
  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  const loaded = readSettings(settingsFile)
  if (loaded.deviceId) return loaded.deviceId
  const next = { enabled: loaded.enabled, deviceId: randomUUID() }
  const tmp = `${settingsFile}.${randomUUID()}.tmp`
  try {
    fs.mkdirSync(userDataDir, { recursive: true })
    fs.writeFileSync(tmp, `${JSON.stringify(next)}\n`, { mode: 0o600 })
    fs.renameSync(tmp, settingsFile)
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // Ignore cleanup error.
    }
    throw error
  }
  return next.deviceId
}

function createEgressTunnelHost({
  userDataDir,
  emit = () => {},
  logError = () => {},
  allowLocal = false,
  getEnv = () => collectBrowserEnvironment(),
  signChallenge = null,
  onRevoked = () => {},
  WebSocketImpl,
  dial,
  allowedPorts,
  skipJwtClaimCheck = false,
  writeSettings: writeSettingsImpl = writeSettings,
  maxOpensPerHost,
  hostRateWindowMs,
  envRefreshIntervalMs,
}) {
  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  const loaded = readSettings(settingsFile)
  let initialDeviceId = loaded.deviceId
  let deviceIdPersisted = !loaded.needsSave
  if (!initialDeviceId) {
    // Use the shared synchronous persistence path when default writer is in use
    // so identity and egress cannot mint different device IDs on first startup.
    if (writeSettingsImpl === writeSettings) {
      try {
        initialDeviceId = readOrCreateDesktopDeviceId(userDataDir)
        deviceIdPersisted = true
      } catch (error) {
        logError("Residential egress deviceId could not be saved", error)
        initialDeviceId = randomUUID()
        deviceIdPersisted = false
      }
    } else {
      initialDeviceId = randomUUID()
      deviceIdPersisted = false
    }
  }
  let settings = {
    enabled: loaded.enabled,
    deviceId: initialDeviceId,
  }
  let saving = Promise.resolve()
  let closed = false
  let lastCreds = null // { uid, token, apiBase } in memory only, never persisted

  function saveSettings(patch) {
    settings = { ...settings, ...patch }
    const write = saving.then(async () => {
      await writeSettingsImpl(settingsFile, settings)
      deviceIdPersisted = true
    })
    saving = write.catch(() => {})
    return write
  }

  if (!deviceIdPersisted && writeSettingsImpl !== writeSettings) {
    // Persist newly minted stable deviceId in the background when a custom
    // writer is injected (e.g. unit tests verifying write-failure handling).
    saveSettings({}).catch((error) => {
      logError("Residential egress deviceId could not be saved", error)
    })
  }

  const client = new EgressTunnelClient({
    deviceId: settings.deviceId,
    deviceKind: "desktop",
    deviceName: typeof os.hostname === "function" ? os.hostname() : "",
    getEnv,
    signChallenge,
    onRevoked,
    WebSocketImpl,
    allowLocal,
    dial,
    allowedPorts,
    skipJwtClaimCheck,
    ...(maxOpensPerHost !== undefined ? { maxOpensPerHost } : {}),
    ...(hostRateWindowMs !== undefined ? { hostRateWindowMs } : {}),
    ...(envRefreshIntervalMs !== undefined ? { envRefreshIntervalMs } : {}),
    onChange: () => publish(),
  })

  let hostSeq = 0
  let connectGen = 0

  function status() {
    const base = client.status()
    const enabled = settings.enabled !== false
    return {
      seq: (base.seq || 0) + hostSeq,
      enabled,
      state: enabled ? base.state : "off",
      connected: enabled && base.connected,
      replaced: enabled && Boolean(base.replaced),
      revoked: Boolean(base.revoked),
      authFailed: Boolean(base.authFailed),
      deviceId: settings.deviceId,
      deviceKind: base.deviceKind || "desktop",
      leaseExpiresAt: enabled ? base.leaseExpiresAt || "" : "",
      activeStreams: enabled ? base.activeStreams : 0,
      totalStreams: base.totalStreams,
      bytesSent: base.bytesSent,
      bytesReceived: base.bytesReceived,
      timezone: base.env.timezone,
      locale: base.env.locale,
      platform: base.env.platform,
    }
  }

  function publish() {
    hostSeq += 1
    try {
      emit(status())
    } catch (error) {
      logError("Residential egress status could not be sent", error)
    }
  }

  async function connectIfEnabled() {
    const gen = connectGen
    const current = client.status()
    if (
      closed ||
      !settings.enabled ||
      !lastCreds ||
      current.revoked ||
      current.authFailed
    ) {
      return status()
    }
    if (!deviceIdPersisted) {
      try {
        await saveSettings({})
      } catch (error) {
        logError("Residential egress deviceId could not be saved", error)
      }
    }
    const afterSave = client.status()
    if (
      gen !== connectGen ||
      closed ||
      !settings.enabled ||
      !lastCreds ||
      afterSave.revoked ||
      afterSave.authFailed
    ) {
      return status()
    }
    try {
      await client.link(lastCreds.uid, lastCreds.token, lastCreds.apiBase)
    } catch (error) {
      logError("Residential egress link failed", error)
    }
    return status()
  }

  async function handle(operation, ...args) {
    if (closed) return { ok: false, code: "closed" }
    if (!OPERATIONS.includes(operation)) return INVALID

    if (operation === "status") {
      return { ok: true, value: status() }
    }

    if (operation === "set-enabled") {
      if (typeof args[0] !== "boolean") return INVALID
      const enabled = args[0]
      if (!enabled) {
        connectGen += 1
        client.stop()
      } else if (client.status().authFailed) {
        // Explicit user action clears an auth-signing failure latch so they can retry.
        client.stop()
      }
      await saveSettings({ enabled })
      if (!enabled) {
        publish()
        return { ok: true, value: status() }
      }
      await connectIfEnabled()
      publish()
      return { ok: true, value: status() }
    }

    if (operation === "link") {
      const [uid, token, apiBase] = args
      if (
        typeof uid !== "string" ||
        typeof token !== "string" ||
        typeof apiBase !== "string"
      ) {
        return INVALID
      }
      lastCreds = { uid, token, apiBase }
      const current = client.status()
      if (!settings.enabled || current.revoked) {
        return { ok: true, value: status() }
      }
      if (current.authFailed) {
        client.stop()
      }
      await connectIfEnabled()
      return { ok: true, value: status() }
    }

    if (operation === "unlink") {
      connectGen += 1
      lastCreds = null
      client.stop()
      publish()
      return { ok: true, value: status() }
    }

    if (operation === "refresh-env") {
      client.refreshEnv()
      return { ok: true, value: status() }
    }

    return INVALID
  }

  return {
    handle,
    status,
    stopForSuspend() {
      connectGen += 1
      const current = client.status()
      client.stop({
        replaced: Boolean(current.replaced),
        revoked: Boolean(current.revoked),
        authFailed: Boolean(current.authFailed),
        closeCode: current.closeCode || 0,
      })
      publish()
    },
    async resumeAfterSuspend() {
      if (closed || !settings.enabled) return status()
      const current = client.status()
      if (current.connected) {
        client.refreshEnv()
        return status()
      }
      if (current.replaced || current.revoked || current.authFailed) {
        return status()
      }
      // Wake from sleep: reconnect promptly if credentials are still valid, or
      // emit disconnected so DesktopEgressController refreshes the Firebase token.
      await connectIfEnabled()
      publish()
      return status()
    },
    refreshEnv() {
      client.refreshEnv()
      return status()
    },
    async close() {
      if (closed) return
      closed = true
      connectGen += 1
      lastCreds = null
      client.stop()
      await saving
    },
  }
}

module.exports = {
  createEgressTunnelHost,
  readOrCreateDesktopDeviceId,
  OPERATIONS,
  SETTINGS_FILE,
}
