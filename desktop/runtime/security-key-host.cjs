"use strict"

// Hardware security key passthrough host for Ditto Desktop.
// - Persists user opt-in/out in `<userData>/security-keys.json` (0600).
// - Default enabled on macOS and Windows; unsupported on Linux (matches Grok Bot).
// - Every single hardware security key use requires explicit interactive user
//   approval in Ditto Desktop before touching the plugged-in key.
// - Never opens any inbound port; only initiates an outbound authenticated WSS
//   connection to `/api/v5/desktop/security-keys/ws`.
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const policy = require("./src/security-key-policy.cjs")
const { SecurityKeyBridgeClient } = require("./src/security-key-client.cjs")
const {
  createHardwareKeyAuthenticator,
} = require("./src/security-key-authenticator.cjs")

const OPERATIONS = Object.freeze([
  "status",
  "set-enabled",
  "link",
  "unlink",
  "approve-request",
  "deny-request",
])
const SETTINGS_FILE = "security-keys.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function readSettings(file, defaultEnabled) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024)
      return { enabled: defaultEnabled }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { enabled: defaultEnabled }
    }
    return { enabled: Boolean(parsed.enabled) }
  } catch {
    return { enabled: defaultEnabled }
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

function createSecurityKeyHost({
  userDataDir,
  platform = process.platform,
  appPath,
  resourcesPath,
  emit = () => {},
  onPrompt = () => {},
  logError = () => {},
  allowLocal = false,
  WebSocketImpl,
  skipJwtClaimCheck = false,
  authenticator,
  writeSettings: writeSettingsImpl = writeSettings,
}) {
  const supported = policy.isPlatformSupported(platform)
  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  let settings = supported
    ? readSettings(settingsFile, true)
    : { enabled: false }
  let saving = Promise.resolve()
  let closed = false
  let lastCreds = null // { uid, token, apiBase } in memory only, never persisted

  const authDriver =
    authenticator ||
    createHardwareKeyAuthenticator({ platform, appPath, resourcesPath })

  // Strictly at most 1 pending user approval / hardware key ceremony at a time.
  let pending = null // { request, stage, resolveDecision, abortController }

  function saveSettings(patch) {
    settings = { ...settings, ...patch }
    const write = saving.then(() => writeSettingsImpl(settingsFile, settings))
    saving = write.catch(() => {})
    return write
  }

  function pendingSummary() {
    if (!pending) return null
    const r = pending.request
    return {
      requestId: r.requestId,
      operation: r.operation,
      origin: r.origin,
      topOrigin: r.topOrigin,
      crossOrigin: r.crossOrigin,
      rpId: r.rpId,
      rpName: r.rpName,
      userName: r.user?.name || "",
      userDisplayName: r.user?.displayName || "",
      userVerification: r.userVerification,
      stage: pending.stage, // "awaiting_approval" | "waiting_for_key" | "pin_required"
      timeoutMs: r.timeoutMs,
      createdAt: pending.createdAt,
    }
  }

  function clearPending(reason) {
    if (!pending) return
    const cur = pending
    pending = null
    try {
      cur.abortController?.abort()
    } catch {
      // ignore
    }
    if (cur.resolveDecision) {
      const fn = cur.resolveDecision
      cur.resolveDecision = null
      fn({ approved: false, reason: reason || "cancelled" })
    }
    publish()
  }

  const client = new SecurityKeyBridgeClient({
    platform,
    allowLocal,
    skipJwtClaimCheck,
    WebSocketImpl,
    onChange: () => publish(),
    onCancel: (requestId, reason) => {
      if (pending && pending.request.requestId === requestId) {
        clearPending(reason)
      }
    },
    onRequest: async (req) => {
      if (closed || !supported || !settings.enabled) {
        return {
          ok: false,
          errorName: "NotAllowedError",
          errorCode: "disabled",
          error: "Hardware security key passthrough is turned off.",
        }
      }
      if (pending) {
        return {
          ok: false,
          errorName: "NotAllowedError",
          errorCode: "request_in_progress",
          error:
            "Another security key request is already waiting for approval.",
        }
      }

      const abortController = new AbortController()
      const decisionPromise = new Promise((resolve) => {
        pending = {
          request: req,
          stage: "awaiting_approval",
          createdAt: Date.now(),
          resolveDecision: resolve,
          abortController,
        }
      })

      publish()
      try {
        onPrompt(pendingSummary())
      } catch {
        // ignore prompt attention failure
      }

      const decision = await decisionPromise
      if (!decision?.approved) {
        if (pending?.request.requestId === req.requestId) {
          pending = null
          publish()
        }
        return {
          ok: false,
          errorName: "NotAllowedError",
          errorCode: decision?.reason || "user_denied",
          error: "Security key use was denied.",
        }
      }

      if (pending?.request.requestId === req.requestId) {
        pending.stage = "waiting_for_key"
        publish()
      }

      try {
        const result = await authDriver.execute({
          request: req,
          pin: decision.pin,
          signal: abortController.signal,
          onProgress: (event) => {
            if (!pending || pending.request.requestId !== req.requestId) return
            if (event === "pin_required") {
              pending.stage = "pin_required"
              publish()
            } else if (event === "touch_required") {
              pending.stage = "waiting_for_key"
              publish()
            }
          },
        })
        return result
      } finally {
        if (pending?.request.requestId === req.requestId) {
          pending = null
          publish()
        }
      }
    },
  })

  function status() {
    const base = client.status()
    const enabled = supported && settings.enabled === true
    return {
      supported,
      platform: base.platform,
      enabled,
      state: !supported ? "unsupported" : enabled ? base.state : "off",
      connected: enabled && base.connected,
      busy: Boolean(pending),
      pendingRequest: pendingSummary(),
    }
  }

  function publish() {
    try {
      emit(status())
    } catch (error) {
      logError("Security key bridge status could not be sent", error)
    }
  }

  async function connectIfEnabled() {
    if (closed || !supported || !settings.enabled || !lastCreds) return status()
    try {
      await client.link(lastCreds.uid, lastCreds.token, lastCreds.apiBase)
    } catch (error) {
      logError("Security key bridge link failed", error)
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
      if (!supported) {
        return { ok: false, code: "unsupported-platform", value: status() }
      }
      const enabled = args[0]
      if (!enabled) {
        clearPending("disabled")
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
      if (!supported || !settings.enabled) {
        return { ok: true, value: status() }
      }
      await connectIfEnabled()
      return { ok: true, value: status() }
    }

    if (operation === "unlink") {
      lastCreds = null
      clearPending("signed_out")
      client.stop()
      publish()
      return { ok: true, value: status() }
    }

    if (operation === "approve-request") {
      const [requestId, opts] = args
      if (
        typeof requestId !== "string" ||
        !pending ||
        pending.request.requestId !== requestId
      ) {
        return { ok: false, code: "no-matching-request", value: status() }
      }
      if (!pending.resolveDecision) {
        return { ok: false, code: "already-decided", value: status() }
      }
      const pin =
        opts && typeof opts === "object" && typeof opts.pin === "string"
          ? opts.pin.slice(0, 64)
          : undefined
      const resolve = pending.resolveDecision
      pending.resolveDecision = null
      resolve({ approved: true, pin })
      return { ok: true, value: status() }
    }

    if (operation === "deny-request") {
      const [requestId] = args
      if (
        typeof requestId !== "string" ||
        !pending ||
        pending.request.requestId !== requestId
      ) {
        return { ok: false, code: "no-matching-request", value: status() }
      }
      clearPending("user_denied")
      return { ok: true, value: status() }
    }

    return INVALID
  }

  return {
    handle,
    status,
    stopForSuspend() {
      clearPending("suspended")
      client.stop()
      publish()
    },
    async close() {
      if (closed) return
      closed = true
      lastCreds = null
      clearPending("closed")
      client.stop()
      await saving
    },
  }
}

module.exports = {
  createSecurityKeyHost,
  OPERATIONS,
  SETTINGS_FILE,
}
