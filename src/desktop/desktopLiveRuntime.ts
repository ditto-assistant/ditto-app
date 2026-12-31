import type {
  DesktopCapturedScreenFrame,
  DesktopFrontmostApp,
  DesktopToolOutcome,
  DittoDesktopComputerLiveAPI,
} from "@/types/desktop"
import { computerLiveValue } from "./desktopComputerLive"

// Desktop Computer Use runtime extension for the unified LiveModeContext
// session. Mirrors desktop/runtime/src/live/client/{frames,context,tools}.js
// with the funded Live single-tile frame size and cadence, frontmost notes,
// and serial tool execution guarantees on Ditto Desktop.

export const DESKTOP_FRAME_INTERVAL_MS = 2000
export const DESKTOP_FRAME_IDLE_PAUSE_MS = 30_000
export const DESKTOP_FRAME_MAX_WIDTH = 768
export const DESKTOP_MAX_BUFFERED_BYTES = 512 * 1024
export const DESKTOP_POST_ACTION_FRAME_WAIT_MS = 3000
export const DESKTOP_FRONTMOST_POLL_MS = 1000
export const DESKTOP_TOOL_TIMEOUT_MS = 25_000
export const DESKTOP_MAX_QUEUED_TOOLS = 16

const MAX_FRONTMOST_TITLE = 120
/** A single missed frame is normal; this many in a row means it can't see. */
const FAILED_FRAMES_BEFORE_NOTICE = 3
const CANNOT_SEE_NOTE =
  "You cannot see the user's screen right now: capturing it keeps failing. Say so instead of guessing. computer_get_state can still read the text of a window."

export interface DesktopLiveExtensionMessage {
  type: "image" | "context" | "client_tool_result"
  data?: string
  mimeType?: string
  text?: string
  id?: string
  ok?: boolean
  result?: unknown
  error?: string
}

export interface DesktopLiveSessionExtensionOptions {
  bridge: Pick<
    DittoDesktopComputerLiveAPI,
    "captureScreen" | "frontmost" | "runComputerTool"
  >
  send: (message: DesktopLiveExtensionMessage) => void
  isOpen: () => boolean
  bufferedAmount: () => number
  onActingChange?: (acting: boolean) => void
  /** Called once each time the screen can no longer be seen. */
  onScreenUnavailable?: () => void
  frameIntervalMs?: number
  idlePauseMs?: number
  frontmostPollMs?: number
  toolTimeoutMs?: number
  postActionWaitMs?: number
  now?: () => number
}

export interface DesktopLiveSessionExtension {
  start: () => void
  stop: (reason?: string) => void
  noteActivity: () => void
  setMuted: (muted: boolean) => void
  handleToolCall: (frame: {
    id?: unknown
    name?: unknown
    args?: unknown
  }) => void
  cancelTools: (ids: unknown) => void
  cancelQueued: (reason: string) => void
  isActing: () => boolean
}

function clipTitle(text: string | undefined): string {
  const value = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
  return value.length > MAX_FRONTMOST_TITLE
    ? `${value.slice(0, MAX_FRONTMOST_TITLE - 1)}…`
    : value
}

export function frontmostAppKey(
  info: DesktopFrontmostApp | null | undefined
): string {
  if (!info) return ""
  if (info.isDitto) return "ditto"
  return `${info.bundleId || info.app || ""}\u0000${clipTitle(info.title)}`
}

export function describeFrontmostApp(
  previous: DesktopFrontmostApp | null | undefined,
  next: DesktopFrontmostApp | null | undefined
): string | null {
  if (!next || (!next.isDitto && !next.app)) return null
  if (previous && frontmostAppKey(previous) === frontmostAppKey(next)) {
    return null
  }
  if (next.isDitto) {
    return previous
      ? "User returned to the Ditto app"
      : "User is in the Ditto app"
  }
  const title = clipTitle(next.title)
  return title
    ? `User is now in ${next.app} – "${title}"`
    : `User is now in ${next.app}`
}

function normalizeToolOutcome(value: unknown): DesktopToolOutcome {
  if (!value || typeof value !== "object") {
    return { ok: false, error: "Tool returned an invalid response" }
  }
  const record = value as Record<string, unknown>
  if (typeof record.ok !== "boolean") {
    return { ok: false, error: "Tool returned an invalid response" }
  }
  if (record.ok) {
    return { ok: true, result: record.result }
  }
  return {
    ok: false,
    error:
      typeof record.error === "string" && record.error
        ? record.error
        : "Tool failed",
    ...(record.result !== undefined ? { result: record.result } : {}),
  }
}

