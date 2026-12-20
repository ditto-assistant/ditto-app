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
  "complete-vault",
  "deny-request",
])
const SETTINGS_FILE = "security-keys.json"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function readSettings(file, defaultEnabled) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) {
      // Fail closed if the persisted settings file is corrupt or oversized so
      // an opted-out user is never silently re-enabled.
      return { enabled: false }
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { enabled: false }
    }
    return { enabled: Boolean(parsed.enabled) }
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { enabled: defaultEnabled }
    }
    return { enabled: false }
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
  confirmVault = async () => false,
  getParentWindowHandle = () => "",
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
  let suspended = false
  let lastCreds = null // { uid, token, apiBase } in memory only, never persisted
  let reconnectTimer = null
  let reconnectAttempts = 0

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const MAX_RECONNECT_ATTEMPTS = 12

  function isDeterministicLinkError(error) {
    const msg = String(error?.message || "")
    return /missing credentials|sign in again|not allowed|invalid .*url|token.*does not match|\b401\b|\b403\b/i.test(
      msg
    )
  }

  function scheduleReconnect() {
    if (
      closed ||
      suspended ||
      !supported ||
      !settings.enabled ||
      !lastCreds ||
      reconnectTimer ||
      reconnectAttempts >= MAX_RECONNECT_ATTEMPTS
    ) {
      return
    }
    const delays = [2_000, 5_000, 15_000, 30_000, 60_000]
    const baseDelay = delays[Math.min(reconnectAttempts, delays.length - 1)]
    const jitter = Math.floor(Math.random() * Math.min(1_000, baseDelay * 0.2))
    const delay = baseDelay + jitter
    reconnectAttempts += 1
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connectIfEnabled()
    }, delay)
    reconnectTimer.unref?.()
  }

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

  // Reconstruct client data from the validated request, never from a hash
  // supplied by a page. The renderer can return only public ceremony data.
  function vaultRequest(r) {
    if (
      !lastCreds ||
      r.crossOrigin ||
      r.authenticatorSelection?.authenticatorAttachment === "platform" ||
      r.attestation === "enterprise" ||
      (r.operation === "create" &&
        !r.pubKeyCredParams?.some((p) => p.alg === -7))
    )
      return undefined
    return {
      uid: lastCreds.uid,
      clientDataJSON: policy.buildClientDataJSON(r).clientDataJSONBase64URL,
      userHandle: r.user?.id,
      allow: (r.allowCredentials || []).map((item) => item.id),
      exclude: (r.excludeCredentials || []).map((item) => item.id),
    }
  }

  function pendingSummary() {
    if (!pending) return null
    const r = pending.request
    return {
      requestId: r.requestId,
      vault:
        pending.phase === "awaiting_approval" ? vaultRequest(r) : undefined,
      operation: r.operation,
      origin: r.origin,
      crossOrigin: Boolean(r.crossOrigin),
      rpId: r.rpId,
      rpName: r.rpName || "",
      userName: r.user?.name || "",
      userVerification: r.userVerification || "preferred",
      phase: pending.phase, // "awaiting_approval" | "touch_required" | "pin_required" | "working"
      requestedAt: pending.requestedAt,
      ...(pending.pinError ? { pinError: pending.pinError } : {}),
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
    onChange: () => {
      if (client.status().connected) {
        reconnectAttempts = 0
        clearReconnectTimer()
      }
      publish()
    },
    onDrop: () => {
      scheduleReconnect()
    },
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
      const requestTimeoutMs = Math.max(
        10_000,
        Math.min(120_000, Number(req.timeoutMs) || policy.DEFAULT_TIMEOUT_MS)
      )
      const requestDeadline = Date.now() + requestTimeoutMs
      const awaitUserDecision = (phase, pinError = "") =>
        new Promise((resolve) => {
          const remainingMs = requestDeadline - Date.now()
          if (remainingMs <= 0) {
            resolve({ approved: false, reason: "timeout" })
            return
          }
          let settled = false
          const finishDecision = (val) => {
            if (settled) return
            settled = true
            clearTimeout(decisionTimer)
            resolve(val)
          }
          const decisionTimer = setTimeout(() => {
            if (pending && pending.request.requestId === req.requestId) {
              clearPending("timeout")
            } else {
              finishDecision({ approved: false, reason: "timeout" })
            }
          }, remainingMs)
          decisionTimer.unref?.()
          pending = {
            request: req,
            phase,
            pinError,
            requestedAt: pending?.requestedAt || Date.now(),
            requestDeadline,
            resolveDecision: finishDecision,
            abortController,
          }
          publish()
          try {
            onPrompt(pendingSummary())
          } catch {
            // ignore prompt attention failure
          }
        })

      try {
        let decision = await awaitUserDecision("awaiting_approval")
        const maxPinAttempts = 3
        for (let attempt = 0; attempt < maxPinAttempts; attempt++) {
          if (!decision?.approved) {
            return {
              ok: false,
              errorName: "NotAllowedError",
              errorCode: decision?.reason || "user_denied",
              error: "Security key use was denied.",
            }
          }

          if (pending?.request.requestId === req.requestId) {
            pending.phase = "working"
            pending.pinError = ""
            publish()
          }

          if (decision.credential) {
            if (
              abortController.signal.aborted ||
              pending?.request !== req ||
              Date.now() >= requestDeadline ||
              closed ||
              suspended ||
              !settings.enabled ||
              lastCreds?.uid !== decision.uid
            ) {
              return {
                ok: false,
                errorName: "NotAllowedError",
                errorCode: "cancelled",
                onDelivery: decision.onDelivery,
              }
            }
            return {
              ok: true,
              credential: decision.credential,
              onDelivery: decision.onDelivery,
            }
          }
          const parentHwnd =
            typeof getParentWindowHandle === "function"
              ? getParentWindowHandle() || undefined
              : undefined
          const result = await authDriver.execute({
            request: req,
            pin: decision.pin,
            parentHwnd,
            signal: abortController.signal,
            onProgress: (event) => {
              if (!pending || pending.request.requestId !== req.requestId)
                return
              if (event === "touch_required") {
                pending.phase = "touch_required"
                publish()
              }
            },
          })

          // Recoverable PIN prompt: if the security key requires a PIN or rejected
          // an invalid PIN, re-prompt the user so they can enter/retry the PIN.
          if (
            !result?.ok &&
            (result?.errorCode === "pin_required" ||
              result?.errorCode === "pin_invalid") &&
            !abortController.signal.aborted &&
            attempt + 1 < maxPinAttempts
          ) {
            const errMsg =
              result.errorCode === "pin_invalid"
                ? "Incorrect security key PIN. Please try again."
                : "This security key requires a PIN to continue."
            decision = await awaitUserDecision("pin_required", errMsg)
            continue
          }

          if (
            !result?.ok &&
            result?.errorCode === "pin_invalid" &&
            !abortController.signal.aborted
          ) {
            return {
              ok: false,
              errorName: "NotAllowedError",
              errorCode: "pin_invalid",
              error: "Too many invalid PIN attempts.",
            }
          }

          return result
        }
        return {
          ok: false,
          errorName: "NotAllowedError",
          errorCode: "pin_invalid",
          error: "Too many invalid PIN attempts.",
        }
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
    const helperAvailable =
      typeof authDriver.helperAvailable === "function"
        ? Boolean(authDriver.helperAvailable())
        : supported
    return {
      supported,
      platform: base.platform,
      enabled,
      state: !supported ? "unsupported" : enabled ? base.state : "off",
      connected: enabled && base.connected,
      helperAvailable,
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
      if (!isDeterministicLinkError(error)) {
        scheduleReconnect()
      }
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
        clearReconnectTimer()
        clearPending("disabled")
        client.stop()
      }
      await saveSettings({ enabled })
      if (!enabled) {
        publish()
        return { ok: true, value: status() }
      }
      reconnectAttempts = 0
      clearReconnectTimer()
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
      const credsChanged =
        !lastCreds ||
        lastCreds.uid !== uid ||
        lastCreds.token !== token ||
        lastCreds.apiBase !== apiBase
      if (lastCreds && (lastCreds.uid !== uid || lastCreds.apiBase !== apiBase))
        clearPending("signed_out")
      lastCreds = { uid, token, apiBase }
      suspended = false
      if (credsChanged) {
        reconnectAttempts = 0
      }
      clearReconnectTimer()
      if (!supported || !settings.enabled) {
        return { ok: true, value: status() }
      }
      await connectIfEnabled()
      return { ok: true, value: status() }
    }

    if (operation === "unlink") {
      lastCreds = null
      reconnectAttempts = 0
      clearReconnectTimer()
      clearPending("signed_out")
      client.stop()
      publish()
      return { ok: true, value: status() }
    }

    if (operation === "complete-vault") {
      const [id, uid, answer] = args
      if (
        !pending ||
        pending.phase !== "awaiting_approval" ||
        pending.confirming ||
        pending.abortController.signal.aborted ||
        Date.now() >= pending.requestDeadline ||
        !pending.resolveDecision ||
        pending.request.requestId !== id ||
        closed ||
        suspended ||
        !settings.enabled
      )
        return INVALID
      const req = pending.request
      const vault = vaultRequest(req)
      if (
        !vault ||
        uid !== vault.uid ||
        answer?.clientDataJSON !== vault.clientDataJSON
      )
        return INVALID
      const field = (value) =>
        typeof value === "string" &&
        value.length <= 16384 &&
        /^[a-zA-Z0-9_-]+$/.test(value)
      if (!field(answer.id) || !field(answer.authenticatorData)) return INVALID
      const credential = {
        type: "public-key",
        id: answer.id,
        rawId: answer.id,
        clientDataJSON: vault.clientDataJSON,
        authenticatorAttachment: "cross-platform",
        authenticatorData: answer.authenticatorData,
      }
      if (req.operation === "create") {
        if (
          !field(answer.attestationObject) ||
          !field(answer.publicKey) ||
          vault.exclude.includes(answer.id)
        )
          return INVALID
        Object.assign(credential, {
          publicKeyAlgorithm: -7,
          publicKey: answer.publicKey,
          attestationObject: answer.attestationObject,
          transports: ["hybrid"],
        })
      } else {
        if (
          !field(answer.signature) ||
          !field(answer.userHandle) ||
          (vault.allow.length && !vault.allow.includes(answer.id))
        )
          return INVALID
        Object.assign(credential, {
          signature: answer.signature,
          userHandle: answer.userHandle,
        })
      }
      // A renderer response is data, never evidence of approval. Confirm
      // the validated request in the main process and pin this exact attempt.
      const attempt = pending
      const signal = attempt.abortController.signal
      attempt.confirming = true
      let approved = false
      try {
        approved =
          (await confirmVault({
            operation: req.operation,
            origin: req.origin,
            rpId: req.rpId,
            signal,
          })) === true
      } catch {
        // No native dialog, no approval.
      }
      if (pending !== attempt) return INVALID
      if (
        !approved ||
        signal.aborted ||
        Date.now() >= attempt.requestDeadline ||
        lastCreds?.uid !== uid ||
        closed ||
        suspended ||
        !settings.enabled ||
        !attempt.resolveDecision
      ) {
        clearPending("cancelled")
        return INVALID
      }
      const finish = attempt.resolveDecision
      attempt.resolveDecision = null
      attempt.phase = "working"
      // The browser relay has no RP receipt. Only acknowledge a response
      // that passed the final host checks and was queued on the live socket.
      const delivered = await new Promise((onDelivery) => {
        finish({ approved: true, uid, credential, onDelivery })
      })
      return delivered ? { ok: true, value: status() } : INVALID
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
      if (pending.confirming || !pending.resolveDecision) {
        return { ok: false, code: "already-decided", value: status() }
      }
      let pin
      if (opts && typeof opts === "object" && typeof opts.pin === "string") {
        if (Buffer.byteLength(opts.pin, "utf8") > 63) {
          return { ok: false, code: "pin-too-long", value: status() }
        }
        pin = opts.pin
      }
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
      suspended = true
      clearReconnectTimer()
      clearPending("suspended")
      client.stop()
      publish()
    },
    async resumeFromSuspend() {
      if (closed) return
      suspended = false
      reconnectAttempts = 0
      clearReconnectTimer()
      await connectIfEnabled()
      publish()
    },
    async close() {
      if (closed) return
      closed = true
      lastCreds = null
      clearReconnectTimer()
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
