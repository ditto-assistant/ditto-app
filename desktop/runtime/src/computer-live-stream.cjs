"use strict"

const MIN_FPS = 2
const MAX_FPS = 10
const DEFAULT_FPS = 6
const MIN_QUALITY = 45
const MAX_QUALITY = 85
const DEFAULT_QUALITY = 70
const MAX_IN_FLIGHT = 2
const MAX_WIDTH = 2560
const MIN_WIDTH = 320
const SYNTHETIC_SUPPRESS_MS = 1500
const MAX_SYNTHETIC_CALL_SUPPRESS_MS = 2000

function clamp(val, min, max, fallback) {
  if (!Number.isFinite(val)) return fallback
  return Math.max(min, Math.min(max, Math.round(val)))
}

/**
 * Pluggable live-view frame streaming & local-input monitor for Ditto Desktop (DITTO-3259).
 *
 * P3 ships the default "screen" source backed by Electron's desktopCapturer
 * (ScreenCaptureKit on macOS) with Screen Recording permission-lapse detection.
 * P4 (DITTO-3260) registers a "browser" source via `registerSource("browser", source)`
 * to stream the local Chromium browser over the exact same relay, backpressure,
 * indicator, and Take over / Hand back pipeline.
 *
 * FrameSource contract:
 *   {
 *     checkPermission?: () => Promise<{ granted: boolean, code?: string, message?: string }>,
 *     capture: ({ maxWidth, maxHeight, quality }) => Promise<{
 *       mimeType: "image/jpeg" | "image/webp" | "image/png",
 *       data: string, // base64 without data: prefix
 *       width: number,
 *       height: number,
 *       scaleFactor?: number,
 *     } | null>,
 *     stop?: () => void | Promise<void>,
 *   }
 */
class ComputerLiveStreamManager {
  constructor({
    hostId = "",
    send = () => {},
    captureScreen = null,
    getScreenPermissionStatus = null,
    getAccessibilityStatus = null,
    getSystemIdleTime = null,
    onPermissionLapse = () => {},
    onIndicatorChange = () => {},
    logError = () => {},
    now = () => Date.now(),
    localInputPollMs = 400,
  } = {}) {
    this.hostId = hostId
    this.send = typeof send === "function" ? send : () => {}
    this.captureScreen = typeof captureScreen === "function" ? captureScreen : null
    this.getScreenPermissionStatus =
      typeof getScreenPermissionStatus === "function" ? getScreenPermissionStatus : null
    this.getAccessibilityStatus =
      typeof getAccessibilityStatus === "function" ? getAccessibilityStatus : null
    this.getSystemIdleTime =
      typeof getSystemIdleTime === "function" ? getSystemIdleTime : null
    this.onPermissionLapse =
      typeof onPermissionLapse === "function" ? onPermissionLapse : () => {}
    this.onIndicatorChange =
      typeof onIndicatorChange === "function" ? onIndicatorChange : () => {}
    this.logError = typeof logError === "function" ? logError : () => {}
    this.now = typeof now === "function" ? now : () => Date.now()
    this.localInputPollMs = Math.max(100, localInputPollMs)

    this.sources = new Map()
    this.streams = new Map() // streamId -> state
    this.controlState = "agent"
    this.activeSyntheticCallsMap = new Map()
    this._nextSyntheticCallToken = 0
    this.prevSyntheticInputAt = 0
    this.lastSyntheticInputAt = 0
    this.lastIdleSeconds = null
    this.localInputTimer = null

    if (this.captureScreen) {
      this.registerSource("screen", {
        checkPermission: async () => {
          if (!this.getScreenPermissionStatus) return { granted: true }
          const status = await Promise.resolve(this.getScreenPermissionStatus())
          if (status === "granted" || status === true) {
            return { granted: true }
          }
          return {
            granted: false,
            code: "screen_recording_lapsed",
            message:
              "Screen Recording permission is turned off for Ditto on this Mac. Re-enable it in System Settings → Privacy & Security → Screen Recording.",
          }
        },
        capture: (opts) => this.captureScreen(opts),
      })
    }
  }

  setHostId(hostId) {
    if (typeof hostId === "string" && hostId) {
      this.hostId = hostId
    }
  }

  /**
   * Registers a pluggable live-view frame source (e.g. "screen" in P3, "browser" in P4).
   */
  registerSource(kind, source) {
    if (typeof kind !== "string" || !kind.trim() || !source || typeof source.capture !== "function") {
      throw new Error("Invalid live-view frame source.")
    }
    this.sources.set(kind.trim(), source)
  }

