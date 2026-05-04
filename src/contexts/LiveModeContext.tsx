import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createContext,
  createSignal,
  type JSX,
  onCleanup,
  useContext,
} from "solid-js"
import { toast } from "sonner-solid"
import { track } from "@/lib/analytics"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useLiveModeAudio } from "@/hooks/useLiveModeAudio"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { hasLiveModeAccess } from "@/lib/billing-state"

type LiveModeState =
  | "idle"
  | "connecting"
  | "listening"
  | "speaking"
  | "tool_calling"
  | "muted"

interface Transcript {
  role: "user" | "assistant"
  text: string
  timestamp: number
}

interface ToolCallInfo {
  id: string
  name: string
  args: Record<string, unknown>
}

interface SessionUsage {
  /** Total credits used in this session, in token units. */
  cumulativeCreditsUsed: number
  /** Estimated session cost in USD, derived from cumulative credits. */
  sessionCostUsd: number
  /** Remaining credit balance in USD, reported by backend. */
  creditBalanceUsd: number
}

interface LiveModeContextValue {
  isActive: Accessor<boolean>
  state: Accessor<LiveModeState>
  transcripts: Accessor<Transcript[]>
  activeToolCall: Accessor<ToolCallInfo | null>
  amplitude: Accessor<number>
  sessionUsage: Accessor<SessionUsage | null>
  startLiveMode: () => Promise<void>
  stopLiveMode: () => void
  sendText: (text: string) => void
  isMuted: Accessor<boolean>
  toggleMute: () => void
}

const LiveModeContext = createContext<LiveModeContextValue | undefined>(
  undefined
)

export function useLiveMode(): LiveModeContextValue {
  const context = useContext(LiveModeContext)
  if (!context) {
    throw new Error("useLiveMode must be used within a LiveModeProvider")
  }
  return context
}

interface LiveModeProviderProps {
  children: JSX.Element
}

