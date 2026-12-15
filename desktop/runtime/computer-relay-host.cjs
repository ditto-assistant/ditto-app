"use strict"

const { randomUUID } = require("node:crypto")
const { createHelperScreenSource } = require("./src/helper-screen-source.cjs")
const { ComputerRelay } = require("./src/computer-relay.cjs")
const { ComputerLiveStreamManager } = require("./src/computer-live-stream.cjs")
const { readOrCreateDesktopDeviceId } = require("./egress-tunnel-host.cjs")

const OPERATIONS = Object.freeze([
  "status",
  "link",
  "unlink",
  "update-token",
  "token",
])
const CONTROL_ACTIONS = new Set(["take-over", "hand-back", "resume"])
// How long a token request waits for the renderer before the last token is used.
const TOKEN_REQUEST_MS = 10_000
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

const TRUSTED_API_HOST_RE =
  /^(?:api|staging-api|(?:pr|be|br)-\d+-api)\.heyditto\.ai$/

function isAllowedApiBase(raw, allowLocal = false) {
  if (typeof raw !== "string" || !raw.trim()) return false
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    return false
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  const trusted =
    parsed.protocol === "https:" &&
    TRUSTED_API_HOST_RE.test(host) &&
    !parsed.port
  const local =
    allowLocal &&
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    (host === "localhost" || host === "127.0.0.1" || host === "::1")
  return trusted || local
}

// A relay bearer token: 20..10000 characters with no CR/LF, so it cannot
// smuggle extra header lines into the relay handshake.
function isValidRelayToken(token) {
  return (
    typeof token === "string" &&
    token.length >= 20 &&
    token.length <= 10_000 &&
    !/[\r\n]/.test(token)
  )
}