  unregisterSource(kind) {
    this.sources.delete(kind)
  }

  indicatorState() {
    let viewerLabel = ""
    for (const st of this.streams.values()) {
      if (st.viewerLabel) {
        viewerLabel = st.viewerLabel
        break
      }
    }
    return {
      active: this.streams.size > 0,
      streamCount: this.streams.size,
      controlState: this.controlState,
      viewerLabel: viewerLabel || (this.streams.size > 0 ? "Phone" : ""),
    }
  }

  emitIndicator() {
    try {
      this.onIndicatorChange(this.indicatorState())
    } catch (error) {
      this.logError("Live view indicator callback failed", error)
    }
  }

  markSyntheticInput() {
    this.lastSyntheticInputAt = this.now()
  }

  get activeSyntheticCalls() {
    return this.activeSyntheticCallsMap.size
  }

  beginSyntheticInput() {
    const nowMs = this.now()
    if (this.activeSyntheticCallsMap.size === 0) {
      this.prevSyntheticInputAt = this.lastSyntheticInputAt
    }
    const token = ++this._nextSyntheticCallToken
    this.activeSyntheticCallsMap.set(token, nowMs)
    this.lastSyntheticInputAt = nowMs
    return token
  }

  endSyntheticInput({ applied = true, token = null } = {}) {
    const nowMs = this.now()
    let startedAt = 0
    let endedTrackedCall = false
    if (token !== null && token !== undefined) {
      if (!this.activeSyntheticCallsMap.has(token)) {
        return
      }
      startedAt = this.activeSyntheticCallsMap.get(token) || 0
      this.activeSyntheticCallsMap.delete(token)
      endedTrackedCall = true
    } else if (this.activeSyntheticCallsMap.size > 0) {
      const oldestKey = this.activeSyntheticCallsMap.keys().next().value
      startedAt = this.activeSyntheticCallsMap.get(oldestKey) || 0
      this.activeSyntheticCallsMap.delete(oldestKey)
      endedTrackedCall = true
    }
    if (!endedTrackedCall) {
      return
    }
    const wasLongCall =
      startedAt > 0 && nowMs - startedAt >= MAX_SYNTHETIC_CALL_SUPPRESS_MS
    if (applied === false) {
      if (this.activeSyntheticCallsMap.size === 0) {
        this.lastSyntheticInputAt = this.prevSyntheticInputAt || 0
        this.prevSyntheticInputAt = 0
      }
      return
    }
    if (!wasLongCall) {
      this.lastSyntheticInputAt = nowMs
      if (this.activeSyntheticCallsMap.size > 0) {
        this.prevSyntheticInputAt = nowMs
      } else {
        this.prevSyntheticInputAt = 0
      }
    }
  }

  setControlState(state) {
    if (state !== "agent" && state !== "human" && state !== "paused") return
    this.controlState = state
    this.emitIndicator()
    this.syncLocalInputMonitor()
  }

  startLocalInputMonitor() {
    if (!this.getSystemIdleTime || this.localInputTimer) return
    try {
      const raw = this.getSystemIdleTime()
      const initial =
        raw !== null && raw !== undefined ? Number(raw) : Number.NaN
      this.lastIdleSeconds = Number.isFinite(initial) ? initial : null
    } catch {
      this.lastIdleSeconds = null
    }
    this.localInputTimer = setInterval(() => {
      this.pollLocalInput()
    }, this.localInputPollMs)
    this.localInputTimer.unref?.()
  }

  stopLocalInputMonitor() {
    if (this.localInputTimer) {
      clearInterval(this.localInputTimer)
      this.localInputTimer = null
    }
    this.lastIdleSeconds = null
  }

  syncLocalInputMonitor() {
    if (this.controlState === "agent" && this.getSystemIdleTime) {
      this.startLocalInputMonitor()
    } else {
      this.stopLocalInputMonitor()
    }
  }

