"use strict"

const { ComputerRelay } = require("./src/computer-relay.cjs")
const { readOrCreateDesktopDeviceId } = require("./egress-tunnel-host.cjs")

const OPERATIONS = Object.freeze(["status", "link", "unlink"])
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

const ALLOWED_PROD_HOST_SUFFIXES = [".heyditto.ai", ".heyditto.dev"]
const ALLOWED_PROD_HOSTS = new Set(["heyditto.ai", "heyditto.dev"])

function isAllowedApiBase(raw, allowLocal = false) {
  if (typeof raw !== "string" || !raw.trim()) return false
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol === "https:") {
    if (ALLOWED_PROD_HOSTS.has(host)) return true
    if (ALLOWED_PROD_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return true
    }
    if (
      allowLocal &&
      (host === "localhost" || host === "127.0.0.1" || host === "::1")
    ) {
      return true
    }
    return false
  }
  if (
    allowLocal &&
    parsed.protocol === "http:" &&
    (host === "localhost" || host === "127.0.0.1" || host === "::1")
  ) {
    return true
  }
  return false
}

function createComputerRelayHost({
  userDataDir,
  getComputerService,
  emit = () => {},
  logError = () => {},
  allowLocal = false,
  getDeviceIdentity = null,
  signChallenge = null,
  onRevoked = () => {},
  WebSocketImpl,
}) {
  let deviceId = ""
  try {
    deviceId = readOrCreateDesktopDeviceId(userDataDir)
  } catch (error) {
    logError("Computer relay deviceId could not be loaded", error)
  }

  let closed = false
  let hostSeq = 0
  let connectGen = 0
  let lastCreds = null // { uid, token, apiBase } in memory only
  let relay = null
  let lastState = {
    connected: false,
    connecting: false,
    leaseID: "",
    hostId: "",
    computerId: "",
    detail: "Cloud chats are disconnected.",
    revoked: false,
    replaced: false,
    disabled: false,
    authFailed: false,
  }

  function status() {
    const base = relay ? relay.status() : lastState
    const service = getComputerService?.()
    const serviceEnabled = Boolean(service?.enabled)
    const localStopped = Boolean(service?.localPolicy?.status().localStopped)
    const state = base.connected
      ? "connected"
      : base.connecting
        ? "connecting"
        : !serviceEnabled || localStopped || base.disabled
          ? "off"
          : "disconnected"
    return {
      seq: hostSeq,
      state,
      connected: Boolean(base.connected),
      enabled: serviceEnabled && !localStopped,
      localStopped,
      leaseID: base.leaseID || "",
      hostId: base.hostId || "",
      computerId: base.computerId || "",
      deviceId,
      detail: base.detail || "Cloud chats are disconnected.",
      revoked: Boolean(base.revoked),
      replaced: Boolean(base.replaced),
      disabled: Boolean(base.disabled),
      authFailed: Boolean(base.authFailed),
    }
  }

  function publish() {
    hostSeq += 1
    try {
      emit(status())
    } catch (error) {
      logError("Computer relay status could not be sent", error)
    }
  }

  function stopRelay(detail = "Cloud chats are disconnected.", flags = {}) {
    connectGen += 1
    if (relay) {
      relay.stop(detail)
      lastState = { ...relay.status(), ...flags }
    } else {
      lastState = {
        ...lastState,
        connected: false,
        connecting: false,
        leaseID: "",
        detail,
        ...flags,
      }
    }
    publish()
  }

  async function linkWithCreds(creds) {
    const gen = ++connectGen
    if (closed || !creds) return status()
    if (!isAllowedApiBase(creds.apiBase, allowLocal)) {
      stopRelay("Refused untrusted API origin for computer relay.", {
        authFailed: true,
      })
      return status()
    }
    const service = getComputerService?.()
    if (!service || !service.enabled) {
      stopRelay("Computer Use is not enabled on this Mac.")
      return status()
    }
    if (service.localPolicy?.status().localStopped) {
      stopRelay("Local computer control is stopped on this Mac.")
      return status()
    }

    const identity =
      (typeof getDeviceIdentity === "function"
        ? await getDeviceIdentity(creds.uid)
        : null) || {}
    if (gen !== connectGen || closed) return status()

    const resolvedDeviceId = identity.deviceId || deviceId
    const resolvedHostId = identity.hostId || ""
    if (!resolvedHostId && !resolvedDeviceId) {
      stopRelay("Enroll this Mac before connecting computer relay.")
      return status()
    }
    if (!identity.hasKey && typeof signChallenge === "function") {
      stopRelay(
        "Enroll this Mac's device key before connecting computer relay."
      )
      return status()
    }

    if (relay && relay.apiBase === creds.apiBase && relay.status().connected) {
      return status()
    }
    if (relay) {
      relay.stop()
    }
    relay = new ComputerRelay({
      service,
      apiBase: creds.apiBase,
      uid: creds.uid,
      hostId: resolvedHostId,
      deviceId: resolvedDeviceId,
      keyAlg: identity.keyAlg || "",
      publicKey: identity.publicKey || "",
      signChallenge,
      onRevoked: (uid) => {
        try {
          onRevoked(uid)
        } catch (error) {
          logError("Computer relay revocation handler failed", error)
        }
      },
      onChange: (next) => {
        lastState = next
        publish()
      },
      ...(WebSocketImpl ? { WebSocketImpl } : {}),
    })

    try {
      await relay.link(creds.token)
    } catch (error) {
      logError("Computer relay link failed", error)
    }
    return status()
  }

  async function handle(operation, ...args) {
    if (closed) return { ok: false, code: "closed" }
    if (!OPERATIONS.includes(operation)) return INVALID

    if (operation === "status") {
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
      const next = await linkWithCreds(lastCreds)
      return { ok: true, value: next }
    }

    if (operation === "unlink") {
      lastCreds = null
      stopRelay("Cloud chats are disconnected.", {
        revoked: false,
        replaced: false,
        disabled: false,
        authFailed: false,
      })
      return { ok: true, value: status() }
    }

    return INVALID
  }

  return {
    handle,
    status,
    stop(reason = "Cloud chats are disconnected.") {
      stopRelay(reason)
    },
    stopForSuspend() {
      stopRelay("Mac is asleep or locked; computer relay paused.")
    },
    async resumeAfterSuspend() {
      if (closed || !lastCreds) return status()
      const current = status()
      if (current.revoked || current.replaced || current.authFailed) {
        return current
      }
      return linkWithCreds(lastCreds)
    },
    async close() {
      if (closed) return
      closed = true
      lastCreds = null
      if (relay) {
        relay.stop("Ditto Desktop is closing.")
        relay = null
      }
    },
  }
}

module.exports = {
  createComputerRelayHost,
  isAllowedApiBase,
  OPERATIONS,
}