function createComputerRelayHost({
  userDataDir,
  getComputerService,
  getBrowserDriver = null,
  getVideoService = null,
  emit = () => {},
  logError = () => {},
  allowLocal = false,
  getDeviceIdentity = null,
  signChallenge = null,
  onRevoked = () => {},
  captureScreen = null,
  helperImage = null,
  getScreenPermissionStatus = null,
  getAccessibilityStatus = null,
  getSystemIdleTime = null,
  onPermissionLapse = () => {},
  onLiveViewIndicator = () => {},
  fetchImpl = typeof fetch === "function" ? fetch : null,
  WebSocketImpl,
}) {
  let deviceId = ""
  try {
    deviceId = readOrCreateDesktopDeviceId(userDataDir)
  } catch (error) {
    logError("Computer relay deviceId could not be loaded", error)
  }

  let closed = false
  let suspended = false
  let hostSeq = 0
  let connectGen = 0
  let controlSeq = 0
  let lastCreds = null // { uid, token, apiBase } in memory only
  const pendingTokens = new Map() // requestId -> { uid, apiBase, settle }
  let relay = null
  let currentLiveStream = null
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

  function videoService() {
    return typeof getVideoService === "function" ? getVideoService() : null
  }

  function status() {
    const base = relay ? relay.status() : lastState
    const service = getComputerService?.()
    const browserDriver =
      typeof getBrowserDriver === "function" ? getBrowserDriver() : null
    const video = videoService()
    // Video Studio alone also keeps the relay up (video_* tools only).
    const serviceEnabled = Boolean(
      service?.enabled || browserDriver?.enabled || video?.enabled
    )
    const localStopped = Boolean(
      (
        service?.localPolicy ||
        browserDriver?.localPolicy ||
        video?.localPolicy
      )?.status().localStopped
    )
    const state = base.connected
      ? "connected"
      : base.connecting
        ? "connecting"
        : !serviceEnabled || localStopped || base.disabled || suspended
          ? "off"
          : "disconnected"
    return {
      seq: hostSeq,
      state,
      connected: Boolean(base.connected),
      enabled: serviceEnabled && !localStopped,
      localStopped,
      suspended,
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

  // Asks the renderer, the relay's token source, for a current ID token. The
  // link token lasts about an hour, so Video Studio asks before each cloud
  // call. Resolves null when no answer arrives in time, or at once when no
  // renderer received the request.
  function requestFreshCredentials() {
    if (closed || !lastCreds) return Promise.resolve(null)
    const { uid, apiBase } = lastCreds
    const requestId = randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(null), TOKEN_REQUEST_MS)
      timer.unref?.()
      function settle(value) {
        clearTimeout(timer)
        pendingTokens.delete(requestId)
        resolve(value)
      }
      pendingTokens.set(requestId, { uid, apiBase, settle })
      try {
        // emit reports how many renderers it reached. With none, nothing can
        // answer: settle now and keep the last token rather than wait.
        const delivered = emit({ type: "token-request", requestId })
        if (delivered === 0) settle(null)
      } catch (error) {
        logError("Computer relay token request could not be sent", error)
        settle(null)
      }
    })
  }

  function dropTokenRequests() {
    for (const pending of [...pendingTokens.values()]) pending.settle(null)
  }

  function publish() {
    hostSeq += 1
    try {
      emit(status())
    } catch (error) {
      logError("Computer relay status could not be sent", error)
    }
  }

  function stopRelay(
    detail = "Cloud chats are disconnected.",
    flags = {},
    dropRelay = false
  ) {
    connectGen += 1
    if (relay) {
      relay.stop(detail, flags)
      lastState = { ...relay.status(), ...flags }
      if (dropRelay) {
        relay = null
        currentLiveStream = null
      }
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
    if (suspended) return status()
    if (!isAllowedApiBase(creds.apiBase, allowLocal)) {
      stopRelay("Refused untrusted API origin for computer relay.", {
        authFailed: true,
      })
      return status()
    }
    const service = getComputerService?.()
    const browserDriver =
      typeof getBrowserDriver === "function" ? getBrowserDriver() : null
    const video = videoService()
    const policy =
      service?.localPolicy || browserDriver?.localPolicy || video?.localPolicy
    if (policy?.status().localStopped) {
      stopRelay("Local computer control is stopped on this Mac.")
      return status()
    }
    if (!service?.enabled && !browserDriver?.enabled && !video?.enabled) {
      stopRelay("Computer Use is not enabled on this Mac.")
      return status()
    }
    // Narration and Library delivery call the API with the same token, and
    // ask for a current one before each call.
    video?.setAccount?.(creds.uid)
    video?.setCredentials?.({ token: creds.token, apiBase: creds.apiBase })
    video?.setCredentialRefresher?.(requestFreshCredentials)

    const identity =
      (typeof getDeviceIdentity === "function"
        ? await getDeviceIdentity(creds.uid)
        : null) || {}
    if (gen !== connectGen || closed || suspended) return status()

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

    if (
      relay &&
      relay.uid === creds.uid &&
      relay.apiBase === creds.apiBase &&
      relay.status().connected
    ) {
      return status()
    }
    if (relay) {
      // A re-link replaces the relay, not Video Studio: keep its jobs.
      relay.stop(undefined, { keepJobs: true })
    }
    const liveStream = new ComputerLiveStreamManager({
      hostId: resolvedHostId,
      send: (payload) => {
        relay?.sendFrame(payload)
      },
      captureScreen,
      getScreenPermissionStatus,
      getAccessibilityStatus: helperImage
        ? async () => Boolean((await service?.status())?.accessibility)
        : getAccessibilityStatus,
      getSystemIdleTime,
      onPermissionLapse,
      onIndicatorChange: (indicator) => {
        try {
          onLiveViewIndicator(indicator)
        } catch (error) {
          logError("Live view indicator update failed", error)
        }
      },
      logError,
    })
    if (helperImage) {
      liveStream.registerSource(
        "screen",
        createHelperScreenSource(service, helperImage)
      )
    }
    if (
      browserDriver &&
      typeof browserDriver.createLiveViewSource === "function"
    ) {
      liveStream.registerSource("browser", browserDriver.createLiveViewSource())
    }
    currentLiveStream = liveStream
    relay = new ComputerRelay({
      service,
      browserDriver,
      apiBase: creds.apiBase,
      uid: creds.uid,
      hostId: resolvedHostId,
      deviceId: resolvedDeviceId,
      keyAlg: identity.keyAlg || "",
      publicKey: identity.publicKey || "",
      signChallenge,
      liveStream,
      videoService: video,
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

    if (operation === "update-token") {
      const [uid, token, apiBase] = args
      if (
        typeof uid !== "string" ||
        !isValidRelayToken(token) ||
        typeof apiBase !== "string" ||
        !isAllowedApiBase(apiBase, allowLocal)
      ) {
        return INVALID
      }
      if (
        !lastCreds ||
        lastCreds.uid !== uid ||
        lastCreds.apiBase !== apiBase
      ) {
        return {
          ok: false,
          code: "credentials_mismatch",
          error: "Relay credentials do not match the active link.",
        }
      }
      lastCreds = { uid, token, apiBase }
      videoService()?.setCredentials?.({ token, apiBase })
      return { ok: true, value: status() }
    }

    if (operation === "token") {
      const [requestId, uid, token, apiBase] = args
      if (
        typeof requestId !== "string" ||
        typeof uid !== "string" ||
        !isValidRelayToken(token) ||
        typeof apiBase !== "string" ||
        !isAllowedApiBase(apiBase, allowLocal)
      ) {
        return INVALID
      }
      const pending = pendingTokens.get(requestId)
      if (!pending) return { ok: false, code: "unknown-request" }
      // Only the same account on the same API may answer.
      if (
        !lastCreds ||
        uid !== pending.uid ||
        apiBase !== pending.apiBase ||
        lastCreds.uid !== uid ||
        lastCreds.apiBase !== apiBase
      ) {
        pending.settle(null)
        return { ok: false, code: "token-mismatch" }
      }
      lastCreds = { ...lastCreds, token }
      videoService()?.setCredentials?.({ token, apiBase })
      pending.settle({ token, apiBase })
      return { ok: true }
    }

    if (operation === "unlink") {
      lastCreds = null
      dropTokenRequests()
      videoService()?.setCredentials?.(null)
      videoService()?.setAccount?.(null)
      suspended = false
      stopRelay(
        "Cloud chats are disconnected.",
        {
          revoked: false,
          replaced: false,
          disabled: false,
          authFailed: false,
        },
        true
      )
      return { ok: true, value: status() }
    }

    return INVALID
  }

  async function callControlEndpoint(action, params = {}) {
    if (closed) {
      return { ok: false, code: "closed", error: "Computer relay is closed." }
    }
    if (!CONTROL_ACTIONS.has(action)) {
      return {
        ok: false,
        code: "invalid_action",
        error: "Unsupported control action.",
      }
    }
    const mySeq = ++controlSeq
    const current = status()
    if (current.localStopped) {
      if (currentLiveStream) {
        currentLiveStream.setControlState("paused")
      }
      return {
        ok: false,
        localOnly: true,
        code: "local_stopped",
        state: "paused",
        error: "Local computer control is stopped on this Mac.",
      }
    }
    const nextLocalState = action === "take-over" ? "human" : "agent"
    if (
      !current.connected ||
      !current.computerId ||
      !lastCreds ||
      !lastCreds.token ||
      !isAllowedApiBase(lastCreds.apiBase, allowLocal) ||
      typeof fetchImpl !== "function"
    ) {
      if (currentLiveStream && mySeq === controlSeq) {
        currentLiveStream.setControlState(nextLocalState)
      }
      return {
        ok: true,
        localOnly: true,
        code: "relay_disconnected",
        state: nextLocalState,
      }
    }

    const endpoint = new URL(
      `/api/v5/computers/${encodeURIComponent(current.computerId)}/control/${action}`,
      lastCreds.apiBase
    )
    const body = {}
    if (typeof params?.reason === "string" && params.reason.trim()) {
      body.reason = params.reason.trim().slice(0, 160)
    }
    if (typeof params?.note === "string" && params.note.trim()) {
      body.note = params.note.trim().slice(0, 160)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    timer.unref?.()
    try {
      const response = await fetchImpl(endpoint.toString(), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${lastCreds.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      if (!response.ok) {
        let message = `Control endpoint returned HTTP ${response.status}.`
        try {
          const payload = await response.json()
          if (typeof payload?.message === "string" && payload.message.trim()) {
            message = payload.message.trim().slice(0, 160)
          }
        } catch {
          // Keep status message.
        }
        return {
          ok: false,
          code: `http_${response.status}`,
          error: message,
        }
      }
      let record = null
      try {
        record = await response.json()
      } catch {
        record = null
      }
      const postStatus = status()
      const resolvedState = postStatus.localStopped
        ? "paused"
        : record &&
            (record.state === "agent" ||
              record.state === "human" ||
              record.state === "paused")
          ? record.state
          : nextLocalState
      if (mySeq !== controlSeq) {
        return {
          ok: false,
          code: "superseded",
          error: "A newer control action superseded this response.",
        }
      }
      if (currentLiveStream) {
        currentLiveStream.setControlState(resolvedState)
      }
      return {
        ok: true,
        localOnly: false,
        state: resolvedState,
      }
    } catch (error) {
      // Transport failure only: fail closed locally for take-over without
      // fabricating a physical local_input telemetry frame to the server.
      if (action === "take-over" && currentLiveStream && mySeq === controlSeq) {
        currentLiveStream.setControlState(
          status().localStopped ? "paused" : "human"
        )
      }
      return {
        ok: false,
        code: "control_request_failed",
        error:
          error instanceof Error ? error.message : "Control request failed.",
      }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    handle,
    status,
    callControlEndpoint,
    stop(reason = "Cloud chats are disconnected.") {
      stopRelay(reason)
    },
    stopForSuspend() {
      suspended = true
      stopRelay("Mac is asleep or locked; computer relay paused.")
    },
    // Links again with the last credentials when the relay is down, e.g.
    // after Video Studio is turned on while it was the only reason to be up.
    // A terminal state (revoked, replaced, disabled) or sleep keeps it down.
    async relink() {
      if (closed || suspended || !lastCreds) return status()
      const current = status()
      if (current.revoked || current.replaced || current.disabled) {
        return current
      }
      if (current.connected || current.connecting) return current
      // The link token may be an hour old by now: ask the renderer for a
      // current one (the "token" answer updates lastCreds) before linking.
      await requestFreshCredentials()
      if (closed || suspended || !lastCreds) return status()
      const latest = status()
      if (
        latest.revoked ||
        latest.replaced ||
        latest.disabled ||
        latest.connected ||
        latest.connecting
      ) {
        return latest
      }
      return linkWithCreds(lastCreds)
    },
    async resumeAfterSuspend() {
      suspended = false
      if (closed || !lastCreds) {
        publish()
        return status()
      }
      const current = status()
      if (current.revoked || current.replaced || current.disabled) {
        return current
      }
      return linkWithCreds(lastCreds)
    },
    async close() {
      if (closed) return
      closed = true
      lastCreds = null
      dropTokenRequests()
      videoService()?.setCredentials?.(null)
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
