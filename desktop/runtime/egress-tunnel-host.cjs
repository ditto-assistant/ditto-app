"use strict"

// Residential egress tunnel host for Ditto Desktop.
// - Persists user opt-in/out in `<userData>/residential-egress.json` (0600).
// - Default enabled when Ditto Desktop is installed and signed in so the user's
//   cloud computer browser exits through their real residential network and
//   mirrors their real OS/locale/timezone.
// - Never opens any inbound port; only initiates an outbound authenticated WSS
//   connection to `/api/v5/desktop/egress/ws`.
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { EgressTunnelClient } = require("./src/egress-tunnel.cjs")
const { collectBrowserEnvironment } = require("./src/egress-env.cjs")

const OPERATIONS = Object.freeze(["status", "set-enabled", "link", "unlink"])
const SETTINGS_FILE = "residential-egress.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function readSettings(file) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) return { enabled: true }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { enabled: true }
    }
    return { enabled: parsed.enabled !== false }
  } catch {
    return { enabled: true }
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
}) {
  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  let settings = readSettings(settingsFile)
  let saving = Promise.resolve()
  let closed = false
  let lastCreds = null // { uid, token, apiBase } in memory only, never persisted

  function saveSettings(patch) {
    settings = { ...settings, ...patch }
    const write = saving.then(() => writeSettingsImpl(settingsFile, settings))
    saving = write.catch(() => {})
    return write
  }

  const client = new EgressTunnelClient({
    getEnv,
    WebSocketImpl,
    allowLocal,
    dial,
    allowedPorts,
    skipJwtClaimCheck,
    onChange: () => publish(),
  })

  function status() {
    const base = client.status()
    const enabled = settings.enabled !== false
    return {
      enabled,
      state: enabled ? base.state : "off",
      connected: enabled && base.connected,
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
    try {
      emit(status())
    } catch (error) {
      logError("Residential egress status could not be sent", error)
    }
  }

  async function connectIfEnabled() {
    if (closed || !settings.enabled || !lastCreds) return status()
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
      if (!enabled) client.stop()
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
      lastCreds = null
      client.stop()
      publish()
      return { ok: true, value: status() }
    }

    return INVALID
  }

  return {
    handle,
    status,
    stopForSuspend() {
      client.stop()
      publish()
    },
    async close() {
      if (closed) return
      closed = true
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