export function createDesktopLiveSessionExtension(
  options: DesktopLiveSessionExtensionOptions
): DesktopLiveSessionExtension {
  const {
    bridge,
    send,
    isOpen,
    bufferedAmount,
    onActingChange = () => {},
    onScreenUnavailable = () => {},
    frameIntervalMs = DESKTOP_FRAME_INTERVAL_MS,
    idlePauseMs = DESKTOP_FRAME_IDLE_PAUSE_MS,
    frontmostPollMs = DESKTOP_FRONTMOST_POLL_MS,
    toolTimeoutMs = DESKTOP_TOOL_TIMEOUT_MS,
    postActionWaitMs = DESKTOP_POST_ACTION_FRAME_WAIT_MS,
    now = Date.now,
  } = options

  // ---- Screen frame scheduler ----
  let frameTimer: ReturnType<typeof setInterval> | null = null
  let nextFrameAt = 0
  let frameInFlight: Promise<void> | null = null
  let wantFreshFrame: { promise: Promise<void>; resolve: () => void } | null =
    null
  let muted = false
  let lastActivity = now()
  let running = false

  let failedFrames = 0

  function noteFrame(seen: boolean): void {
    if (!running) return
    if (seen) {
      if (failedFrames >= FAILED_FRAMES_BEFORE_NOTICE && isOpen()) {
        send({ type: "context", text: "You can see the user's screen again." })
      }
      failedFrames = 0
      return
    }
    // Before the session is open the model could not be told yet.
    if (!isOpen()) return
    failedFrames += 1
    if (failedFrames !== FAILED_FRAMES_BEFORE_NOTICE) return
    send({ type: "context", text: CANNOT_SEE_NOTE })
    onScreenUnavailable()
  }

  const isFramePaused = () => muted && now() - lastActivity >= idlePauseMs

  function sendFrame(frame: DesktopCapturedScreenFrame): void {
    if (!running || !isOpen()) return
    if (bufferedAmount() > DESKTOP_MAX_BUFFERED_BYTES) return
    if (!frame.data) return
    nextFrameAt = now() + frameIntervalMs
    send({
      type: "image",
      data: frame.data,
      mimeType: frame.mimeType || "image/jpeg",
    })
  }

  function shootFrame(): Promise<void> {
    frameInFlight = (async () => {
      if (!bridge.captureScreen) return
      // An early post-action frame would be dropped by funded voice. Hold the
      // capture itself so it reflects the latest state when the slot opens.
      const delay = nextFrameAt - now()
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      if (!running) return
      try {
        const res = await bridge.captureScreen({
          maxWidth: DESKTOP_FRAME_MAX_WIDTH,
        })
        const frame = computerLiveValue(res)
        noteFrame(Boolean(frame?.data))
        if (running && frame?.data) sendFrame(frame)
      } catch {
        // Transient capture failures retry on the next tick.
        noteFrame(false)
      }
    })().finally(() => {
      frameInFlight = null
      if (wantFreshFrame && running) {
        const waiter = wantFreshFrame
        wantFreshFrame = null
        void shootFrame().then(waiter.resolve)
      } else if (wantFreshFrame) {
        wantFreshFrame.resolve()
        wantFreshFrame = null
      }
    })
    return frameInFlight
  }

  function frameTick(): void {
    if (!running || draining || frameInFlight || isFramePaused()) return
    void shootFrame()
  }

  function captureFreshFrame(): Promise<void> {
    lastActivity = now()
    if (!running) return Promise.resolve()
    if (!frameInFlight) return shootFrame()
    if (!wantFreshFrame) {
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      wantFreshFrame = { promise, resolve }
    }
    return wantFreshFrame.promise
  }

  function waitPostActionFrame(): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      captureFreshFrame(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, postActionWaitMs)
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
  }

  // ---- Frontmost app watcher ----
  let frontmostTimer: ReturnType<typeof setInterval> | null = null
  let frontmostInFlight = false
  let lastFrontmost: DesktopFrontmostApp | null = null

  async function pollFrontmost(): Promise<void> {
    if (!running || frontmostInFlight || !bridge.frontmost) return
    frontmostInFlight = true
    try {
      const res = await bridge.frontmost()
      if (!running) return
      const info = computerLiveValue(res)
      const text = describeFrontmostApp(lastFrontmost, info)
      if (info) lastFrontmost = info
      if (text && isOpen()) send({ type: "context", text })
    } catch {
      // Transient frontmost failures retry next tick.
    } finally {
      frontmostInFlight = false
    }
  }

  // ---- Serial tool runner ----
  interface QueuedToolCall {
    id: string
    name: string
    args: unknown
  }

  const queue: QueuedToolCall[] = []
  const answered = new Set<string>()
  let draining = false
  let closed = false

  function answerTool(id: string, outcome: DesktopToolOutcome): void {
    if (answered.has(id)) return
    answered.add(id)
    if (!isOpen()) return
    send({
      type: "client_tool_result",
      id,
      ok: outcome.ok,
      ...(outcome.result !== undefined ? { result: outcome.result } : {}),
      ...(outcome.error !== undefined ? { error: outcome.error } : {}),
    })
  }

  async function executeTool(
    call: QueuedToolCall
  ): Promise<DesktopToolOutcome> {
    if (!call.name) return { ok: false, error: "Tool call has no name" }
    if (!bridge.runComputerTool) {
      return { ok: false, error: "Desktop tool bridge unavailable" }
    }
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
    }, toolTimeoutMs)
    try {
      // The desktop bridge executes host actions sequentially without a
      // cancellation handle. Wait for the in-flight call to settle before
      // reporting a timeout failure or advancing the queue so a retry or later
      // call cannot execute a side-effectful action concurrently with it.
      const outcome = await Promise.resolve()
        .then(() => bridge.runComputerTool!(call.name, call.args))
        .then(
          (res) => {
            if (!res.ok) {
              return {
                ok: false,
                error:
                  res.code === "unavailable"
                    ? "Computer Use is not active"
                    : `Desktop tool failed (${res.code})`,
              }
            }
            return normalizeToolOutcome(res.value)
          },
          (error: unknown) => ({
            ok: false,
            error:
              error instanceof Error
                ? error.message || error.name
                : typeof error === "string" && error
                  ? error
                  : "Tool failed",
          })
        )
      if (timedOut && !outcome.ok) {
        return {
          ok: false,
          error: `${call.name} timed out after ${toolTimeoutMs} ms`,
        }
      }
      return outcome
    } finally {
      clearTimeout(timer)
    }
  }

  async function drainTools(): Promise<void> {
    if (draining) return
    draining = true
    onActingChange(true)
    try {
      while (queue.length > 0) {
        if (closed) break
        const call = queue.shift()!
        const outcome = await executeTool(call)
        if (closed) {
          answerTool(call.id, { ok: false, error: "Live session ended" })
          break
        }
        try {
          await waitPostActionFrame()
        } catch {
          // Never drop the tool result if the post-action frame fails.
        }
        answerTool(call.id, outcome)
      }
    } finally {
      draining = false
      onActingChange(false)
    }
  }

  return {
    start() {
      if (running) return
      running = true
      closed = false
      failedFrames = 0
      answered.clear()
      lastActivity = now()
      frameTimer = setInterval(frameTick, frameIntervalMs)
      frameTick()
      frontmostTimer = setInterval(() => void pollFrontmost(), frontmostPollMs)
      void pollFrontmost()
    },
    stop(reason = "Live session ended") {
      running = false
      closed = true
      if (frameTimer !== null) {
        clearInterval(frameTimer)
        frameTimer = null
      }
      if (wantFreshFrame) {
        wantFreshFrame.resolve()
        wantFreshFrame = null
      }
      if (frontmostTimer !== null) {
        clearInterval(frontmostTimer)
        frontmostTimer = null
      }
      lastFrontmost = null
      for (const call of queue.splice(0)) {
        answerTool(call.id, { ok: false, error: reason })
      }
      if (draining) {
        onActingChange(false)
      }
    },
    noteActivity() {
      const wasPaused = isFramePaused()
      lastActivity = now()
      if (wasPaused) frameTick()
    },
    setMuted(value: boolean) {
      const wasPaused = isFramePaused()
      muted = value
      lastActivity = now()
      if (wasPaused && !isFramePaused()) frameTick()
    },
    handleToolCall(frame) {
      const id = typeof frame.id === "string" ? frame.id : ""
      if (!id) return
      const name = typeof frame.name === "string" ? frame.name : ""
      if (closed) {
        answerTool(id, { ok: false, error: "Live session ended" })
        return
      }
      if (queue.length >= DESKTOP_MAX_QUEUED_TOOLS) {
        answerTool(id, {
          ok: false,
          error: "Too many desktop actions are waiting.",
        })
        return
      }
      lastActivity = now()
      queue.push({ id, name, args: frame.args ?? {} })
      void drainTools()
    },
    cancelTools(ids) {
      if (!Array.isArray(ids)) return
      const dropped = new Set(
        ids.filter((id): id is string => typeof id === "string")
      )
      for (let i = queue.length - 1; i >= 0; i--) {
        if (!dropped.has(queue[i].id)) continue
        answered.add(queue[i].id)
        queue.splice(i, 1)
      }
    },
    cancelQueued(reason: string) {
      for (const call of queue.splice(0)) {
        answerTool(call.id, { ok: false, error: reason })
      }
    },
    isActing: () => draining,
  }
}