  pollLocalInput() {
    if (this.controlState !== "agent" || !this.getSystemIdleTime) return
    const nowMs = this.now()
    let idle
    try {
      const raw = this.getSystemIdleTime()
      if (raw === null || raw === undefined) return
      idle = Number(raw)
    } catch {
      return
    }
    if (!Number.isFinite(idle)) return
    let activeCallSuppressed = false
    for (const startedAt of this.activeSyntheticCallsMap.values()) {
      if (nowMs - startedAt < MAX_SYNTHETIC_CALL_SUPPRESS_MS) {
        activeCallSuppressed = true
        break
      }
    }
    if (
      activeCallSuppressed ||
      nowMs - this.lastSyntheticInputAt < SYNTHETIC_SUPPRESS_MS
    ) {
      // Keep baseline idle updated during the bounded synthetic window so
      // ending a short input call does not false-trigger on its own idle reset.
      this.lastIdleSeconds = idle
      return
    }
    const prev = this.lastIdleSeconds
    this.lastIdleSeconds = idle
    // A drop in idle time (e.g. from >=1s to 0s) outside a synthetic input window
    // indicates physical mouse/keyboard input at the Mac.
    if (prev !== null && idle < prev && idle <= 1) {
      this.physicalInput(idle)
    }
  }

  physicalInput(idle = 0) {
    if (this.controlState === "agent") {
      this.controlState = "paused"
      this.emitIndicator()
      this.stopLocalInputMonitor()
      this.send({
        type: "control.local_input",
        hostId: this.hostId,
        idleSeconds: idle,
        detectedAt: this.now(),
      })
    }
  }

  async startStream({
    streamId,
    source = "screen",
    viewerLabel = "Phone",
    maxWidth = 1280,
    maxHeight = 800,
    quality = DEFAULT_QUALITY,
    targetFps = DEFAULT_FPS,
  }) {
    if (typeof streamId !== "string" || !streamId) return
    const requestedSource =
      typeof source === "string" && source.trim() ? source.trim() : "screen"
    const sourceImpl = this.sources.get(requestedSource)
    const existing = this.streams.get(streamId)
    this.stopStream(streamId, "replaced", false, {
      keepSource: Boolean(existing && existing.sourceImpl === sourceImpl),
    })
    if (!sourceImpl) {
      this.send({
        type: "live.status",
        streamId,
        hostId: this.hostId,
        status: "stopped",
        code: "source_unavailable",
        message: "Requested live-view source is not available on this Mac.",
      })
      return
    }

    const state = {
      streamId,
      sourceKind: requestedSource,
      sourceImpl,
      viewerLabel: typeof viewerLabel === "string" && viewerLabel.trim() ? viewerLabel.trim() : "Phone",
      maxWidth: clamp(maxWidth, MIN_WIDTH, MAX_WIDTH, 1280),
      maxHeight: clamp(maxHeight, MIN_WIDTH, MAX_WIDTH, 800),
      baseQuality: clamp(quality, MIN_QUALITY, MAX_QUALITY, DEFAULT_QUALITY),
      effectiveQuality: clamp(quality, MIN_QUALITY, MAX_QUALITY, DEFAULT_QUALITY),
      targetFps: clamp(targetFps, MIN_FPS, MAX_FPS, DEFAULT_FPS),
      effectiveFps: clamp(targetFps, MIN_FPS, MAX_FPS, DEFAULT_FPS),
      seq: 0,
      lastAckedSeq: 0,
      consecutiveDrops: 0,
      consecutiveEmpty: 0,
      protectedPage: false,
      capturing: false,
      stopped: false,
      timer: null,
    }
    this.streams.set(streamId, state)
    this.emitIndicator()

    // Check Screen Recording permission BEFORE first capture; never fail silently.
    if (typeof sourceImpl.checkPermission === "function") {
      try {
        const perm = await sourceImpl.checkPermission()
        if (state.stopped) return
        if (!perm || perm.granted !== true) {
          await this.handlePermissionLapse(
            state,
            perm?.code || "screen_recording_lapsed",
            perm?.message || "Screen Recording permission is required on this Mac.",
          )
          return
        }
      } catch (error) {
        if (state.stopped) return
        this.logError("Screen permission check failed", error)
      }
    }

    this.send({
      type: "live.status",
      streamId,
      hostId: this.hostId,
      status: "streaming",
    })
    this.scheduleNextTick(state, 0)
  }

  updateParams({ streamId, maxWidth, maxHeight, quality, targetFps }) {
    const state = this.streams.get(streamId)
    if (!state || state.stopped) return
    if (Number.isFinite(maxWidth)) state.maxWidth = clamp(maxWidth, MIN_WIDTH, MAX_WIDTH, state.maxWidth)
    if (Number.isFinite(maxHeight)) state.maxHeight = clamp(maxHeight, MIN_WIDTH, MAX_WIDTH, state.maxHeight)
    if (Number.isFinite(quality)) {
      state.baseQuality = clamp(quality, MIN_QUALITY, MAX_QUALITY, state.baseQuality)
      state.effectiveQuality = Math.min(state.effectiveQuality, state.baseQuality)
    }
    if (Number.isFinite(targetFps)) {
      state.targetFps = clamp(targetFps, MIN_FPS, MAX_FPS, state.targetFps)
      state.effectiveFps = Math.min(state.effectiveFps, state.targetFps)
    }
  }

