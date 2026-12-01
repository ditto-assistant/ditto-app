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

function readSettings(file) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) {
      return { enabled: true, deviceId: "", needsSave: true }
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { enabled: true, deviceId: "", needsSave: true }
    }
    const rawId =
      typeof parsed.deviceId === "string" ? parsed.deviceId.trim() : ""
    const validId = SAFE_DEVICE_ID.test(rawId) ? rawId : ""
    return {
      enabled: parsed.enabled !== false,
      deviceId: validId,
      needsSave: !validId,
    }
  } catch {
    return { enabled: true, deviceId: "", needsSave: true }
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

function createEgressTunnelHost({
  userDataDir,
  emit = () => {},
  logError = () => {},
  allowLocal = false,
  getEnv = () => collectBrowserEnvironment(),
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
  let settings = {
    enabled: loaded.enabled,
    deviceId: loaded.deviceId || randomUUID(),
  }
  let saving = Promise.resolve()
  let deviceIdPersisted = !loaded.needsSave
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

  if (loaded.needsSave) {
    // Persist newly minted stable deviceId in the background so restarts and
    // reconnects identify this exact machine instead of creating duplicate slots.
    saveSettings({}).catch((error) => {
      logError("Residential egress deviceId could not be saved", error)
    })
  }

  const client = new EgressTunnelClient({
    deviceId: settings.deviceId,
    getEnv,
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
    if (closed || !settings.enabled || !lastCreds) return status()
    if (!deviceIdPersisted) {
      try {
        await saveSettings({})
      } catch (error) {
        logError("Residential egress deviceId could not be saved", error)
      }
    }
    if (gen !== connectGen || closed || !settings.enabled || !lastCreds) {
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
      if (!settings.enabled) {
        return { ok: true, value: status() }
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
      if (current.replaced) {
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
  OPERATIONS,
  SETTINGS_FILE,
}