export function LiveModeProvider(props: LiveModeProviderProps) {
  const auth = useAuth()
  const audio = useLiveModeAudio()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const { activeThreadId } = useThreads()

  // Invalidate the active thread's conversation history so the chat feed
  // re-fetches the realtime turns the backend just persisted. Called on
  // every session-end path (server-acked, ws close, error, manual stop).
  function invalidateConversationHistory() {
    const uid = auth.user()?.uid
    if (!uid) return
    queryClient.invalidateQueries({
      queryKey: ["conversations", uid, activeThreadId() ?? "main"],
    })
  }

  const [isActive, setIsActive] = createSignal(false)
  const [state, setState] = createSignal<LiveModeState>("idle")
  const [transcripts, setTranscripts] = createSignal<Transcript[]>([])
  const [activeToolCall, setActiveToolCall] = createSignal<ToolCallInfo | null>(
    null
  )
  const [sessionUsage, setSessionUsage] = createSignal<SessionUsage | null>(
    null
  )

  let ws: WebSocket | null = null
  let wakeLock: WakeLockSentinel | null = null

  // Track last audio received time to detect silence after tool responses
  let lastAudioTime = 0
  let silenceCheckTimer: ReturnType<typeof setTimeout> | null = null
  // Timer to transition from "speaking" back to "listening" when audio stops
  let speakingEndTimer: ReturnType<typeof setTimeout> | null = null

  const SILENCE_TIMEOUT_MS = 8_000 // 8s with no audio after tool = likely stuck
  const SPEAKING_GAP_MS = 300 // 300ms gap in audio chunks = done speaking

  function resetSilenceTimer() {
    if (silenceCheckTimer) clearTimeout(silenceCheckTimer)
    silenceCheckTimer = null
  }

  function startSilenceTimer() {
    resetSilenceTimer()
    silenceCheckTimer = setTimeout(() => {
      const currentState = state()
      // If we're still "listening" after a tool result and no audio came, model is likely stuck
      if (currentState === "listening" && isActive()) {
        const elapsed = Date.now() - lastAudioTime
        if (elapsed >= SILENCE_TIMEOUT_MS) {
          toast.info("Ditto seems unresponsive. Try speaking again.")
        }
      }
    }, SILENCE_TIMEOUT_MS)
  }

  function handleMessage(event: MessageEvent) {
    let data: Record<string, unknown>
    try {
      data = JSON.parse(event.data as string)
    } catch {
      console.warn("[LiveMode] Failed to parse WebSocket message")
      return
    }

    const type = data.type as string

    switch (type) {
      case "session_started":
        setState("listening")
        break

      case "session_ended":
        toast.info("Ditto ended the call")
        resetSilenceTimer()
        cleanupSession()
        break

      case "audio":
        if (state() !== "speaking") setState("speaking")
        lastAudioTime = Date.now()
        resetSilenceTimer()
        // Reset the speaking-end timer; when audio stops arriving for
        // SPEAKING_GAP_MS, transition back to "listening".
        if (speakingEndTimer) clearTimeout(speakingEndTimer)
        speakingEndTimer = setTimeout(() => {
          if (state() === "speaking") {
            setState(audio.isMuted() ? "muted" : "listening")
          }
        }, SPEAKING_GAP_MS)
        if (typeof data.data === "string") {
          audio.playPCM(data.data)
        }
        break

      case "transcript": {
        const role = data.role as "user" | "assistant"
        const text = data.text as string
        if (role && text) {
          setTranscripts((prev) => [
            ...prev,
            { role, text, timestamp: Date.now() },
          ])
          // turnComplete on assistant transcript means model is done speaking
          if (role === "assistant" && state() === "speaking") {
            setState(audio.isMuted() ? "muted" : "listening")
          }
        }
        break
      }

      case "tool_call":
        setState("tool_calling")
        setActiveToolCall({
          id: (data.id as string) ?? "",
          name: (data.name as string) ?? "tool",
          args: (data.args as Record<string, unknown>) ?? {},
        })
        break

      case "tool_result":
        setActiveToolCall(null)
        // Don't set "listening" yet; Gemini may still produce audio after the
        // tool response. Stay in "tool_calling" briefly; the next audio or
        // transcript message will transition the state.
        startSilenceTimer()
        break

      case "interrupt":
        audio.flushPlayback()
        resetSilenceTimer()
        setState("listening")
        break

      case "error": {
        const errorMsg =
          (data.message as string) ?? "An error occurred in live mode"
        toast.error(errorMsg)
        // Auto-end session if balance depleted
        if (errorMsg.includes("balance") || errorMsg.includes("depleted")) {
          cleanupSession()
        }
        break
      }

      case "usage": {
        // Additive server message: {type, cumulativeCreditsUsed,
        // deltaCreditsUsed, creditBalanceUsd}. Credits are token units;
        // 1e9 credits = $1. Absent fields default to safe no-op.
        const cumulative = Number(data.cumulativeCreditsUsed ?? 0)
        const balance = Number(data.creditBalanceUsd ?? 0)
        setSessionUsage({
          cumulativeCreditsUsed: cumulative,
          sessionCostUsd: cumulative / 1_000_000_000,
          creditBalanceUsd: balance,
        })
        break
      }

      default:
        break
    }
  }

  async function startLiveMode() {
    if (isActive()) return

    const token = await auth.getToken()
    if (!token) {
      toast.error("Please sign in to use live mode")
      return
    }

    const user = userQuery.data
    if (user && !hasLiveModeAccess(user.billing)) {
      toast.error("Live mode requires credits or pay as you go", {
        description:
          "Free messages are for text chat. Add credits or set up pay as you go to use live mode.",
        duration: 5000,
      })
      return
    }

    setState("connecting")
    setIsActive(true)
    setTranscripts([])
    setActiveToolCall(null)
    setSessionUsage(null)

    // Keep screen awake during live mode
    try {
      if ("wakeLock" in navigator) {
        wakeLock = await navigator.wakeLock.request("screen")
        wakeLock.addEventListener("release", () => {
          wakeLock = null
        })
      }
    } catch {
      // Wake lock not supported or denied; non-fatal.
    }

    try {
      // Start audio capture first to request mic permissions
      await audio.startCapture((base64) => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "audio", data: base64 }))
        }
      })

      // Build WebSocket URL
      const wsBase = getAPIBaseURL().replace(/^http/, "ws")
      const wsUrl = `${wsBase}/api/v2/realtime/ws?token=${encodeURIComponent(token)}`

      ws = new WebSocket(wsUrl)

      ws.onopen = () => {
        // Send VAD config matching ditto-desktop's tuned parameters
        // so the backend can configure Gemini's built-in VAD
        ws!.send(
          JSON.stringify({
            type: "vad_config",
            startSensitivity: "high",
            endSensitivity: "low",
            silenceDurationMs: 500,
            prefixPaddingMs: 20,
          })
        )
        setState("listening")
        track("Live Mode Started", {
          wakeLock: wakeLock != null,
        })
      }

      ws.onmessage = handleMessage

      ws.onerror = () => {
        toast.error("Live mode connection error")
        cleanupSession()
      }

      ws.onclose = (event) => {
        if (isActive()) {
          // Unexpected close
          if (event.code !== 1000) {
            toast.error("Live mode disconnected unexpectedly")
          }
          cleanupSession()
        }
      }

      // Re-acquire wake lock when screen turns back on (browser releases it on screen lock)
      document.addEventListener("visibilitychange", handleVisibilityChange)
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to start live mode"
      toast.error(message)
      cleanupSession()
    }
  }

  function stopLiveMode() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "stop_session" }))
    }
    cleanupSession()
  }

  async function handleVisibilityChange() {
    if (document.visibilityState === "visible" && isActive()) {
      // Screen came back on; re-acquire wake lock.
      try {
        if ("wakeLock" in navigator && !wakeLock) {
          wakeLock = await navigator.wakeLock.request("screen")
          wakeLock.addEventListener("release", () => {
            wakeLock = null
          })
        }
      } catch {
        // Non-fatal
      }
    }
  }

  function cleanupSession() {
    // Refresh chat feed so persisted realtime turns appear after the session
    // ends — covers ws close, error, balance-depleted, and manual stop paths.
    // The session_ended handler also calls this directly; invalidateQueries is
    // idempotent within React Query's bookkeeping so duplicate calls are safe.
    if (isActive()) {
      invalidateConversationHistory()
    }
    resetSilenceTimer()
    if (speakingEndTimer) clearTimeout(speakingEndTimer)
    speakingEndTimer = null
    audio.stopCapture()
    audio.flushPlayback()
    document.removeEventListener("visibilitychange", handleVisibilityChange)

    // Release wake lock
    if (wakeLock) {
      wakeLock.release().catch(() => {})
      wakeLock = null
    }

    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close()
      }
      ws = null
    }

    setState("idle")
    setIsActive(false)
    setActiveToolCall(null)
    setSessionUsage(null)
  }

  function sendText(text: string) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "text", text }))
    }
  }

  onCleanup(() => {
    cleanupSession()
  })

  const value: LiveModeContextValue = {
    isActive,
    state,
    transcripts,
    activeToolCall,
    amplitude: audio.amplitude,
    sessionUsage,
    startLiveMode,
    stopLiveMode,
    sendText,
    isMuted: audio.isMuted,
    toggleMute: () => {
      audio.toggleMute()
      if (isActive()) {
        setState(audio.isMuted() ? "muted" : "listening")
      }
    },
  }

  return (
    <LiveModeContext.Provider value={value}>
      {props.children}
    </LiveModeContext.Provider>
  )
}