  ackFrame({ streamId, seq }) {
    const state = this.streams.get(streamId)
    if (!state || state.stopped) return
    if (Number.isFinite(seq) && seq > state.lastAckedSeq) {
      state.lastAckedSeq = seq
      state.consecutiveDrops = 0
      // Smoothly ramp FPS & quality back up toward target when viewer keeps pace.
      if (state.effectiveFps < state.targetFps) {
        state.effectiveFps = Math.min(state.targetFps, state.effectiveFps + 1)
      }
      if (state.effectiveQuality < state.baseQuality) {
        state.effectiveQuality = Math.min(state.baseQuality, state.effectiveQuality + 5)
      }
    }
  }

  stopStream(streamId, reason = "stopped", notify = false, { keepSource = false } = {}) {
    const state = this.streams.get(streamId)
    if (!state) return
    state.stopped = true
    if (state.timer) {
      clearTimeout(state.timer)
      state.timer = null
    }
    this.streams.delete(streamId)
    let sourceStillInUse = false
    for (const other of this.streams.values()) {
      if (other.sourceImpl === state.sourceImpl) {
        sourceStillInUse = true
        break
      }
    }
    if (!keepSource && !sourceStillInUse && typeof state.sourceImpl?.stop === "function") {
      try {
        void Promise.resolve(state.sourceImpl.stop()).catch(() => {})
      } catch {
        // Ignore teardown errors.
      }
    }
    if (notify) {
      this.send({
        type: "live.status",
        streamId,
        hostId: this.hostId,
        status: "stopped",
        code: reason,
      })
    }
    this.emitIndicator()
  }

  stopAll(reason = "stopped") {
    this.stopLocalInputMonitor()
    this.activeSyntheticCallsMap.clear()
    this.prevSyntheticInputAt = 0
    const ids = [...this.streams.keys()]
    for (const id of ids) {
      this.stopStream(id, reason, false)
    }
    this.emitIndicator()
  }

  scheduleNextTick(state, delayMs) {
    if (state.stopped) return
    if (state.timer) clearTimeout(state.timer)
    const interval =
      typeof delayMs === "number"
        ? Math.max(0, delayMs)
        : Math.max(Math.round(1000 / Math.max(MIN_FPS, state.effectiveFps)), 100)
    state.timer = setTimeout(() => {
      void this.captureTick(state)
    }, interval)
    state.timer.unref?.()
  }

