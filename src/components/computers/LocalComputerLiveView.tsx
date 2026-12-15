import {
  AlertTriangle,
  CornerDownLeft,
  Hand,
  Keyboard,
  Loader2,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  WifiOff,
} from "lucide-solid"
import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  buildComputerLiveViewWSUrl,
  COMPUTER_LIVE_VIEW_SUBPROTOCOL,
  type ComputerControlState,
  type ComputerLiveInputAction,
  type ComputerLiveViewToken,
  handBackComputer,
  mintComputerLiveViewToken,
  resumeComputerControl,
  sendComputerLiveInput,
  SIMULATOR_LIVE_VIEW_WS_PREFIX,
  takeOverComputer,
} from "@/api/computers"
import { Button } from "@/components/ui/button"
import type { LocalComputerFocusTarget } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"

export interface LocalComputerLiveViewProps {
  computerId: string
  computerName?: string
  focusTarget?: LocalComputerFocusTarget
  minimized?: boolean
  onStateChange?: (state: {
    streamState: LocalStreamState
    controlState: ComputerControlState
  }) => void
}

export type LocalStreamState =
  | "connecting"
  | "streaming"
  | "permissions_needed"
  | "offline"
  | "stopped"
  | "error"

interface FrameMetrics {
  width: number
  height: number
  scaleFactor: number
  seq: number
}

export const LIVE_VIEW_STARTUP_TIMEOUT_MS = 15_000

const WS_CONNECTING = 0
const WS_OPEN = 1
const WS_CLOSED = 3

interface LiveViewSocket {
  readonly readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  addEventListener(type: "open", listener: () => void): void
  addEventListener(
    type: "message",
    listener: (event: { data: unknown }) => void
  ): void
  addEventListener(
    type: "close",
    listener: (event: { code: number; reason: string }) => void
  ): void
  addEventListener(type: "error", listener: () => void): void
}

const SIMULATOR_LIVE_VIEW_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">' +
  '<rect width="1280" height="800" fill="#18181b"/>' +
  '<rect x="0" y="0" width="1280" height="32" fill="#27272a"/>' +
  '<rect x="96" y="84" width="1088" height="632" rx="14" fill="#09090b" stroke="#3f3f46" stroke-width="2"/>' +
  '<circle cx="124" cy="108" r="6" fill="#ef4444"/>' +
  '<circle cx="144" cy="108" r="6" fill="#eab308"/>' +
  '<circle cx="164" cy="108" r="6" fill="#22c55e"/>' +
  '<text x="640" y="400" text-anchor="middle" fill="#a1a1aa" font-family="system-ui,sans-serif" font-size="24">Simulated Mac Live View</text>' +
  "</svg>"

function createSimulatorLiveViewSocket(
  wsUrl: string,
  minted: ComputerLiveViewToken
): LiveViewSocket {
  let state = WS_CONNECTING
  const listeners = new Map<string, Array<(event: unknown) => void>>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const emit = (type: string, event: unknown) => {
    for (const fn of listeners.get(type) ?? []) {
      fn(event)
    }
  }

  const schedule = (fn: () => void, delayMs = 0) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, delayMs)
    timers.add(timer)
  }

  const sendServerFrame = (payload: Record<string, unknown>) => {
    if (state !== WS_OPEN) return
    emit("message", { data: JSON.stringify(payload) })
  }

  let requestedStatus = ""
  let requestedCode = ""
  const queryStart = wsUrl.indexOf("?")
  if (queryStart >= 0) {
    const params = new URLSearchParams(wsUrl.slice(queryStart + 1))
    requestedStatus = params.get("status") ?? ""
    requestedCode = params.get("code") ?? ""
  }

  schedule(() => {
    if (state !== WS_CONNECTING) return
    state = WS_OPEN
    emit("open", {})
  }, 0)

  function addEventListener(type: "open", listener: () => void): void
  function addEventListener(
    type: "message",
    listener: (event: { data: unknown }) => void
  ): void
  function addEventListener(
    type: "close",
    listener: (event: { code: number; reason: string }) => void
  ): void
  function addEventListener(type: "error", listener: () => void): void
  function addEventListener(
    type: "open" | "message" | "close" | "error",
    listener: ((event: never) => void) | (() => void)
  ): void {
    const existing = listeners.get(type) ?? []
    existing.push(listener as (event: unknown) => void)
    listeners.set(type, existing)
  }

  return {
    get readyState() {
      return state
    },
    addEventListener,
    send(raw: string) {
      if (state !== WS_OPEN) return
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(raw) as Record<string, unknown>
      } catch {
        return
      }
      if (parsed.type === "auth") {
        schedule(() => {
          sendServerFrame({
            type: "ready",
            controlState: minted.controlState,
            pausedReason: minted.pausedReason ?? "",
            relayConnected: minted.relayConnected,
          })
          if (!minted.relayConnected) return
          if (requestedStatus === "permissions_needed") {
            if (requestedCode === "accessibility_missing") {
              sendServerFrame({
                type: "live.status",
                status: "permissions_needed",
                code: "accessibility_missing",
                message: "Accessibility permission is turned off on this Mac.",
              })
            } else if (requestedCode === "permissions_missing") {
              sendServerFrame({
                type: "live.status",
                status: "permissions_needed",
                code: "permissions_missing",
                message:
                  "Screen Recording and Accessibility permissions are turned off on this Mac.",
              })
            } else {
              sendServerFrame({
                type: "live.status",
                status: "permissions_needed",
                code: "screen_recording_missing",
                message:
                  "Screen Recording permission is turned off on this Mac.",
              })
            }
            return
          }
          sendServerFrame({ type: "live.status", status: "streaming" })
          sendServerFrame({
            type: "live.frame",
            seq: 1,
            mimeType: "image/svg+xml",
            data: btoa(SIMULATOR_LIVE_VIEW_SVG),
            width: 1280,
            height: 800,
            scaleFactor: 1,
          })
        }, 0)
        return
      }
      if (parsed.type === "input") {
        schedule(() => {
          sendServerFrame({
            type: "input.ack",
            id: parsed.id,
            ok: true,
          })
        }, 0)
      }
    },
    close(code = 1000, reason = "") {
      if (state === WS_CLOSED) return
      for (const timer of timers) {
        clearTimeout(timer)
      }
      timers.clear()
      state = WS_CLOSED
      emit("close", { code, reason })
    },
  }
}