  async captureTick(state) {
    if (state.stopped || state.capturing) return
    state.capturing = true
    const tickStart = this.now()
    try {
      // Backpressure: cap in-flight unacked frames at MAX_IN_FLIGHT.
      const inFlight = state.seq - state.lastAckedSeq
      if (inFlight >= MAX_IN_FLIGHT) {
        state.consecutiveDrops += 1
        if (state.consecutiveDrops >= 30) {
          this.stopStream(state.streamId, "viewer_stalled", true)
          return
        }
        if (state.consecutiveDrops >= 2) {
          state.effectiveFps = Math.max(MIN_FPS, state.effectiveFps - 1)
          state.effectiveQuality = Math.max(MIN_QUALITY, state.effectiveQuality - 10)
        }
        return
      }

      // Periodically re-check Screen Recording permission during long streams
      // so macOS 15+ TCC re-prompt lapses are caught immediately.
      if (state.seq > 0 && state.seq % 15 === 0 && typeof state.sourceImpl.checkPermission === "function") {
        const perm = await state.sourceImpl.checkPermission()
        if (state.stopped) return
        if (!perm || perm.granted !== true) {
          await this.handlePermissionLapse(
            state,
            perm?.code || "screen_recording_lapsed",
            perm?.message || "Screen Recording permission lapsed on this Mac.",
          )
          return
        }
      }

      const frame = await state.sourceImpl.capture({
        maxWidth: state.maxWidth,
        maxHeight: state.maxHeight,
        quality: state.effectiveQuality,
      })
      if (state.stopped) return

      // The stream waits while a protected page is open, and viewers say so until
      // the next frame. Not "permissions_needed": that ends the stream and
      // reports this Mac's Screen Recording permission as lost.
      if (frame?.protected) {
        state.consecutiveEmpty = 0
        if (!state.protectedPage) {
          state.protectedPage = true
          this.send({
            type: "live.status",
            streamId: state.streamId,
            hostId: this.hostId,
            status: "protected",
          })
        }
        return
      }

      if (!frame || !frame.data || !frame.width || !frame.height) {
        state.consecutiveEmpty += 1
        if (state.consecutiveEmpty >= 3) {
          // Verify whether Screen Recording permission lapsed rather than
          // misreporting a transient empty capture (asleep/locked display) as revoked.
          if (typeof state.sourceImpl.checkPermission === "function") {
            const perm = await state.sourceImpl.checkPermission().catch(() => null)
            if (state.stopped) return
            if (perm && perm.granted === false) {
              await this.handlePermissionLapse(
                state,
                perm.code || "screen_recording_lapsed",
                perm.message || "Screen Recording permission lapsed on this Mac.",
              )
              return
            }
          }
          // Permission is still granted (or unknown): treat as transient capture failure and retry.
          state.consecutiveEmpty = 0
          this.logError("Live view capture returned empty frames while Screen Recording permission is granted")
          return
        }
        return
      }

      state.consecutiveEmpty = 0
      state.protectedPage = false
      state.seq += 1
      this.send({
        type: "live.frame",
        streamId: state.streamId,
        hostId: this.hostId,
        source: state.sourceKind,
        seq: state.seq,
        mimeType: frame.mimeType || "image/jpeg",
        data: frame.data,
        width: frame.width,
        height: frame.height,
        scaleFactor: frame.scaleFactor || 1,
        capturedAt: this.now(),
      })
    } catch (error) {
      if (state.stopped) return
      const errMsg = error instanceof Error ? error.message : String(error)
      if (/permission|screen.?recording|not.?authorized|tcc|denied/i.test(errMsg)) {
        if (typeof state.sourceImpl.checkPermission === "function") {
          const perm = await state.sourceImpl.checkPermission().catch(() => null)
          if (state.stopped) return
          if (!perm) {
            this.logError("Live view capture failed and permissions could not be checked", error)
            this.stopStream(state.streamId, "capture_failed", true)
            return
          }
          if (perm.granted !== false) {
            this.logError("Live view capture failed without a confirmed permission lapse", error)
            return
          }
          if (perm.code && perm.message) {
            await this.handlePermissionLapse(state, perm.code, perm.message)
            return
          }
        }
        await this.handlePermissionLapse(
          state,
          "screen_recording_lapsed",
          "Screen Recording permission is required to stream this Mac's screen.",
        )
        return
      }
      this.logError("Live view capture tick failed", error)
    } finally {
      state.capturing = false
      if (!state.stopped) {
        const elapsed = Math.max(0, this.now() - tickStart)
        const targetInterval = Math.round(1000 / Math.max(MIN_FPS, state.effectiveFps))
        this.scheduleNextTick(state, Math.max(20, targetInterval - elapsed))
      }
    }
  }

  async handlePermissionLapse(state, code, message) {
    if (state.stopped || this.streams.get(state.streamId) !== state) return
    if (code === "computer_use_unavailable" || code === "browser_control_disabled") {
      this.stopStream(state.streamId, code, false)
      this.send({ type: "live.status", streamId: state.streamId, hostId: this.hostId,
        status: "stopped", code, message })
      return
    }
    let accessibility = true
    if (this.getAccessibilityStatus) {
      try {
        accessibility = Boolean(await Promise.resolve(this.getAccessibilityStatus()))
      } catch {
        accessibility = true
      }
    }
    if (state.stopped) return
    this.stopStream(state.streamId, code, false)
    this.send({
      type: "live.status",
      streamId: state.streamId,
      hostId: this.hostId,
      status: "permissions_needed",
      code,
      message,
      screenRecording: false,
      accessibility,
    })
    if (state.sourceKind !== "screen") return
    try {
      this.onPermissionLapse({
        screenRecording: false,
        accessibility,
        checkedAt: new Date(this.now()).toISOString(),
        code,
      })
    } catch (error) {
      this.logError("Permission lapse callback failed", error)
    }
  }
}

module.exports = {
  ComputerLiveStreamManager,
  MIN_FPS,
  MAX_FPS,
  MAX_IN_FLIGHT,
  MAX_SYNTHETIC_CALL_SUPPRESS_MS,
}