const MODIFIER_KEYS = [
  { id: "cmd", label: "⌘" },
  { id: "alt", label: "⌥" },
  { id: "ctrl", label: "⌃" },
] as const

const SPECIAL_KEYS = [
  { key: "escape", label: "Esc" },
  { key: "tab", label: "Tab" },
  { key: "return", label: "Return" },
] as const

/**
 * Live view of a local Mac inside `BrowserSurface` (DITTO-3259).
 *
 * Authenticates via a short-lived single-use token bound to this viewer session
 * and `computerId` (sent in the first WebSocket frame, never via ambient
 * cookies). Enforces explicit Take over / Hand back arbitration, maps phone
 * gestures to helper actions during human takeover, and renders clear
 * `permissions_needed` / stopped states rather than failing silently.
 */
export function LocalComputerLiveView(props: LocalComputerLiveViewProps) {
  const t = useT()
  const [streamState, setStreamState] =
    createSignal<LocalStreamState>("connecting")
  const [statusMessage, setStatusMessage] = createSignal("")
  const [permissionCode, setPermissionCode] = createSignal("")
  const [controlState, setControlState] =
    createSignal<ComputerControlState>("agent")
  const [pausedReason, setPausedReason] = createSignal("")
  const [frameSrc, setFrameSrc] = createSignal("")
  const [frameMetrics, setFrameMetrics] = createSignal<FrameMetrics>({
    width: 1280,
    height: 800,
    scaleFactor: 1,
    seq: 0,
  })
  const [generation, setGeneration] = createSignal(1)
  const [controlBusy, setControlBusy] = createSignal(false)
  const [keyboardOpen, setKeyboardOpen] = createSignal(false)
  const [activeModifiers, setActiveModifiers] = createSignal<string[]>([])
  const [typeBuffer, setTypeBuffer] = createSignal("")
  const [handbackNote, setHandbackNote] = createSignal("")
  const [showHandbackNote, setShowHandbackNote] = createSignal(false)
  const [arbitrationHint, setArbitrationHint] = createSignal(false)

  let ws: LiveViewSocket | null = null
  let containerEl: HTMLDivElement | undefined
  let imgEl: HTMLImageElement | undefined
  let longPressTimer: ReturnType<typeof setTimeout> | undefined
  let pendingClickTimer: ReturnType<typeof setTimeout> | undefined
  let hintTimer: ReturnType<typeof setTimeout> | undefined
  let startupTimer: ReturnType<typeof setTimeout> | undefined
  let lastTapAt = 0
  let lastTapPoint: { x: number; y: number } | null = null
  let pointerDownPoint: { x: number; y: number; at: number } | null = null
  let longPressFired = false
  let twoFingerStartY: number | null = null
  let twoFingerGestureActive = false

  const viewerSessionId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `viewer-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

  createEffect(
    () => ({ s: streamState(), c: controlState() }),
    ({ s, c }) => {
      props.onStateChange?.({ streamState: s, controlState: c })
    }
  )

  const clearStartupTimer = () => {
    if (startupTimer !== undefined) {
      clearTimeout(startupTimer)
      startupTimer = undefined
    }
  }

  const closeSocket = (sendStop = false) => {
    clearStartupTimer()
    const active = ws
    ws = null
    if (!active) return
    try {
      if (sendStop && active.readyState === WS_OPEN) {
        active.send(JSON.stringify({ type: "stop", reason: "viewer_closed" }))
      }
      active.close(1000, "viewer_closed")
    } catch {
      // Ignore socket close errors during teardown.
    }
  }

  const sendWS = (payload: Record<string, unknown>): boolean => {
    if (!ws || ws.readyState !== WS_OPEN) return false
    try {
      ws.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  const pushViewportHint = () => {
    if (!containerEl) return
    const rect = containerEl.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const maxWidth = Math.max(360, Math.min(1920, Math.round(rect.width * dpr)))
    const maxHeight = Math.max(
      240,
      Math.min(1200, Math.round(rect.height * dpr))
    )
    sendWS({
      type: "viewport",
      maxWidth,
      maxHeight,
      targetFps: controlState() === "human" ? 8 : 5,
    })
  }

  // Establish token-authenticated live-view WebSocket whenever computerId or generation changes.
  createEffect(
    () => ({ computerId: props.computerId, gen: generation() }),
    ({ computerId }) => {
      let cancelled = false
      closeSocket(true)
      clearTimeout(longPressTimer)
      clearTimeout(pendingClickTimer)
      clearTimeout(hintTimer)
      pointerDownPoint = null
      lastTapPoint = null
      lastTapAt = 0
      longPressFired = false
      twoFingerStartY = null
      twoFingerGestureActive = false
      setStreamState("connecting")
      setStatusMessage("")
      setPermissionCode("")
      setFrameSrc("")

      const connect = async () => {
        try {
          const minted = await mintComputerLiveViewToken(computerId, {
            viewerSessionId,
            source: "screen",
          })
          if (cancelled) return
          setControlState(minted.controlState)
          setPausedReason(minted.pausedReason ?? "")

          const wsUrl = buildComputerLiveViewWSUrl(minted.wsPath)
          const isSimulatorSocket =
            import.meta.env.VITE_SIMULATOR === "true" &&
            typeof SIMULATOR_LIVE_VIEW_WS_PREFIX === "string" &&
            wsUrl.startsWith(SIMULATOR_LIVE_VIEW_WS_PREFIX)
          const socket: LiveViewSocket = isSimulatorSocket
            ? createSimulatorLiveViewSocket(wsUrl, minted)
            : new WebSocket(wsUrl, [COMPUTER_LIVE_VIEW_SUBPROTOCOL])
          ws = socket

          // Bound the startup wait so a silent socket (e.g. relay drops after
          // auth/ready before any live.status or frame arrives) cannot hang on
          // "Connecting to live view..." indefinitely.
          clearStartupTimer()
          startupTimer = setTimeout(() => {
            startupTimer = undefined
            if (cancelled || ws !== socket || streamState() !== "connecting") {
              return
            }
            setStreamState("error")
            setStatusMessage(
              t(msg("Timed out waiting for the Mac to start streaming."))
            )
            closeSocket(true)
          }, LIVE_VIEW_STARTUP_TIMEOUT_MS)

          socket.addEventListener("open", () => {
            if (cancelled || ws !== socket) {
              socket.close()
              return
            }
            const rect = containerEl?.getBoundingClientRect()
            const dpr = Math.min(2, window.devicePixelRatio || 1)
            const maxWidth = rect?.width
              ? Math.max(360, Math.min(1920, Math.round(rect.width * dpr)))
              : 1280
            const maxHeight = rect?.height
              ? Math.max(240, Math.min(1200, Math.round(rect.height * dpr)))
              : 800
            socket.send(
              JSON.stringify({
                type: "auth",
                token: minted.token,
                viewerSessionId: minted.viewerSessionId,
                viewerLabel:
                  typeof window !== "undefined" && window.innerWidth < 768
                    ? "Phone"
                    : "Web",
                maxWidth,
                maxHeight,
                targetFps: 6,
              })
            )
          })

          socket.addEventListener("message", (event) => {
            if (cancelled || ws !== socket) return
            let msgData: Record<string, unknown>
            try {
              msgData = JSON.parse(String(event.data)) as Record<
                string,
                unknown
              >
            } catch {
              return
            }
            const type = String(msgData.type ?? "")
            if (type === "ready") {
              const st = msgData.controlState
              if (st === "agent" || st === "human" || st === "paused") {
                setControlState(st)
              }
              setPausedReason(String(msgData.pausedReason ?? ""))
              if (msgData.relayConnected === false) {
                clearStartupTimer()
                setStreamState("offline")
                setStatusMessage(
                  t(
                    msg(
                      "Open Ditto Desktop on this Mac. In Settings → On this computer, choose Resume on this Mac if stopped. Then check Computer Use and reconnect."
                    )
                  )
                )
              }
              return
            }
            if (type === "live.frame") {
              const data = String(msgData.data ?? "")
              const mimeType = String(msgData.mimeType ?? "image/jpeg")
              const seq = Number(msgData.seq ?? 0)
              const width = Number(msgData.width ?? 1280)
              const height = Number(msgData.height ?? 800)
              const scaleFactor = Number(msgData.scaleFactor ?? 1)
              if (data) {
                clearStartupTimer()
                setFrameSrc(`data:${mimeType};base64,${data}`)
                setFrameMetrics({ width, height, scaleFactor, seq })
                setStreamState("streaming")
                setStatusMessage("")
                setPermissionCode("")
                if (seq > 0) {
                  sendWS({ type: "ack", seq })
                }
              }
              return
            }
            if (type === "live.status" || type === "status") {
              const status = String(msgData.status ?? "")
              const code = String(msgData.code ?? "")
              const message = String(msgData.message ?? "")
              if (status === "streaming") {
                // A capture acknowledgement is not a usable frame. Keep the startup deadline.
                if (!frameSrc()) return
                clearStartupTimer()
                setStreamState("streaming")
                setStatusMessage("")
                setPermissionCode("")
              } else if (status === "permissions_needed") {
                clearStartupTimer()
                setStreamState("permissions_needed")
                setPermissionCode(code)
                setStatusMessage(
                  message ||
                    (code === "accessibility_missing"
                      ? t(
                          msg(
                            "Accessibility permission is turned off on this Mac."
                          )
                        )
                      : code === "permissions_missing"
                        ? t(
                            msg(
                              "Screen Recording and Accessibility permissions are turned off on this Mac."
                            )
                          )
                        : t(
                            msg(
                              "Screen Recording permission is turned off on this Mac."
                            )
                          ))
                )
              } else if (status === "offline") {
                clearStartupTimer()
                setStreamState("offline")
                setPermissionCode("")
                setStatusMessage(
                  message || t(msg("This Mac is currently offline."))
                )
              } else if (status === "stopped") {
                clearStartupTimer()
                setStreamState("stopped")
                setPermissionCode("")
                setStatusMessage(message || t(msg("Live view stopped.")))
              }
              return
            }
            if (type === "control.state") {
              const nextState = msgData.state
              if (
                nextState === "agent" ||
                nextState === "human" ||
                nextState === "paused"
              ) {
                setControlState(nextState)
                setPausedReason(String(msgData.pausedReason ?? ""))
                if (nextState !== "human") {
                  setKeyboardOpen(false)
                  setShowHandbackNote(false)
                }
              }
              return
            }
            if (type === "input.ack" && msgData.ok === false) {
              const code = String(msgData.code ?? "")
              if (code === "takeover_required") {
                flashArbitrationHint()
              } else if (msgData.error) {
                toast.error(String(msgData.error))
              }
            }
          })

          socket.addEventListener("close", (ev) => {
            if (cancelled || ws !== socket) return
            clearStartupTimer()
            ws = null
            if (ev.code === 4412) {
              setStreamState("permissions_needed")
              setPermissionCode("")
              setStatusMessage(
                ev.reason ||
                  t(
                    msg(
                      "Screen Recording permission is turned off on this Mac."
                    )
                  )
              )
            } else if (
              streamState() !== "permissions_needed" &&
              streamState() !== "offline" &&
              streamState() !== "error"
            ) {
              setStreamState("stopped")
              if (ev.reason && ev.code !== 1000) {
                setStatusMessage(ev.reason)
              }
            }
          })

          socket.addEventListener("error", () => {
            if (cancelled || ws !== socket) return
            clearStartupTimer()
            if (streamState() === "connecting") {
              setStreamState("error")
              setStatusMessage(t(msg("Couldn't connect to live view.")))
            }
          })
        } catch (error) {
          if (cancelled) return
          setStreamState("error")
          setStatusMessage(
            error instanceof Error && error.message
              ? error.message
              : t(msg("Couldn't start live view."))
          )
        }
      }

      void connect()

      const resizeObserver =
        typeof ResizeObserver !== "undefined" && containerEl
          ? new ResizeObserver(() => pushViewportHint())
          : undefined
      if (containerEl && resizeObserver) {
        resizeObserver.observe(containerEl)
      }

      onCleanup(() => {
        cancelled = true
        resizeObserver?.disconnect()
        clearTimeout(longPressTimer)
        clearTimeout(pendingClickTimer)
        clearTimeout(hintTimer)
        closeSocket(true)
      })
    }
  )

  const flashArbitrationHint = () => {
    setArbitrationHint(true)
    clearTimeout(hintTimer)
    hintTimer = setTimeout(() => setArbitrationHint(false), 2600)
  }

  const handleTakeOver = async () => {
    if (controlBusy()) return
    setControlBusy(true)
    try {
      const updated = await takeOverComputer(props.computerId, {
        reason: "phone_takeover",
      })
      setControlState(updated.state)
      setPausedReason("")
      pushViewportHint()
      if (hasLiveFrame()) toast.success(t(msg("You have control")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't take over control")),
        where: "Live computer",
      })
    } finally {
      setControlBusy(false)
    }
  }

  const handleHandBack = async () => {
    if (controlBusy()) return
    setControlBusy(true)
    try {
      const note = handbackNote().trim()
      const updated = await handBackComputer(props.computerId, {
        ...(note ? { note } : {}),
      })
      setControlState(updated.state)
      setPausedReason("")
      setHandbackNote("")
      setShowHandbackNote(false)
      setKeyboardOpen(false)
      pushViewportHint()
      toast.success(t(msg("Control handed back to Ditto")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't hand control back")),
        where: "Live computer",
      })
    } finally {
      setControlBusy(false)
    }
  }

  const handleResume = async () => {
    if (controlBusy()) return
    setControlBusy(true)
    try {
      const updated = await resumeComputerControl(props.computerId)
      setControlState(updated.state)
      setPausedReason("")
      toast.success(t(msg("Ditto resumed")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't resume Ditto")),
        where: "Live computer",
      })
    } finally {
      setControlBusy(false)
    }
  }

  const hasLiveFrame = () =>
    streamState() === "streaming" && Boolean(frameSrc())

  // Arbitration uses the control API even if macOS has paused capture.
  const canChangeControl = () =>
    hasLiveFrame() || streamState() === "permissions_needed"

  const dispatchInput = (
    action: ComputerLiveInputAction,
    args: Record<string, unknown>
  ) => {
    if (!hasLiveFrame()) return
    if (controlState() !== "human") {
      flashArbitrationHint()
      return
    }
    const id = `in-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    if (!sendWS({ type: "input", id, action, args })) {
      void sendComputerLiveInput(props.computerId, action, args).catch(
        (error) => {
          notifyError(error, t, {
            operation: t(msg("Input could not be sent")),
            where: "Live computer",
          })
        }
      )
    }
  }

  const mapPointerToMacCoords = (
    clientX: number,
    clientY: number
  ): { x: number; y: number } | null => {
    const target = imgEl ?? containerEl
    if (!target) return null
    const rect = target.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const relY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height))
    const m = frameMetrics()
    return {
      x: Math.round(relX * m.width),
      y: Math.round(relY * m.height),
    }
  }

  const frameDistanceInCssPx = (
    a: { x: number; y: number },
    b: { x: number; y: number }
  ): number => {
    const target = imgEl ?? containerEl
    const rect = target?.getBoundingClientRect()
    const m = frameMetrics()
    const scaleX =
      rect && rect.width > 0 && m.width > 0 ? rect.width / m.width : 1
    const scaleY =
      rect && rect.height > 0 && m.height > 0 ? rect.height / m.height : 1
    return Math.hypot((b.x - a.x) * scaleX, (b.y - a.y) * scaleY)
  }

  const onStagePointerDown: JSX.EventHandlerUnion<
    HTMLDivElement,
    PointerEvent
  > = (event) => {
    if (controlState() !== "human") {
      flashArbitrationHint()
      return
    }
    const coords = mapPointerToMacCoords(event.clientX, event.clientY)
    if (!coords) return
    longPressFired = false
    pointerDownPoint = { x: coords.x, y: coords.y, at: Date.now() }
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore environments where pointer capture is unavailable (e.g. jsdom).
    }
    clearTimeout(longPressTimer)
    longPressTimer = setTimeout(() => {
      if (!pointerDownPoint) return
      longPressFired = true
      dispatchInput("right_click", {
        x: pointerDownPoint.x,
        y: pointerDownPoint.y,
      })
    }, 520)
  }

  const onStagePointerMove: JSX.EventHandlerUnion<
    HTMLDivElement,
    PointerEvent
  > = (event) => {
    if (!pointerDownPoint) return
    const coords = mapPointerToMacCoords(event.clientX, event.clientY)
    if (!coords) return
    const distCss = frameDistanceInCssPx(pointerDownPoint, coords)
    if (distCss > 14) {
      clearTimeout(longPressTimer)
    }
  }

  const onStagePointerUp: JSX.EventHandlerUnion<
    HTMLDivElement,
    PointerEvent
  > = (event) => {
    clearTimeout(longPressTimer)
    if (
      controlState() !== "human" ||
      !pointerDownPoint ||
      twoFingerGestureActive
    ) {
      pointerDownPoint = null
      return
    }
    const start = pointerDownPoint
    pointerDownPoint = null
    if (longPressFired) return
    const end = mapPointerToMacCoords(event.clientX, event.clientY) ?? start
    if (event.button === 2) {
      clearTimeout(pendingClickTimer)
      dispatchInput("right_click", { x: end.x, y: end.y })
      return
    }
    const distCss = frameDistanceInCssPx(start, end)
    if (distCss > 18) {
      clearTimeout(pendingClickTimer)
      lastTapAt = 0
      lastTapPoint = null
      dispatchInput("drag", {
        from_x: start.x,
        from_y: start.y,
        to_x: end.x,
        to_y: end.y,
      })
      return
    }
    const now = Date.now()
    const isDouble =
      lastTapPoint &&
      now - lastTapAt < 320 &&
      frameDistanceInCssPx(lastTapPoint, end) < 20
    if (isDouble) {
      clearTimeout(pendingClickTimer)
      lastTapAt = 0
      lastTapPoint = null
      dispatchInput("double_click", { x: end.x, y: end.y })
    } else {
      lastTapAt = now
      lastTapPoint = end
      clearTimeout(pendingClickTimer)
      pendingClickTimer = setTimeout(() => {
        pendingClickTimer = undefined
        dispatchInput("click", { x: end.x, y: end.y })
      }, 320)
    }
  }

  const onStageWheel: JSX.EventHandlerUnion<HTMLDivElement, WheelEvent> = (
    event
  ) => {
    if (controlState() !== "human") return
    event.preventDefault()
    const coords = mapPointerToMacCoords(event.clientX, event.clientY)
    const direction = event.deltaY > 0 ? "down" : "up"
    dispatchInput("scroll", {
      direction,
      amount: Math.max(
        1,
        Math.min(10, Math.round(Math.abs(event.deltaY) / 40))
      ),
      ...(coords ? { x: coords.x, y: coords.y } : {}),
    })
  }

  const onStageTouchStart: JSX.EventHandlerUnion<HTMLDivElement, TouchEvent> = (
    event
  ) => {
    if (event.touches.length >= 2) {
      twoFingerGestureActive = true
      pointerDownPoint = null
      clearTimeout(longPressTimer)
      clearTimeout(pendingClickTimer)
    }
  }

  const onStageTouchMove: JSX.EventHandlerUnion<HTMLDivElement, TouchEvent> = (
    event
  ) => {
    if (controlState() !== "human" || event.touches.length !== 2) {
      twoFingerStartY = null
      return
    }
    twoFingerGestureActive = true
    pointerDownPoint = null
    clearTimeout(longPressTimer)
    clearTimeout(pendingClickTimer)
    const midY = (event.touches[0].clientY + event.touches[1].clientY) / 2
    if (twoFingerStartY === null) {
      twoFingerStartY = midY
      return
    }
    const dy = midY - twoFingerStartY
    if (Math.abs(dy) >= 28) {
      twoFingerStartY = midY
      dispatchInput("scroll", {
        direction: dy < 0 ? "down" : "up",
        amount: 3,
      })
    }
  }

  const toggleModifier = (mod: string) => {
    setActiveModifiers((prev) =>
      prev.includes(mod) ? prev.filter((item) => item !== mod) : [...prev, mod]
    )
  }

  const sendSpecialKey = (key: string) => {
    const mods = activeModifiers()
    if (mods.length > 0) {
      dispatchInput("hotkey", { keys: [...mods, key].join("+") })
      setActiveModifiers([])
    } else {
      dispatchInput("press_key", { key })
    }
  }

  const sendTypedText = () => {
    const text = typeBuffer()
    if (!text) return
    const mods = activeModifiers()
    if (mods.length > 0 && text.length === 1) {
      dispatchInput("hotkey", { keys: [...mods, text.toLowerCase()].join("+") })
      setActiveModifiers([])
    } else {
      dispatchInput("type_text", { text })
    }
    setTypeBuffer("")
  }

  const focusReticleStyle = (): JSX.CSSProperties | undefined => {
    const target = props.focusTarget
    if (
      !target ||
      typeof target.x !== "number" ||
      typeof target.y !== "number"
    ) {
      return undefined
    }
    const m = frameMetrics()
    const baseW =
      typeof target.frameWidth === "number" && target.frameWidth > 0
        ? target.frameWidth
        : m.width
    const baseH =
      typeof target.frameHeight === "number" && target.frameHeight > 0
        ? target.frameHeight
        : m.height
    if (baseW <= 0 || baseH <= 0) return undefined
    const leftPct = Math.max(2, Math.min(98, (target.x / baseW) * 100))
    const topPct = Math.max(2, Math.min(98, (target.y / baseH) * 100))
    return {
      left: `${leftPct}%`,
      top: `${topPct}%`,
    }
  }

  const controlBadgeLabel = () => {
    if (streamState() === "connecting") return t(msg("Connecting…"))
    if (streamState() === "permissions_needed")
      return t(msg("Permission needed"))
    if (!hasLiveFrame()) return t(msg("Disconnected"))
    switch (controlState()) {
      case "human":
        return t(msg("You have control"))
      case "paused":
        return pausedReason() === "local_input"
          ? t(msg("Paused · Mac activity"))
          : t(msg("Paused"))
      default:
        return t(msg("Ditto in control"))
    }
  }

  return (
    <div
      class="flex min-h-0 flex-1 flex-col bg-black text-white"
      style={{ display: props.minimized ? "none" : undefined }}
      data-testid="local-computer-live-view"
      data-computer-id={props.computerId}
      data-control-state={controlState()}
      data-stream-state={streamState()}
    >
      {/* Control arbitration bar */}
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-zinc-950/95 px-2.5 py-1.5 text-xs">
        <div class="flex min-w-0 items-center gap-2">
          <span
            class={[
              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
              controlState() === "human"
                ? "bg-amber-500/20 text-amber-200"
                : controlState() === "paused"
                  ? "bg-orange-500/20 text-orange-200"
                  : "bg-emerald-500/15 text-emerald-200",
            ]}
            data-testid="live-view-control-badge"
          >
            <span
              class={[
                "size-1.5 rounded-full",
                controlState() === "human"
                  ? "bg-amber-400"
                  : controlState() === "paused"
                    ? "bg-orange-400"
                    : "bg-emerald-400",
              ]}
              aria-hidden="true"
            />
            {controlBadgeLabel()}
          </span>
          <Show when={props.focusTarget?.label}>
            {(label) => (
              <span class="truncate text-[11px] text-zinc-400">
                {t(msg("Target: {{label}}"), { label: label() })}
              </span>
            )}
          </Show>
        </div>

        <Show when={canChangeControl()}>
          <div class="flex shrink-0 items-center gap-1.5">
            <Show when={controlState() === "agent"}>
              <Button
                size="sm"
                variant="secondary"
                class="h-7 gap-1 px-2.5 text-xs"
                disabled={controlBusy()}
                onClick={() => void handleTakeOver()}
                data-testid="live-view-take-over"
              >
                <Hand size={13} aria-hidden="true" />
                <T>Take over</T>
              </Button>
            </Show>

            <Show when={controlState() === "paused"}>
              <Button
                size="sm"
                variant="secondary"
                class="h-7 gap-1 px-2.5 text-xs"
                disabled={controlBusy()}
                onClick={() => void handleResume()}
                data-testid="live-view-resume"
              >
                <Play size={13} aria-hidden="true" />
                <T>Resume Ditto</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                class="h-7 gap-1 border-white/20 bg-transparent px-2.5 text-xs text-white hover:bg-white/10"
                disabled={controlBusy()}
                onClick={() => void handleTakeOver()}
                data-testid="live-view-take-over"
              >
                <Hand size={13} aria-hidden="true" />
                <T>Take over</T>
              </Button>
            </Show>

            <Show when={controlState() === "human"}>
              <Button
                size="sm"
                variant="ghost"
                class="h-7 gap-1 px-2 text-xs text-zinc-200 hover:bg-white/10 hover:text-white"
                onClick={() => setKeyboardOpen((v) => !v)}
                aria-pressed={keyboardOpen() ? "true" : "false"}
                disabled={!hasLiveFrame()}
                data-testid="live-view-keyboard-toggle"
              >
                <Keyboard size={13} aria-hidden="true" />
                <T>Keys</T>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                class="h-7 gap-1 px-2.5 text-xs"
                disabled={controlBusy()}
                onClick={() => setShowHandbackNote((v) => !v)}
                data-testid="live-view-hand-back"
              >
                <CornerDownLeft size={13} aria-hidden="true" />
                <T>Hand back</T>
              </Button>
            </Show>
          </div>
        </Show>
      </div>

      {/* Optional hand-back note popover row */}
      <Show
        when={
          canChangeControl() && showHandbackNote() && controlState() === "human"
        }
      >
        <div class="flex shrink-0 items-center gap-2 border-b border-white/10 bg-zinc-900 px-2.5 py-1.5">
          <input
            type="text"
            value={handbackNote()}
            onInput={(e) => setHandbackNote(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleHandBack()
            }}
            placeholder={t(
              msg("Optional note for Ditto (e.g. fixed the text)…")
            )}
            class="h-7 min-w-0 flex-1 rounded-md border border-white/15 bg-zinc-950 px-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/30"
            data-testid="live-view-hand-back-note"
          />
          <Button
            size="sm"
            class="h-7 px-2.5 text-xs"
            disabled={controlBusy()}
            onClick={() => void handleHandBack()}
            data-testid="live-view-hand-back-confirm"
          >
            <T>Confirm hand back</T>
          </Button>
        </div>
      </Show>

      {/* Main video stage */}
      <div
        ref={containerEl}
        class="relative flex min-h-0 flex-1 select-none items-center justify-center overflow-hidden bg-black touch-none"
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onWheel={onStageWheel}
        onTouchStart={onStageTouchStart}
        onTouchMove={onStageTouchMove}
        onTouchEnd={(event) => {
          twoFingerStartY = null
          if (event.touches.length === 0) {
            twoFingerGestureActive = false
          }
        }}
        onTouchCancel={() => {
          twoFingerStartY = null
          twoFingerGestureActive = false
          pointerDownPoint = null
          clearTimeout(longPressTimer)
        }}
        onContextMenu={(e) => e.preventDefault()}
        data-testid="live-view-stage"
      >
        <Show when={hasLiveFrame() ? frameSrc() : undefined}>
          {(src) => (
            <div class="relative flex max-h-full max-w-full items-center justify-center">
              <img
                ref={imgEl}
                src={src()}
                alt={t(msg("Live screen of {{name}}"), {
                  name: props.computerName || "Mac",
                })}
                draggable={false}
                class="max-h-full max-w-full object-contain"
                data-testid="live-view-frame"
              />
              <Show when={focusReticleStyle()}>
                {(style) => (
                  <div
                    class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                    style={style()}
                    data-testid="live-view-target-reticle"
                  >
                    <div class="size-8 rounded-full border-2 border-amber-400 bg-amber-400/20 shadow-[0_0_0_4px_rgba(251,191,36,0.2)]" />
                  </div>
                )}
              </Show>
            </div>
          )}
        </Show>

        {/* Arbitration hint when user taps while Ditto is in control */}
        <Show when={arbitrationHint() && controlState() !== "human"}>
          <div
            class="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-zinc-900/95 px-3 py-1 text-xs text-zinc-100 ring-1 ring-white/15"
            role="status"
            data-testid="live-view-arbitration-hint"
          >
            <T>Tap Take over to control this Mac</T>
          </div>
        </Show>

        {/* Connecting overlay */}
        <Show when={streamState() === "connecting" && !frameSrc()}>
          <div
            class="flex flex-col items-center gap-2.5 px-6 text-center text-zinc-200"
            role="status"
          >
            <Loader2 size={24} class="animate-spin text-zinc-400" />
            <div class="text-sm font-medium">
              <T>Connecting to live view…</T>
            </div>
          </div>
        </Show>

        {/* Permissions needed overlay (Screen Recording / Accessibility lapsed) */}
        <Show when={streamState() === "permissions_needed"}>
          <div
            class="flex max-w-sm flex-col items-center gap-3 px-6 text-center"
            role="alert"
            data-testid="live-view-permissions-needed"
          >
            <ShieldAlert size={28} class="text-amber-400" />
            <div class="text-sm font-medium text-white">
              {permissionCode() === "accessibility_missing"
                ? t(msg("Accessibility permission needed"))
                : permissionCode() === "permissions_missing"
                  ? t(msg("Permissions needed"))
                  : t(msg("Screen Recording permission needed"))}
            </div>
            <p class="text-xs text-zinc-300">
              {statusMessage() ||
                (permissionCode() === "accessibility_missing"
                  ? t(
                      msg(
                        "Enable Accessibility for Ditto on this Mac in System Settings → Privacy & Security."
                      )
                    )
                  : permissionCode() === "permissions_missing"
                    ? t(
                        msg(
                          "Enable Screen Recording and Accessibility for Ditto on this Mac in System Settings → Privacy & Security."
                        )
                      )
                    : t(
                        msg(
                          "Enable Screen Recording for Ditto on this Mac in System Settings → Privacy & Security."
                        )
                      ))}
            </p>
            <Button
              size="sm"
              variant="secondary"
              class="h-8 gap-1.5"
              onClick={() => setGeneration((g) => g + 1)}
            >
              <RefreshCw size={13} aria-hidden="true" />
              <T>Check again</T>
            </Button>
          </div>
        </Show>

        {/* Offline / stopped / error overlay */}
        <Show
          when={
            streamState() === "offline" ||
            streamState() === "stopped" ||
            streamState() === "error"
          }
        >
          <div
            class="flex max-w-sm flex-col items-center gap-3 px-6 text-center"
            role="status"
            data-testid="live-view-disconnected"
          >
            <Show
              when={streamState() === "offline"}
              fallback={<AlertTriangle size={26} class="text-zinc-400" />}
            >
              <WifiOff size={26} class="text-zinc-400" />
            </Show>
            <div class="text-sm font-medium text-white">
              {streamState() === "offline"
                ? t(msg("Can’t reach this Mac"))
                : streamState() === "stopped"
                  ? t(msg("Live view stopped"))
                  : t(msg("Couldn't connect to live view"))}
            </div>
            <Show when={statusMessage()}>
              <p class="text-xs text-zinc-400">{statusMessage()}</p>
            </Show>
            <Button
              size="sm"
              variant="secondary"
              class="h-8 gap-1.5"
              onClick={() => setGeneration((g) => g + 1)}
              data-testid="live-view-reconnect"
            >
              <RefreshCw size={13} aria-hidden="true" />
              <T>Reconnect</T>
            </Button>
          </div>
        </Show>
      </div>

      {/* Phone keyboard bar during human takeover */}
      <Show
        when={hasLiveFrame() && keyboardOpen() && controlState() === "human"}
      >
        <div
          class="flex shrink-0 flex-col gap-1.5 border-t border-white/10 bg-zinc-950 px-2.5 py-2"
          data-testid="live-view-keyboard-bar"
        >
          <div class="flex flex-wrap items-center gap-1">
            {MODIFIER_KEYS.map((mod) => (
              <button
                type="button"
                class={[
                  "h-7 min-w-8 rounded border px-2 text-xs font-medium transition-colors",
                  activeModifiers().includes(mod.id)
                    ? "border-amber-400 bg-amber-500/25 text-amber-200"
                    : "border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800",
                ]}
                aria-pressed={
                  activeModifiers().includes(mod.id) ? "true" : "false"
                }
                onClick={() => toggleModifier(mod.id)}
              >
                {mod.label}
              </button>
            ))}
            {SPECIAL_KEYS.map((sk) => (
              <button
                type="button"
                class="h-7 rounded border border-white/15 bg-zinc-900 px-2 text-xs text-zinc-200 hover:bg-zinc-800"
                onClick={() => sendSpecialKey(sk.key)}
              >
                {sk.label}
              </button>
            ))}
          </div>
          <div class="flex items-center gap-1.5">
            <input
              type="text"
              value={typeBuffer()}
              onInput={(e) => setTypeBuffer(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  sendTypedText()
                }
              }}
              placeholder={t(msg("Type text to send to Mac…"))}
              class="h-8 min-w-0 flex-1 rounded-md border border-white/15 bg-zinc-900 px-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/30"
              data-testid="live-view-type-input"
            />
            <Button
              size="sm"
              class="h-8 gap-1 px-2.5 text-xs"
              disabled={!typeBuffer()}
              onClick={sendTypedText}
              data-testid="live-view-type-send"
            >
              <Send size={12} aria-hidden="true" />
              <T>Send</T>
            </Button>
          </div>
        </div>
      </Show>
    </div>
  )
}
