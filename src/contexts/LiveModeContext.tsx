import { App as CapacitorApp } from "@capacitor/app"
import type { PluginListenerHandle } from "@capacitor/core"
import { useQueryClient } from "@tanstack/solid-query"
import {
  type Accessor,
  createContext,
  createEffect,
  createSignal,
  flush,
  onCleanup,
  onSettled,
  untrack,
  useContext,
} from "solid-js"
import {
  type LiveSocket,
  openLiveSocket,
  type VoiceStep,
} from "@/desktop/liveVoiceSocket"
import { toast } from "@/lib/toast"
import {
  canApproveByVoice,
  isDelegatedApproval,
  matchesApprovalReadBack,
} from "@/lib/liveDelegatedApproval"
import { CameraCaptureError, classifyCameraError } from "@/lib/cameraErrors"
import { track } from "@/lib/analytics"
import { getSpeechLanguages } from "@/lib/dictation/speechLanguages"
import { notifyError } from "@/lib/errors"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { msg, useT } from "@/i18n"
import { useAuth } from "@/hooks/useAuth"
import { useLiveModeAudio } from "@/hooks/useLiveModeAudio"
import {
  type LiveModeCameraDevice,
  useLiveModeCamera,
} from "@/hooks/useLiveModeCamera"
import { useThreads } from "@/hooks/useThreads"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useUser } from "@/hooks/useUser"
import { classifyMicrophoneError } from "@/lib/microphoneErrors"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import {
  getPlatformString,
  isDesktopApp,
  isNativePlatform,
} from "@/lib/platform"
import { APP_VERSION, getDeviceID } from "@/lib/deviceId"
import {
  createLiveAudioSession,
  type LiveAudioSessionState,
} from "@/lib/liveAudioSession"
import {
  createLiveClientActions,
  liveActionDriver,
} from "@/lib/liveClientActions"
import { createLiveQuietCall } from "@/lib/liveQuietCall"
import { applyChatEmoteEvent } from "@/lib/chatEmote"
import {
  computerLiveBridge,
  computerLiveValue,
} from "@/desktop/desktopComputerLive"
import {
  createDesktopLiveSessionExtension,
  type DesktopLiveSessionExtension,
} from "@/desktop/desktopLiveRuntime"
import {
  computerLiveAvailable,
  desktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import type { JSX } from "@solidjs/web"

export type LiveModeState =
  | "idle"
  | "connecting"
  | "reconnecting"
  | "listening"
  | "speaking"
  | "tool_calling"
  | "resume_unavailable"

export type LiveSessionMode = "live" | "meeting"

interface Transcript {
  role: "user" | "assistant"
  text: string
  timestamp: number
}

export type LiveClientMessage =
  | { type: "audio"; data: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "text"; text: string }
  | { type: "context"; text: string }
  | {
      type: "client_tool_result"
      id: string
      ok: boolean
      result?: unknown
      error?: string
    }
  | { type: "activity_start"; id?: string }
  | { type: "activity_end" }
  | { type: "recovery_input_ready"; id: string }
  | { type: "user_approval_response"; id: string; approved: boolean }
  | { type: "shown_approval_cards"; cardIds: string[] }
  | {
      type: "approval_read_back"
      id: string
      action: string
      target: string
    }
  | { type: "refresh_context" }

const MAX_CALL_CONTROL_NOTICE_IDS = 64

export const MIN_SUMMARIZABLE_LIVE_SESSION_MS = 10_000
export const MIN_SUMMARIZABLE_TRANSCRIPT_CHARS = 12
export const MAX_PENDING_CLIENT_MESSAGES = 240
export const LIVE_MODE_MIN_RECONNECT_DELAY_MS = 250
export const LIVE_MODE_MAX_RECONNECT_DELAY_MS = 30_000
/** Tries before a call that never started is reported as failed. */
export const LIVE_MODE_MAX_RECONNECT_ATTEMPTS = 5
/** How long the server keeps an interrupted call for its caller to return. */
export const LIVE_MODE_RESUME_WINDOW_MS = 5 * 60_000
/** Longest wait between tries for a call that was already running. */
export const LIVE_MODE_MAX_RESUME_DELAY_MS = 8_000
/** A reconnect that has not brought the call back by now is tried again. */
export const LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS = 20_000
export const LIVE_MODE_HEARTBEAT_INTERVAL_MS = 10_000
/** Silence from the server after a ping before the connection counts as dead. */
export const LIVE_MODE_HEARTBEAT_TIMEOUT_MS = 25_000
export const LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS = 3000
const LIVE_MODE_STOP_ACK_TIMEOUT_MS = 60_000
const QUIET_CALL_TOAST_ID = "live-quiet-call"

export function liveModeReconnectDelayMs(
  attempt: number,
  random: () => number = Math.random,
  maxDelayMs: number = LIVE_MODE_MAX_RECONNECT_DELAY_MS
): number {
  const exponent = Math.min(Math.max(attempt, 0), 31)
  const base = Math.min(
    maxDelayMs,
    LIVE_MODE_MIN_RECONNECT_DELAY_MS * 2 ** exponent
  )
  if (attempt <= 0) return base
  return Math.round(base / 2 + random() * (base / 2))
}

export function queuePendingLiveClientMessage(
  pendingClientMessages: LiveClientMessage[],
  message: LiveClientMessage
): void {
  if (pendingClientMessages.length >= MAX_PENDING_CLIENT_MESSAGES) {
    // Prefer dropping stale pre-open audio while preserving activity markers.
    const oldestAudioIndex = pendingClientMessages.findIndex(
      (pendingMessage) => pendingMessage.type === "audio"
    )
    pendingClientMessages.splice(
      oldestAudioIndex === -1 ? 0 : oldestAudioIndex,
      1
    )
  }

  pendingClientMessages.push(message)
}

export function shouldPollForLiveSessionSummary(
  transcripts: Transcript[],
  sessionDurationMs: number
) {
  const transcriptChars = transcripts.reduce(
    (total, transcript) => total + transcript.text.trim().length,
    0
  )

  return (
    sessionDurationMs >= MIN_SUMMARIZABLE_LIVE_SESSION_MS &&
    transcriptChars >= MIN_SUMMARIZABLE_TRANSCRIPT_CHARS
  )
}

interface ToolCallInfo {
  id: string
  name: string
  args: Record<string, unknown>
}

/**
 * A tool call the backend parked pending the user's explicit approval
 * (user_approval_request websocket message). The user must tap Approve or
 * Decline; the backend resolves the parked call from the response (or times
 * it out as a denial). See backend pkg/api/v2/realtime_user_approval.go.
 */
export interface PendingApproval {
  id: string
  name: string
  args: Record<string, unknown>
  /** Server-set: a voice-delegated task's card (backend voice_delegation). */
  delegated?: boolean
  /** Server-set: sends, payments, deletions, and merges remain strictly tap-only. */
  tapOnly?: boolean
  /** Server-set category explaining why the card is tap-only. */
  tapOnlyReason?: string
  /** Server-derived exact action label for verbal read-back verification. */
  approvalAction?: string
  /** Server-derived exact target label for verbal read-back verification. */
  approvalTarget?: string
}

export interface CallContextT3Thread {
  id: string
  threadId?: string
  title: string
  hostName?: string
  harness?: string
  status: string
  hostConnected: boolean
  pendingPrompt?: boolean
  updatedAt: string
}

export interface CallContextApproval {
  id: string
  toolName: string
  action: string
  target: string
  status: string
  tapOnly: boolean
  tapOnlyReason?: string
  createdAt: string
}

export interface CallContextReceipt {
  id: string
  kind: "approval" | "voice_task"
  action: string
  target?: string
  status: string
  summary?: string
  at: string
}

export interface CallContextSnapshot {
  generatedAt: string
  activeT3Threads: CallContextT3Thread[]
  pendingApprovals: CallContextApproval[]
  lastReceipts: CallContextReceipt[]
  degraded?: boolean
}

/** Progress of a task voice handed to the attached agent (delegated_task). */
export type DelegatedTaskStatus =
  | "queued"
  | "running"
  | "completed"
  | "awaiting_approval"
  | "failed"
  | "canceled"
  | "incomplete"

export interface DelegatedTask {
  id: string
  status: DelegatedTaskStatus
  agent: string
  text: string
}

const DELEGATED_TASK_STATUSES = new Set<DelegatedTaskStatus>([
  "queued",
  "running",
  "completed",
  "awaiting_approval",
  "failed",
  "canceled",
  "incomplete",
])

const DELEGATED_TASK_TEXT_MAX = 280

export type ApprovalResolutionStatus =
  | "sending"
  | "declining"
  | "sent"
  | "declined"
  | "expired"
  | "canceled"
  | "interrupted"
  | "failed"
  // The approved action asked for one more confirmation in the chat before it
  // runs (backend DITTO-1337). Nothing has happened yet.
  | "awaiting_confirmation"

export interface ApprovalResolution extends PendingApproval {
  status: ApprovalResolutionStatus
}

const TERMINAL_APPROVAL_STATUSES = new Set<ApprovalResolutionStatus>([
  "sent",
  "declined",
  "expired",
  "canceled",
  "interrupted",
  "failed",
  "awaiting_confirmation",
])

function resolutionHeading(
  resolution: ApprovalResolution,
  t: ReturnType<typeof useT>
): string {
  if (isDelegatedApproval(resolution)) {
    switch (resolution.status) {
      case "sending":
        return t(msg("Approving…"))
      case "declining":
        return t(msg("Canceling…"))
      case "sent":
        return t(msg("Done"))
      case "declined":
        return t(msg("Canceled"))
      case "interrupted":
        return t(msg("Result not confirmed"))
      case "canceled":
        return t(msg("Approval canceled"))
      case "expired":
        return t(msg("Approval expired"))
      case "failed":
        return t(msg("It didn’t go through"))
      case "awaiting_confirmation":
        return t(msg("Confirm it in the chat"))
    }
  }
  switch (resolution.status) {
    case "sending":
      return t(msg("Sending feedback…"))
    case "declining":
      return t(msg("Declining request…"))
    case "sent":
      return t(msg("Feedback sent"))
    case "declined":
      return t(msg("Feedback not sent"))
    case "interrupted":
      return t(msg("Result not confirmed"))
    case "canceled":
      return t(msg("Approval canceled"))
    case "expired":
      return t(msg("Approval expired"))
    case "failed":
      return t(msg("Couldn’t send feedback"))
    case "awaiting_confirmation":
      return t(msg("Confirm it in the chat"))
  }
}

function resolutionDescription(
  resolution: ApprovalResolution,
  t: ReturnType<typeof useT>
): string {
  if (isDelegatedApproval(resolution)) {
    switch (resolution.status) {
      case "sending":
      case "declining":
        return t(msg("Waiting for confirmation."))
      case "sent":
        return ""
      case "declined":
        return t(msg("Nothing was sent."))
      case "interrupted":
        return t(
          msg(
            "The connection changed during the action. Check the chat to see whether it happened."
          )
        )
      case "canceled":
      case "expired":
        return t(msg("Nothing was sent. You can still answer it in the chat."))
      case "failed":
        return t(msg("The action failed. Nothing more will happen."))
      case "awaiting_confirmation":
        return t(msg("One more confirmation is needed before it runs."))
    }
  }
  switch (resolution.status) {
    case "sending":
    case "declining":
      return t(msg("Waiting for confirmation."))
    case "sent":
      return ""
    case "declined":
      return t(msg("You declined the request."))
    case "interrupted":
      return t(
        msg(
          "The connection changed during the action. We can’t confirm whether feedback was sent."
        )
      )
    case "canceled":
      return t(msg("Connection changed before approval. No feedback was sent."))
    case "expired":
      return t(msg("Approval timed out. No feedback was sent."))
    case "failed":
      return t(msg("The server couldn’t file the report."))
    case "awaiting_confirmation":
      return t(msg("One more confirmation is needed before it runs."))
  }
}

function approvalStatusFromServer(
  value: unknown
): ApprovalResolutionStatus | null {
  return typeof value === "string" &&
    TERMINAL_APPROVAL_STATUSES.has(value as ApprovalResolutionStatus)
    ? (value as ApprovalResolutionStatus)
    : null
}

function approvalStatusFromToolResult(
  value: unknown
): ApprovalResolutionStatus | null {
  if (typeof value !== "string") return null
  try {
    const parsed = JSON.parse(value) as { reportId?: unknown; error?: unknown }
    if (typeof parsed.reportId === "string" && parsed.reportId !== "") {
      return "sent"
    }
    if (typeof parsed.error === "string" && parsed.error !== "") {
      return "failed"
    }
  } catch {
    // Older backends return human-readable denial strings. Keep this fallback
    // until every deployed backend emits user_approval_resolved.
  }
  if (value.includes("did not respond")) return "expired"
  if (value.includes("Feedback NOT sent")) return "declined"
  return null
}

/** The graph a call was started in: its URL alias and backend kg id. The kg id
 * is undefined when the graph had not resolved yet. */
export interface LiveCallGraph {
  alias: string
  kgID: string | undefined
}

interface LiveModeContextValue {
  isActive: Accessor<boolean>
  mode: Accessor<LiveSessionMode>
  state: Accessor<LiveModeState>
  transcripts: Accessor<Transcript[]>
  meetingSummary: Accessor<string>
  transcriptMayBeIncomplete: Accessor<boolean>
  recoveryNeedsInput: Accessor<boolean>
  recoveryNeedsUnmute: Accessor<boolean>
  callControlNotice: Accessor<boolean>
  activeToolCall: Accessor<ToolCallInfo | null>
  pendingApproval: Accessor<PendingApproval | null>
  approvalResolution: Accessor<ApprovalResolution | null>
  delegatedTasks: Accessor<DelegatedTask[]>
  callContextSnapshot: Accessor<CallContextSnapshot | null>
  refreshCallContext: () => void
  reportShownApprovalCard: (cardId: string, shown: boolean) => void
  reportApprovalReadBack: (
    cardId: string,
    action: string,
    target: string
  ) => void
  respondToApproval: (approved: boolean) => void
  amplitude: Accessor<number>
  speechAmplitude: Accessor<number>
  /** True while the backend is generating a session summary after voice mode ends */
  isSummarizing: Accessor<boolean>
  /** Call to dismiss the summarizing indicator (e.g. when new messages arrive) */
  clearSummarizing: () => void
  startLiveMode: () => Promise<void>
  startMeetingMode: () => Promise<void>
  restartLiveMode: () => Promise<void>
  stopLiveMode: () => void
  sendText: (text: string) => void
  isMuted: Accessor<boolean>
  toggleMute: () => void
  cameraOn: Accessor<boolean>
  cameraBusy: Accessor<boolean>
  cameraAvailable: Accessor<boolean>
  cameras: Accessor<LiveModeCameraDevice[]>
  selectedCameraId: Accessor<string>
  selectCamera: (deviceId: string) => void
  flipCamera: () => void
  toggleCamera: () => void
  getVideoElement: () => HTMLVideoElement | null
  /**
   * The thread the running call is attached to, captured when it started:
   * `null` is the main agent, `undefined` means no call. Like a phone call it
   * does not follow navigation — the user can open, read and text other
   * agents while the voice session stays with this one (DITTO-1898).
   */
  callThreadId: Accessor<string | null | undefined>
  /** The graph the call's thread lives in, captured with callThreadId, so
   * returning to the call can restore that graph after a graph switch. */
  callGraph: Accessor<LiveCallGraph | undefined>
  /** When the running call started (ms epoch), for the orb's call timer. */
  callStartedAt: Accessor<number | null>
  /** Short spoken-safe line for the orb's caption chip, e.g. "Opening Memory
   * settings…". Owned by whoever performs the action; cleared on session end. */
  actionCaption: Accessor<string | null>
  setActionCaption: (caption: string | null) => void
  /** True on Ditto Desktop when the account has the `desktop_live_mode` flag. */
  desktopAvailable: Accessor<boolean>
  /** True when the user granted Computer Use consent in the native setup window. */
  desktopComputerEnabled: Accessor<boolean>
  /** True while the active live call is connected with desktop Computer Use. */
  desktopComputerActive: Accessor<boolean>
  /** True while a desktop Computer Use tool is actively running. */
  desktopActing: Accessor<boolean>
  /** Opens native Computer Use setup or revokes active consent on Ditto Desktop. */
  toggleDesktopComputer: () => Promise<void>
}

const LiveModeContext = createContext<LiveModeContextValue | null>(null)

export function useLiveMode(): LiveModeContextValue {
  const context = useContext(LiveModeContext)
  if (!context) {
    throw new Error("useLiveMode must be used within a LiveModeProvider")
  }
  return context
}

/** For chrome that may render outside the provider (tests, embeds). */
export function useOptionalLiveMode(): LiveModeContextValue | undefined {
  return useContext(LiveModeContext) ?? undefined
}

interface LiveModeProviderProps {
  children: JSX.Element
}

export function LiveModeProvider(props: LiveModeProviderProps) {
  const t = useT()
  const auth = useAuth()
  const aiDataConsent = useAIDataConsent()
  const camera = useLiveModeCamera()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const { activeThreadId } = useThreads()

  // The call's own thread, snapshotted at start. Navigation never rebinds it.
  const [callThreadId, setCallThreadId] = createSignal<
    string | null | undefined
  >(undefined)
  const [callGraph, setCallGraph] = createSignal<LiveCallGraph | undefined>(
    undefined
  )
  const activeKgID = useActiveGraphKgID()
  const currentGraph = (): LiveCallGraph => ({
    alias: activeGraphAlias(),
    kgID: activeKgID(),
  })
  const [callStartedAt, setCallStartedAt] = createSignal<number | null>(null)

  /** The account on the call, from its start until cleanupSession. */
  let callOwnerUid = ""
  const isSignedInAs = (uid: string) =>
    !!uid && auth.user()?.uid === uid && auth.isCurrentPrincipal()
  /** Nothing crosses the call's socket for anyone but its owner. */
  const callOwnerIsPresent = () => isSignedInAs(callOwnerUid)

  // Invalidate the call thread's conversation history so its chat feed
  // re-fetches the realtime turns the backend just persisted. Called on
  // every session-end path (server-acked, ws close, error, manual stop).
  // The call may have ended while the user was viewing another agent, so the
  // thread is the one the call was attached to, not the one on screen.
  function invalidateConversationHistory(
    threadId: string | null | undefined = callThreadId()
  ) {
    const uid = auth.user()?.uid
    if (!uid) return
    // History is keyed [conversations, uid, graph, session(, variant)]; match
    // the session segment so this hits whichever graph the call ran in.
    const sessionID = threadId ?? "main"
    queryClient.invalidateQueries({
      queryKey: ["conversations", uid],
      predicate: (query) => query.queryKey[3] === sessionID,
    })
  }

  const [isActive, setIsActive] = createSignal(false)
  const [actionCaption, setActionCaption] = createSignal<string | null>(null)
  // Action feedback belongs to the call that produced it.
  createEffect(isActive, (active, previous) => {
    if (previous === undefined || active) return
    setActionCaption(null)
  })
  const [mode, setMode] = createSignal<LiveSessionMode>("live")
  const [state, setState] = createSignal<LiveModeState>("idle")
  const [transcripts, setTranscripts] = createSignal<Transcript[]>([])
  const [meetingSummary, setMeetingSummary] = createSignal("")
  const [transcriptMayBeIncomplete, setTranscriptMayBeIncomplete] =
    createSignal(false)
  const [recoveryNeedsInput, setRecoveryNeedsInput] = createSignal(false)
  const [recoveryNeedsUnmute, setRecoveryNeedsUnmute] = createSignal(false)
  const [callControlNotice, setCallControlNotice] = createSignal(false)
  const seenCallControlNotices = new Set<string>()
  let providerRecoveryId = ""
  let providerRecoveryStatus: "reconnecting" | "input_required" | null = null
  let speechActivityOpen = false
  let recoveryAwaitingSpeech = false
  let recoverySpeechCanStart = false
  let recoveryNewInputSent = false
  let recoveryAutoMuted = false

  const [activeToolCall, setActiveToolCall] = createSignal<ToolCallInfo | null>(
    null
  )
  const [pendingApproval, setPendingApproval] =
    createSignal<PendingApproval | null>(null)
  const [approvalResolution, setApprovalResolution] =
    createSignal<ApprovalResolution | null>(null)
  const [callContextSnapshot, setCallContextSnapshot] =
    createSignal<CallContextSnapshot | null>(null)
  const shownApprovalCardCounts = new Map<string, number>()
  let lastSentShownCardKey = ""
  let shownCardSyncPending = false
  let approvalReadBackBuffer = ""
  let approvalReadBackReportedId = ""
  const [isSummarizing, setIsSummarizing] = createSignal(false)
  const [desktopComputerActive, setDesktopComputerActive] = createSignal(false)
  const [desktopActing, setDesktopActing] = createSignal(false)
  let desktopExt: DesktopLiveSessionExtension | null = null
  let desktopSessionOwned = false
  let voiceAccess = false
  let voiceOffer: LiveSocket | null = null
  let unsubscribeVoice: (() => void) | undefined
  const offerId = "live-desktop-consent"

  function cancelVoiceOffer() {
    if (!voiceOffer) return
    voiceOffer = null
    toast.dismiss(offerId)
    if (!desktopSessionOwned)
      void computerLiveBridge()
        ?.computerSessionStop?.("offer-closed")
        .catch(() => {})
  }

  async function handleVoiceOffer(
    socket: LiveSocket,
    accept: boolean,
    step?: VoiceStep
  ) {
    const bridge = computerLiveBridge()
    if (
      !bridge ||
      !step ||
      !computerLiveAvailable() ||
      desktopComputerEnabled() ||
      !sessionEstablished ||
      mode() !== "live" ||
      voiceAccess ||
      !isActive() ||
      audio.isMuted()
    )
      return
    if (accept && voiceOffer !== socket) return
    if (!accept) voiceOffer = socket
    try {
      const result = await step()
      if (
        ws !== socket ||
        voiceOffer !== socket ||
        !isActive() ||
        !computerLiveAvailable() ||
        audio.isMuted()
      ) {
        if (accept && computerLiveValue(result) === true)
          void bridge.computerSessionStop?.("superseded")
        return
      }
      if (computerLiveValue(result) !== true) {
        cancelVoiceOffer()
        toast.info(t(msg("Check Computer Use permissions on this Mac.")))
        return
      }
      if (!accept) {
        toast.info(
          t(msg("Allow Ditto to see and control this Mac for this call?")),
          {
            id: offerId,
            duration: 30000,
            retention: "transient",
            description: t(
              msg(
                "Say “Yeah, enable it” to allow access. Use the Computer Use button to stop."
              )
            ),
          }
        )
        return
      }
      voiceOffer = null
      toast.dismiss(offerId)
      voiceAccess = true
      desktopSessionOwned = true
      unsubscribeVoice = bridge.onEvent((event) => {
        if (
          voiceAccess &&
          ((event.type === "computer-enabled" && !event.enabled) ||
            event.type === "overlay-gone")
        ) {
          void switchDesktopComputerMode(false)
        }
      })
      await switchDesktopComputerMode(true)
    } catch {
      cancelVoiceOffer()
      toast.error(t(msg("Couldn't update Computer Use. Try again.")))
    }
  }

  function stopDesktopExtension(
    reason = "Live session ended",
    stopMainSession = true
  ): void {
    cancelVoiceOffer()
    if (stopMainSession) {
      voiceAccess = false
      unsubscribeVoice?.()
      unsubscribeVoice = undefined
    }
    if (desktopExt) {
      desktopExt.stop(reason)
      desktopExt = null
    }
    setDesktopActing(false)
    setDesktopComputerActive(false)
    if (stopMainSession && desktopSessionOwned) {
      desktopSessionOwned = false
      void computerLiveBridge()?.computerSessionStop?.(reason)
    }
  }

  const audio = useLiveModeAudio({
    onPlaybackStart: () => {
      if (isActive() && (state() === "listening" || state() === "tool_calling"))
        setState("speaking")
    },
    onPlaybackEnd: () => {
      if (isActive() && state() === "speaking") {
        setState(activeToolCall() ? "tool_calling" : "listening")
      }
      // A long reply arrives well before it has finished playing.
      quietCall.heard()
    },
  })

  function buildLiveAudioSessionState(): LiveAudioSessionState {
    const currentMode = mode()
    const currentMuted = audio.isMuted()
    const currentState = state()
    let status: string
    if (currentMuted) {
      status = "Muted"
    } else {
      switch (currentState) {
        case "speaking":
          status = "Speaking"
          break
        case "tool_calling":
          status = "Thinking"
          break
        case "reconnecting":
          status = "Reconnecting"
          break
        case "connecting":
          status = "Connecting"
          break
        default:
          status = "Listening"
          break
      }
    }
    return {
      title: currentMode === "meeting" ? "Ditto Meeting" : "Ditto Live",
      status,
      muted: currentMuted,
      mode: currentMode,
    }
  }

  function handleToggleMute(): void {
    if (
      currentConnection?.captureMode === "continuous" &&
      recoveryAwaitingSpeech &&
      audio.isMuted()
    ) {
      if (providerRecoveryStatus === "reconnecting") {
        toast.info(
          t(msg("Reconnecting — you can unmute once the call recovers."))
        )
        return
      }
      // This explicit gesture arms capture only. It is never an utterance or
      // a transcription completion, and must precede any new PCM.
      sendLiveMessage({
        type: "recovery_input_ready",
        id: providerRecoveryId,
      })
      recoveryAwaitingSpeech = false
      setRecoveryNeedsUnmute(false)
    }
    recoveryAutoMuted = false
    audio.toggleMute()
    desktopExt?.setMuted(audio.isMuted())
  }

  const liveAudioSession = createLiveAudioSession({
    onToggleMute: () => {
      if (isActive() && state() !== "resume_unavailable") {
        handleToggleMute()
      }
    },
    onEndSession: () => {
      if (isActive()) {
        stopLiveMode()
      }
    },
    onInterruptionBegan: () => {
      if (!isActive() || state() === "resume_unavailable") return
      resetInterruptedPlayback()
    },
    onInterruptionEnded: (options) => {
      if (
        !isActive() ||
        state() === "resume_unavailable" ||
        options?.shouldResume === false
      ) {
        return
      }
      liveAudioSession.ensureActive()
      void audio.ensureActive?.()
      if (state() === "reconnecting" && !ws) {
        clearReconnectTimer()
        void connectLiveModeWebSocket(true)
      }
    },
  })

  createEffect(
    () => ({
      active: isActive(),
      sessionState: buildLiveAudioSessionState(),
      unavailable: state() === "resume_unavailable",
    }),
    ({ active, sessionState, unavailable }) => {
      if (!active || unavailable) return
      liveAudioSession.update(sessionState)
    }
  )

  let lastApprovalFeedback:
    | { id: string; status: ApprovalResolutionStatus }
    | undefined

  const dismissPendingApprovalFeedback = () => {
    if (
      lastApprovalFeedback &&
      !TERMINAL_APPROVAL_STATUSES.has(lastApprovalFeedback.status)
    ) {
      toast.dismiss(lastApprovalFeedback.id)
      lastApprovalFeedback = undefined
    }
  }

  createEffect(approvalResolution, (resolution) => {
    if (!resolution) {
      dismissPendingApprovalFeedback()
      return
    }

    const id = `live-approval:${resolution.id}`
    const terminal = TERMINAL_APPROVAL_STATUSES.has(resolution.status)
    // Brief success receipts settle quickly; explanations need reading time.
    // Use the same lifetime for the drawer and its resolution bookkeeping.
    const duration = !terminal
      ? Infinity
      : resolution.status === "sent"
        ? LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS
        : resolution.status === "interrupted"
          ? 8000
          : 6000
    if (lastApprovalFeedback?.id !== id) dismissPendingApprovalFeedback()
    if (
      lastApprovalFeedback?.id !== id ||
      lastApprovalFeedback.status !== resolution.status
    ) {
      const publish = !terminal
        ? toast.loading
        : resolution.status === "sent"
          ? toast.success
          : resolution.status === "failed"
            ? toast.error
            : resolution.status === "interrupted"
              ? toast.warning
              : toast.info
      publish(resolutionHeading(resolution, t), {
        id,
        description: resolutionDescription(resolution, t),
        retention: "transient",
        duration,
      })
      lastApprovalFeedback = { id, status: resolution.status }
    }
    if (!terminal) return

    const { status } = resolution
    const dismissTimer = setTimeout(() => {
      setApprovalResolution((current) =>
        current !== null &&
        current.id === resolution.id &&
        current.status === status
          ? null
          : current
      )
    }, duration)

    // The shared drawer owns visible expiry, including time queued behind a
    // decision. Clearing bookkeeping must not discard an unseen result.
    return () => clearTimeout(dismissTimer)
  })
  onCleanup(dismissPendingApprovalFeedback)

  // Delegated tasks (backend voice_delegation): one notification per task,
  // updated in place as the task moves. Server text is shown as plain text
  // only; a task's spoken result comes from the model separately.
  const [delegatedTasks, setDelegatedTasks] = createSignal<DelegatedTask[]>([])
  const openTaskToasts = new Set<string>()
  // Request text by task id, kept apart from the short visible list so a
  // task that scrolled out of it still shows its request on a later update.
  const delegatedTaskText = new Map<string, string>()
  const warnedUnknownFrames = new Set<string>()
  let unqueuedHandOffs = 0
  const dismissDelegatedTaskToasts = () => {
    for (const id of openTaskToasts) toast.dismiss(id)
    openTaskToasts.clear()
  }
  function showDelegatedTask(task: DelegatedTask) {
    const id = `live-task:${task.id}`
    const agent = task.agent || t(msg("Your agent"))
    const text =
      task.text.length > DELEGATED_TASK_TEXT_MAX
        ? `${task.text.slice(0, DELEGATED_TASK_TEXT_MAX - 1)}…`
        : task.text
    const options = (duration: number) => ({
      id,
      description: text,
      retention: "transient" as const,
      duration,
    })
    switch (task.status) {
      case "queued":
      case "running":
        openTaskToasts.add(id)
        toast.loading(
          t(msg("{{agent}} is working on it"), { agent }),
          options(Infinity)
        )
        return
      case "completed":
        openTaskToasts.delete(id)
        toast.success(t(msg("{{agent}} finished"), { agent }), options(8000))
        return
      case "awaiting_approval":
        openTaskToasts.delete(id)
        toast.info(
          t(msg("{{agent}} needs your approval"), { agent }),
          options(8000)
        )
        return
      case "failed":
        openTaskToasts.delete(id)
        toast.error(
          t(msg("{{agent}} couldn’t do it"), { agent }),
          options(10000)
        )
        return
      case "canceled":
        openTaskToasts.delete(id)
        toast.info(
          t(msg("{{agent}}’s task was canceled"), { agent }),
          options(6000)
        )
        return
      case "incomplete":
        openTaskToasts.delete(id)
        toast.warning(t(msg("Still working"), { agent }), {
          ...options(10000),
          description:
            text ||
            t(msg("The result will appear in the chat when it’s ready.")),
        })
        return
    }
  }
  onCleanup(dismissDelegatedTaskToasts)

  let ws: LiveSocket | null = null
  let wakeLock: WakeLockSentinel | null = null
  let nativeAppStateListener: PluginListenerHandle | null = null
  let sessionStartedAt = 0
  let startupGeneration = 0
  let activeStartup: number | null = null
  let providerDisposed = false
  let wakeLockRequest: object | null = null
  let currentConnection:
    | {
        wsBase: string
        threadId: string
        captureMode: "client_vad" | "continuous"
        mode: LiveSessionMode
      }
    | undefined
  let resumeToken = ""
  let resumeReady = false
  let sessionEstablished = false
  let connectionGeneration = 0
  let connectingGeneration: number | null = null
  let reconnectAttempts = 0
  // When the running call lost its connection; 0 while it is connected.
  let connectionLostAt = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let dialTimer: ReturnType<typeof setTimeout> | null = null
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null
  let lastServerMessageAt = 0
  const pendingClientMessages: LiveClientMessage[] = []

  // Track last audio received time to detect silence after tool responses
  let lastAudioTime = 0
  let silenceCheckTimer: ReturnType<typeof setTimeout> | null = null
  // Timer to leave the tool state if Gemini does not emit audio/transcript after a tool result
  let toolResultGraceTimer: ReturnType<typeof setTimeout> | null = null
  // Polling timer for summary generation detection
  let summaryPollTimer: ReturnType<typeof setInterval> | null = null
  let summaryPollTimeout: ReturnType<typeof setTimeout> | null = null
  const endingSockets = new Map<LiveSocket, ReturnType<typeof setTimeout>>()

  // Voice orchestration (lib/liveClientActions.ts): `client_action` frames run
  // against the app through the in-router bridge, and `client_context` keeps
  // the server's view of the route and active agent current. Context only goes
  // to a socket whose session has started.
  let contextSocket: LiveSocket | null = null
  const clientActions = createLiveClientActions({
    driver: liveActionDriver,
    sessionReady: () =>
      !!ws && ws === contextSocket && ws.readyState === WebSocket.OPEN,
    sendContext: (message) => ws?.send(JSON.stringify(message)),
  })

  // In-app navigation never ends a call: the provider sits above the Router.
  // Leaving the document does — browser Back past the first page this
  // document loaded, a reload, closing the tab — so ask first while a call
  // is active instead of ending it silently. Simulator sessions are scripted,
  // with no call to lose, and harnesses reload them freely.
  const confirmLeavingCall = (event: BeforeUnloadEvent): void => {
    if (!isActive() || import.meta.env.VITE_SIMULATOR) return
    event.preventDefault()
    event.returnValue = ""
  }
  if (typeof window !== "undefined") {
    window.addEventListener("beforeunload", confirmLeavingCall)
    onCleanup(() =>
      window.removeEventListener("beforeunload", confirmLeavingCall)
    )
  }

  // Simulator builds (the heyditto.ai demo) have no microphone pipeline or
  // realtime backend, so a session shows a scripted transcript instead of
  // opening a socket. Also used by the `?snapshot=live-mode` screenshots.
  function showSimulatorLiveSession(
    sessionMode: LiveSessionMode,
    threadId: string | null = activeThreadId(),
    graph: LiveCallGraph = currentGraph()
  ): void {
    sessionStartedAt = Date.now()
    setCallStartedAt(sessionStartedAt)
    setCallThreadId(threadId)
    setCallGraph(graph)
    setIsActive(true)
    setState("listening")
    setMode(sessionMode)
    if (sessionMode === "meeting") {
      setTranscripts([
        {
          role: "user",
          text: "Let’s ship the private beta on Friday. Maya owns the release checklist, and Omar will confirm the preview channel by Thursday afternoon.",
          timestamp: Date.now() - 12_000,
        },
        {
          role: "user",
          text: "The open question is whether onboarding should include the import step in this first release.",
          timestamp: Date.now() - 2_000,
        },
      ])
      setMeetingSummary(
        "Summary\n- The team plans to ship the private beta on Friday.\n\nDecisions\n- Keep the first release focused.\n\nAction items\n- Maya: finish the release checklist.\n- Omar: confirm the preview channel by Thursday afternoon.\n\nOpen questions\n- Include the import step in first-release onboarding?"
      )
      return
    }
    setTranscripts([
      {
        role: "user",
        text: "Turn the Drive access plan into a board update.",
        timestamp: Date.now() - 6_000,
      },
      {
        role: "assistant",
        text: "I found the CASA notes, launch checklist, and investor memo.",
        timestamp: Date.now() - 3_000,
      },
    ])
    setActiveToolCall({
      id: "snapshot-tool-call",
      name: "search_memories",
      args: { query: "Drive access CASA launch checklist investor memo" },
    })
  }

  onSettled(() => {
    if (!import.meta.env.VITE_SIMULATOR) return
    if (typeof window === "undefined") return
    const params = new URL(window.location.href).searchParams
    const snapshot = params.get("snapshot")
    if (snapshot !== "live-mode" && snapshot !== "meeting-mode") return
    showSimulatorLiveSession(snapshot === "meeting-mode" ? "meeting" : "live")
  })

  const quietCall = createLiveQuietCall({
    onAsk: () =>
      toast.info(t(msg("Still there?")), {
        id: QUIET_CALL_TOAST_ID,
        description: t(
          msg(
            "It's been quiet for a while. This call ends in 2 minutes unless someone speaks."
          )
        ),
        duration: Infinity,
        retention: "transient",
        action: { label: t(msg("Stay on the call")), onClick: quietCall.heard },
      }),
    onAnswered: () => toast.dismiss(QUIET_CALL_TOAST_ID),
    onEnd: () => {
      stopLiveMode()
      // Stays up: the person this is for isn't looking.
      toast.info(t(msg("Call ended because it was quiet")), {
        description: t(msg("You can start a new one any time.")),
        duration: Infinity,
      })
    },
  })
  onCleanup(quietCall.stop)

  const SILENCE_TIMEOUT_MS = 8_000 // 8s with no audio after tool = likely stuck
  const TOOL_RESULT_GRACE_MS = 700

  function resetSilenceTimer() {
    if (silenceCheckTimer) clearTimeout(silenceCheckTimer)
    silenceCheckTimer = null
  }

  function resetToolResultGraceTimer(): void {
    if (toolResultGraceTimer) clearTimeout(toolResultGraceTimer)
    toolResultGraceTimer = null
  }

  function startToolResultGraceTimer(): void {
    resetToolResultGraceTimer()
    toolResultGraceTimer = setTimeout(() => {
      if (state() === "tool_calling") {
        setState("listening")
      }
      toolResultGraceTimer = null
    }, TOOL_RESULT_GRACE_MS)
  }

  function startSilenceTimer() {
    resetSilenceTimer()
    silenceCheckTimer = setTimeout(() => {
      const currentState = state()
      // If we're still "listening" after a tool result and no audio came, model is likely stuck
      if (currentState === "listening" && isActive()) {
        const elapsed = Date.now() - lastAudioTime
        if (elapsed >= SILENCE_TIMEOUT_MS) {
          toast.info(t(msg("Ditto seems unresponsive — try speaking again")))
        }
      }
    }, SILENCE_TIMEOUT_MS)
  }

  function clearReconnectTimer(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  function clearConnectionWatch(): void {
    if (dialTimer) clearTimeout(dialTimer)
    dialTimer = null
    if (heartbeatTimer) clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }

  /**
   * A phone that changes networks can keep a socket that looks open but
   * reaches nobody, and no close event follows. Drop it and dial again.
   */
  function abandonSocket(
    socket: LiveSocket,
    reason: "dial_timeout" | "heartbeat_timeout"
  ): void {
    if (ws !== socket || !isActive()) return
    track("Live Mode Connection Abandoned", { reason })
    const onclose = socket.onclose
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    socket.close()
    // The browser reports the close of a dead socket only after its own long
    // timeout, so run the same handler now.
    onclose?.(new CloseEvent("close", { code: 1006 }))
  }

  function startHeartbeat(socket: LiveSocket): void {
    clearConnectionWatch()
    lastServerMessageAt = Date.now()
    let lastTickAt = Date.now()
    let pingSentAt = 0
    heartbeatTimer = setInterval(() => {
      if (ws !== socket || socket.readyState !== WebSocket.OPEN) return
      const now = Date.now()
      // A page that was asleep has not read its messages yet. Ask again
      // instead of blaming the connection for the sleep.
      const slept = now - lastTickAt > LIVE_MODE_HEARTBEAT_INTERVAL_MS * 2
      lastTickAt = now
      if (slept || lastServerMessageAt >= pingSentAt) pingSentAt = 0
      if (pingSentAt === 0) {
        pingSentAt = now
        socket.send(JSON.stringify({ type: "ping" }))
        return
      }
      if (now - pingSentAt >= LIVE_MODE_HEARTBEAT_TIMEOUT_MS)
        abandonSocket(socket, "heartbeat_timeout")
    }, LIVE_MODE_HEARTBEAT_INTERVAL_MS)
  }

  /**
   * A call that never started gives up after a few tries. A running call keeps
   * trying for as long as the server holds it, so a tunnel or a dead zone does
   * not end the conversation.
   */
  function reconnectExhausted(): boolean {
    if (!sessionEstablished)
      return reconnectAttempts >= LIVE_MODE_MAX_RECONNECT_ATTEMPTS
    return (
      connectionLostAt !== 0 &&
      Date.now() - connectionLostAt >= LIVE_MODE_RESUME_WINDOW_MS
    )
  }

  function sendLiveMessage(message: LiveClientMessage) {
    if (!callOwnerIsPresent()) return false
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message))
      return true
    }
    queuePendingLiveClientMessage(pendingClientMessages, message)
    return false
  }

  function flushPendingClientMessages(socket: LiveSocket): void {
    for (const message of pendingClientMessages) {
      socket.send(JSON.stringify(message))
      if (
        message.type === "text" &&
        message.text.trim() !== "" &&
        providerRecoveryStatus === "input_required"
      )
        recoveryNewInputSent = true
    }
    pendingClientMessages.length = 0
  }

  function isOnline(): boolean {
    return typeof navigator === "undefined" || navigator.onLine !== false
  }

  function resetInterruptedPlayback(): void {
    resetSilenceTimer()
    resetToolResultGraceTimer()
    setActiveToolCall(null)
    audio.flushPlayback()
  }

  function applyProviderRecovery(
    id: unknown,
    status: unknown,
    restoring = false
  ): boolean {
    if (
      !isActive() ||
      typeof id !== "string" ||
      !/^live-recovery-[a-f0-9-]{36}-[1-9][0-9]*$/.test(id) ||
      (status !== "reconnecting" && status !== "input_required")
    )
      return false
    if (providerRecoveryId && providerRecoveryId !== id) {
      const current = providerRecoveryId.split("-")
      const next = id.split("-")
      if (
        current.slice(0, -1).join("-") !== next.slice(0, -1).join("-") ||
        BigInt(next.at(-1)!) <= BigInt(current.at(-1)!)
      )
        return false
    }
    // Duplicate loss frames cannot roll a ready provider back to reconnecting.
    if (
      providerRecoveryId === id &&
      (providerRecoveryStatus === "input_required" ||
        providerRecoveryStatus === null)
    ) {
      // A duplicate loss event must not regress a ready provider. An accepted
      // browser reattachment still has to leave the transport reconnect state.
      if (restoring) setState("listening")
      return true
    }
    if (providerRecoveryId !== id) {
      providerRecoveryId = id
      recoveryNewInputSent = false
      recoveryAwaitingSpeech = true
      recoverySpeechCanStart = !speechActivityOpen
      if (currentConnection?.captureMode === "continuous" && !audio.isMuted()) {
        recoveryAutoMuted = true
        audio.toggleMute()
      }
      // A recovered provider must never receive queued speech from its predecessor.
      for (let index = pendingClientMessages.length - 1; index >= 0; index--) {
        if (
          pendingClientMessages[index].type !== "text" &&
          pendingClientMessages[index].type !== "user_approval_response"
        )
          pendingClientMessages.splice(index, 1)
      }
    }
    providerRecoveryStatus = status
    resetInterruptedPlayback()
    setRecoveryNeedsInput(status === "input_required")
    setRecoveryNeedsUnmute(
      status === "input_required" &&
        currentConnection?.captureMode === "continuous" &&
        recoveryAwaitingSpeech
    )
    setState(status === "reconnecting" ? "reconnecting" : "listening")
    if (status === "input_required" && ws?.readyState === WebSocket.OPEN)
      flushPendingClientMessages(ws)
    return true
  }

  function clearRecoveryForNewReply(): void {
    if (providerRecoveryStatus !== "input_required" || !recoveryNewInputSent)
      return
    setRecoveryNeedsInput(false)
    providerRecoveryStatus = null
  }

  function scheduleLiveModeReconnect(): void {
    if (!currentConnection || !isActive()) return
    clearConnectionWatch()
    if (sessionEstablished) connectionLostAt ||= Date.now()
    if (reconnectExhausted()) {
      failConnection({ code: "live_connection_failed" }, "retry_limit")
      return
    }

    resetInterruptedPlayback()
    setState("reconnecting")
    ws = null
    if (!isOnline()) {
      clearReconnectTimer()
      return
    }

    const attempt = reconnectAttempts
    const delayMs = liveModeReconnectDelayMs(
      attempt,
      undefined,
      sessionEstablished ? LIVE_MODE_MAX_RESUME_DELAY_MS : undefined
    )

    clearReconnectTimer()
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (!isActive() || !currentConnection) return
      void connectLiveModeWebSocket(true)
    }, delayMs)
    track("Live Mode Reconnect Scheduled", {
      attempt: reconnectAttempts + 1,
      delayMs,
    })
  }

  async function connectLiveModeWebSocket(
    isReconnect = false,
    initialToken?: string
  ): Promise<void> {
    const config = currentConnection
    const generation = connectionGeneration
    if (
      !config ||
      !isActive() ||
      !isOnline() ||
      ws ||
      connectingGeneration === generation
    ) {
      return
    }
    // Count dials here so online/foreground events cannot bypass the limit.
    // Only session_started resets it; opening a socket is not admission.
    // A running call always gets the dial: after a long time offline the
    // server knows whether it still holds the call.
    if (isReconnect) {
      if (!sessionEstablished && reconnectExhausted()) {
        failConnection({ code: "live_connection_failed" }, "retry_limit")
        return
      }
      reconnectAttempts += 1
    }
    connectingGeneration = generation

    try {
      let token = initialToken
      try {
        token ??= await auth.getToken()
      } catch {
        if (generation === connectionGeneration && isActive()) {
          scheduleLiveModeReconnect()
        }
        return
      }
      if (generation !== connectionGeneration || !isActive()) return
      // The token is the active account's; the call and its resume token may
      // still be the previous one's. The account change ends that call.
      if (!callOwnerIsPresent()) return
      if (!token) {
        markResumeUnavailable(
          t(msg("Please sign in again to continue Live Mode."))
        )
        return
      }

      const desktopBridge = computerLiveBridge()
      const wantDesktopComputer =
        config.mode === "live" &&
        !!desktopBridge &&
        computerLiveAvailable() &&
        (desktopComputerEnabled() || voiceAccess)
      let attachDesktopComputer = false
      if (wantDesktopComputer && desktopBridge.computerSessionStart) {
        try {
          const started = await desktopBridge.computerSessionStart()
          if (generation !== connectionGeneration || !isActive()) {
            if (computerLiveValue(started) === true) {
              void desktopBridge.computerSessionStop?.("superseded")
            }
            return
          }
          attachDesktopComputer = computerLiveValue(started) === true
          if (attachDesktopComputer) {
            desktopSessionOwned = true
          }
        } catch {
          attachDesktopComputer = false
        }
      }

      const wsParams = new URLSearchParams({
        token,
        session_id: config.threadId,
        // A WebSocket upgrade cannot carry the X-Device-ID / X-App-Version /
        // X-Platform headers every other request sends, so Live Mode feedback
        // reached the team without them.
        device_id: getDeviceID(),
        app_version: APP_VERSION,
        platform: getPlatformString(),
        client_caps:
          config.mode === "live" &&
          desktopBridge?.openVoiceSocket &&
          computerLiveAvailable() &&
          !wantDesktopComputer
            ? "delegated_task,desktop_offer"
            : "delegated_task",
      })
      if (config.mode === "meeting") {
        wsParams.set("mode", "meeting")
      }
      if (attachDesktopComputer) {
        wsParams.set("client", "ditto-desktop")
      }
      if (config.captureMode === "client_vad") {
        wsParams.set("activity_detection", "client_vad")
      }
      // The user's languages, primary first, so unclear speech is not heard
      // as another language and answered in it (FB-106).
      const speechLanguages = getSpeechLanguages()
      if (speechLanguages.length > 0) {
        wsParams.set("languages", speechLanguages.join(","))
      }
      if (isReconnect && resumeToken) {
        wsParams.set("resume_token", resumeToken)
      }
      const wsUrl = `${config.wsBase}/api/v2/realtime/ws?${wsParams.toString()}`
      let socket: LiveSocket
      try {
        socket = openLiveSocket(
          wsUrl,
          wsParams.get("client_caps")?.includes("desktop_offer")
            ? desktopBridge?.openVoiceSocket
            : undefined
        )
      } catch {
        stopDesktopExtension("Socket failed to open", true)
        if (generation === connectionGeneration && isActive()) {
          scheduleLiveModeReconnect()
        }
        return
      }
      ws = socket
      if (isReconnect) {
        clearConnectionWatch()
        dialTimer = setTimeout(
          () => abandonSocket(socket, "dial_timeout"),
          LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS
        )
      }
      if (attachDesktopComputer && desktopBridge) {
        stopDesktopExtension("Socket replaced", false)
        desktopExt = createDesktopLiveSessionExtension({
          bridge: desktopBridge,
          send: (message) => {
            if (ws === socket && socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify(message))
            }
          },
          isOpen: () =>
            ws === socket &&
            socket.readyState === WebSocket.OPEN &&
            sessionEstablished,
          bufferedAmount: () => (ws === socket ? socket.bufferedAmount : 0),
          onActingChange: (acting) => {
            if (ws === socket) setDesktopActing(acting)
          },
          onScreenUnavailable: () => {
            if (ws !== socket) return
            toast.error(t(msg("Ditto can't see your screen")), {
              id: "live-screen-unavailable",
              description: t(
                msg(
                  "Check that Ditto Computer Use is on in System Settings, under Screen & System Audio Recording."
                )
              ),
              action: {
                label: t(msg("Open setup")),
                onClick: () => void desktopBridge.openSetup(),
              },
            })
          },
        })
        desktopExt.setMuted(audio.isMuted())
        setDesktopComputerActive(true)
      } else {
        stopDesktopExtension("computer-disabled", true)
      }

      socket.onopen = () => {
        if (ws !== socket) return
        clearReconnectTimer()
      }

      socket.onmessage = (event, step) =>
        handleMessage(event, socket, isReconnect, step)

      socket.onerror = () => {
        // Browsers normally follow this with onclose, where we can distinguish
        // clean shutdown from deploy/network reconnect.
      }

      socket.onclose = (event) => {
        if (ws !== socket || !isActive()) return
        stopDesktopExtension("Socket closed", false)
        track("Live Mode Disconnected", {
          closeCode: event.code,
          resumeReady,
        })
        if (sessionEstablished && !resumeToken) {
          markResumeUnavailable(
            t(
              msg(
                "This Live Mode session does not support reconnecting safely."
              )
            )
          )
          return
        }
        scheduleLiveModeReconnect()
      }
    } finally {
      if (connectingGeneration === generation) {
        connectingGeneration = null
      }
    }
  }

  function failConnection(
    error: Record<string, unknown>,
    reason: "server_error" | "retry_limit"
  ): void {
    const retryMode = mode()
    const retryUser = auth.user()?.uid
    const retryThread = callThreadId() ?? null
    const retryGraph = callGraph() ?? currentGraph()
    track("Live Mode Connection Failed", {
      reason,
      attempt: reconnectAttempts,
      sessionEstablished,
      mode: retryMode,
    })
    // A server error is a failed session, including on older backends that
    // send only message text. Detach close handlers before releasing capture
    // so a following close cannot start a new admission attempt.
    cleanupSession()
    flush()
    notifyError(
      {
        ...error,
        code:
          typeof error.code === "string"
            ? error.code
            : "live_connection_failed",
      },
      t,
      {
        // A setup refusal never connected, so keep its own "couldn't
        // start" title rather than "disconnected" (FB-75).
        operation:
          error.code === "live_setup_too_large"
            ? undefined
            : retryMode === "meeting"
              ? t(msg("Meeting mode disconnected"))
              : t(msg("Live Mode disconnected")),
        where: retryMode === "meeting" ? "Meeting mode" : "Live Mode",
        onRetry: () => {
          // Drawer actions can outlive the call or its account. A retry
          // calls the same agent back wherever the user is now.
          if (providerDisposed || auth.user()?.uid !== retryUser) return
          void startSession(retryMode, retryThread, retryGraph)
        },
      }
    )
  }

  function markResumeUnavailable(message: string): void {
    stopDesktopExtension("resume_unavailable", true)
    quietCall.stop()
    clearReconnectTimer()
    clearConnectionWatch()
    connectionGeneration += 1
    if (ws) {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      ws.close()
      ws = null
    }
    pendingClientMessages.length = 0
    camera.stopCamera()
    audio.stopCapture()
    audio.flushPlayback()
    void liveAudioSession.stop()
    removeNativeAppStateListener()
    // A call that cannot resume must not keep the screen on: drop the held
    // lock and orphan any in-flight request (acquireWakeLock releases a lock
    // whose request is no longer current).
    wakeLockRequest = null
    if (wakeLock) {
      wakeLock.release().catch(() => {})
      wakeLock = null
    }
    setRecoveryNeedsInput(false)
    setRecoveryNeedsUnmute(false)
    setCallControlNotice(false)
    setState("resume_unavailable")
    toast.error(message)
    track("Live Mode Resume Unavailable")
  }

  function handleMessage(
    event: MessageEvent,
    socket: LiveSocket,
    isReconnect: boolean,
    step?: VoiceStep
  ) {
    if (ws !== socket || !callOwnerIsPresent()) return
    let data: Record<string, unknown>
    try {
      data = JSON.parse(event.data as string)
    } catch {
      console.warn("[LiveMode] Failed to parse WebSocket message")
      return
    }

    const type = data.type as string
    lastServerMessageAt = Date.now()

    switch (type) {
      case "pong":
        break
      case "desktop_offer":
        void handleVoiceOffer(socket, false, step)
        break
      case "desktop_offer_closed":
        cancelVoiceOffer()
        break
      case "desktop_offer_accepted":
        void handleVoiceOffer(socket, true, step)
        break
      case "session_started": {
        if (isReconnect && resumeToken && data.resumed !== true) {
          markResumeUnavailable(
            t(msg("The previous Live Mode session could not be resumed."))
          )
          break
        }
        const nextResumeToken = data.resumeToken
        if (typeof nextResumeToken === "string" && nextResumeToken !== "") {
          resumeToken = nextResumeToken
        }
        let restoredRecovery = applyProviderRecovery(
          data.recoveryId,
          data.recoveryStatus,
          true
        )
        const restoredAudioStatus =
          restoredRecovery &&
          providerRecoveryStatus === "reconnecting" &&
          data.audioRecoveryId === providerRecoveryId
            ? "reconnecting"
            : "input_required"
        if (
          applyProviderRecovery(data.audioRecoveryId, restoredAudioStatus, true)
        ) {
          // The visible notice may have been consumed by a typed reply while
          // audio still requires a new speech boundary or capture gesture.
          recoveryAwaitingSpeech = true
          recoverySpeechCanStart = !speechActivityOpen
          const continuous = currentConnection?.captureMode === "continuous"
          if (continuous && !audio.isMuted()) {
            recoveryAutoMuted = true
            audio.toggleMute()
          }
          setRecoveryNeedsUnmute(
            continuous && providerRecoveryStatus !== "reconnecting"
          )
          if (!restoredRecovery)
            setRecoveryNeedsInput(
              !continuous && providerRecoveryStatus === "input_required"
            )
          restoredRecovery = true
        }
        if (
          !restoredRecovery &&
          data.recoveryId == null &&
          data.recoveryStatus == null &&
          data.audioRecoveryId == null
        ) {
          // An accepted server snapshot with no gates supersedes transport
          // state from the old socket. Keep the ID ledger for duplicate fencing.
          providerRecoveryStatus = null
          recoveryAwaitingSpeech = false
          recoverySpeechCanStart = false
          recoveryNewInputSent = false
          setRecoveryNeedsInput(false)
          setRecoveryNeedsUnmute(false)
        }
        if (
          isActive() &&
          data.contextMode === "native_context" &&
          data.contextReason !== "provider_recovery_incomplete_generation" &&
          (!restoredRecovery || typeof data.contextReason === "string")
        )
          setTranscriptMayBeIncomplete(true)
        sessionEstablished = true
        quietCall.start()
        resumeReady = resumeToken !== ""
        if (providerRecoveryStatus !== "reconnecting")
          flushPendingClientMessages(socket)
        if (!restoredRecovery) setState("listening")
        reconnectAttempts = 0
        connectionLostAt = 0
        clearConnectionWatch()
        if (data.heartbeat === true) startHeartbeat(socket)
        contextSocket = socket
        clientActions.sessionStarted()
        if (
          mode() !== "meeting" &&
          (shownApprovalCardCounts.size > 0 ||
            shownCardSyncPending ||
            lastSentShownCardKey !== "")
        ) {
          syncShownApprovalCards(true)
        }
        if (voiceAccess) {
          const capabilities = data.desktopComputer as
            | { tools?: unknown }
            | undefined
          if (
            !Array.isArray(capabilities?.tools) ||
            !capabilities.tools.length
          ) {
            void switchDesktopComputerMode(false)
            break
          }
          toast.info(t(msg("Computer Use enabled for this call")))
        }
        desktopExt?.start()
        if (isReconnect) {
          track(
            currentConnection?.mode === "meeting"
              ? "Meeting Mode Reconnected"
              : "Live Mode Reconnected",
            { resumed: data.resumed === true }
          )
        } else {
          track(
            currentConnection?.mode === "meeting"
              ? "Meeting Mode Started"
              : "Live Mode Started",
            {
              wakeLock: wakeLock != null,
              captureMode: currentConnection?.captureMode ?? "unknown",
            }
          )
        }
        break
      }

      case "provider_recovery":
        if (data.contextMode === "native_context")
          applyProviderRecovery(data.id, data.status)
        break

      case "call_control_notice":
        // A denied end request is an explicit control decision, not a lost
        // connection or proof that the provider finished replying. Render only
        // fixed translated UI copy, never a provider-supplied message.
        if (
          isActive() &&
          mode() === "live" &&
          state() !== "resume_unavailable" &&
          data.code === "end_call_denied" &&
          data.status === "active" &&
          typeof data.id === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            data.id
          ) &&
          !seenCallControlNotices.has(data.id)
        ) {
          if (seenCallControlNotices.size >= MAX_CALL_CONTROL_NOTICE_IDS) {
            const oldest = seenCallControlNotices.values().next().value
            if (oldest !== undefined) seenCallControlNotices.delete(oldest)
          }
          seenCallControlNotices.add(data.id)
          setCallControlNotice(true)
        }
        break

      case "context_fallback":
        // Only a known machine state controls this notice. Never render the
        // server message/reason, and ignore late events while awaiting End ack.
        if (isActive() && data.status === "native_context")
          setTranscriptMayBeIncomplete(true)
        break

      case "session_resumption_ready": {
        const nextResumeToken = data.resumeToken
        if (typeof nextResumeToken === "string" && nextResumeToken !== "") {
          resumeToken = nextResumeToken
          resumeReady = true
        }
        break
      }

      case "resume_unavailable":
        markResumeUnavailable(
          typeof data.message === "string"
            ? data.message
            : t(msg("This Live Mode session can no longer be resumed."))
        )
        break

      case "session_ended":
        toast.info(t(msg("Ditto ended the call")))
        resetSilenceTimer()
        cleanupSession()
        break

      case "audio":
        desktopExt?.noteActivity()
        if (
          providerRecoveryStatus === "reconnecting" ||
          (providerRecoveryStatus === "input_required" && !recoveryNewInputSent)
        )
          break
        if (typeof data.data === "string" && data.data !== "") {
          setCallControlNotice(false)
          clearRecoveryForNewReply()
        }
        resetToolResultGraceTimer()
        if (mode() === "meeting") {
          // Gemini Live currently emits audio for every model response. Meeting
          // Mode discards it so Ditto never talks over the room; the matching
          // output transcript becomes the rolling notes instead.
          if (state() !== "listening") setState("listening")
          break
        }
        quietCall.heard()
        lastAudioTime = Date.now()
        resetSilenceTimer()
        if (typeof data.data === "string") {
          // playPCM owns the speaking lifecycle. Its playback callbacks follow
          // the Web Audio queue, so network and transcript completion cannot
          // close the mouth while buffered output is still audible.
          audio.playPCM(data.data)
        }
        break

      case "transcript": {
        desktopExt?.noteActivity()
        const role = data.role as "user" | "assistant"
        const text = data.text as string
        if (mode() === "meeting" && role === "assistant") break
        if (role && text) {
          quietCall.heard()
          if (role === "assistant") {
            if (
              providerRecoveryStatus === "reconnecting" ||
              (providerRecoveryStatus === "input_required" &&
                !recoveryNewInputSent)
            )
              break
            clearRecoveryForNewReply()
          }
          if (
            role === "assistant" &&
            typeof text === "string" &&
            text.trim() !== ""
          )
            setCallControlNotice(false)
          setTranscripts((prev) => [
            ...prev,
            { role, text, timestamp: Date.now() },
          ])
          if (role === "user") {
            // Reset the read-back accumulator on each user turn so read-back
            // must come from a single assistant read-back response rather than
            // words pieced together across unrelated earlier turns.
            approvalReadBackBuffer = ""
          }
          if (role === "assistant" && typeof text === "string") {
            const currentApproval = pendingApproval()
            if (
              currentApproval &&
              canApproveByVoice(currentApproval) &&
              currentApproval.approvalAction?.trim() &&
              currentApproval.approvalTarget?.trim() &&
              approvalReadBackReportedId !== currentApproval.id
            ) {
              approvalReadBackBuffer = `${approvalReadBackBuffer} ${text}`
              if (
                matchesApprovalReadBack(
                  approvalReadBackBuffer,
                  currentApproval.approvalAction,
                  currentApproval.approvalTarget
                )
              ) {
                approvalReadBackBuffer = ""
                approvalReadBackReportedId = currentApproval.id
                reportApprovalReadBack(
                  currentApproval.id,
                  currentApproval.approvalAction,
                  currentApproval.approvalTarget
                )
              }
            }
          }
          if (state() === "tool_calling") {
            resetToolResultGraceTimer()
            setState("listening")
          }
        }
        break
      }

      case "meeting_summary":
        if (mode() === "meeting" && typeof data.text === "string") {
          setMeetingSummary(data.text.trim())
        }
        break

      case "tool_call":
        if (mode() === "meeting") break
        desktopExt?.noteActivity()
        quietCall.heard()
        resetToolResultGraceTimer()
        setActiveToolCall({
          id: (data.id as string) ?? "",
          name: (data.name as string) ?? "tool",
          args: (data.args as Record<string, unknown>) ?? {},
        })
        if (!audio.isPlaying()) setState("tool_calling")
        break

      case "user_approval_request":
        if (mode() === "meeting") {
          sendLiveMessage({
            type: "user_approval_response",
            id: (data.id as string) ?? "",
            approved: false,
          })
          break
        }
        // The backend parked a tool call pending explicit user approval —
        // show the Approve/Decline card. The call stays parked server-side
        // until the user responds or it times out as a denial.
        setApprovalResolution(null)
        approvalReadBackBuffer = ""
        approvalReadBackReportedId = ""
        setPendingApproval({
          id: (data.id as string) ?? "",
          name: (data.name as string) ?? "tool",
          args: (data.args as Record<string, unknown>) ?? {},
          // Only the server's top-level fields set delegated / tap-only / read-back metadata.
          ...(data.delegated === true ? { delegated: true } : {}),
          ...(data.tapOnly === true ? { tapOnly: true } : {}),
          ...(typeof data.tapOnlyReason === "string" && data.tapOnlyReason
            ? { tapOnlyReason: data.tapOnlyReason }
            : {}),
          ...(typeof data.approvalAction === "string" && data.approvalAction
            ? { approvalAction: data.approvalAction }
            : {}),
          ...(typeof data.approvalTarget === "string" && data.approvalTarget
            ? { approvalTarget: data.approvalTarget }
            : {}),
        })
        break

      case "call_context_snapshot": {
        if (mode() === "meeting") break
        if (data.snapshot && typeof data.snapshot === "object") {
          setCallContextSnapshot(data.snapshot as CallContextSnapshot)
        }
        break
      }

      case "voice_main_task":
      case "delegated_task": {
        if (mode() === "meeting") break
        const status = data.status as DelegatedTaskStatus
        if (!DELEGATED_TASK_STATUSES.has(status)) break
        // A failed hand-off has no task id yet; still show it, each one
        // separately.
        const id =
          typeof data.id === "string" && data.id
            ? data.id
            : `unqueued-${++unqueuedHandOffs}`
        const incoming = typeof data.text === "string" ? data.text.trim() : ""
        const task: DelegatedTask = {
          id,
          status,
          agent: typeof data.name === "string" ? data.name : "",
          // The queued frame carries the request; later frames carry the
          // result. Keep the request until a result replaces it.
          text: incoming || (delegatedTaskText.get(id) ?? ""),
        }
        if (
          status === "completed" ||
          status === "failed" ||
          status === "canceled"
        ) {
          // Final: nothing later needs the request. Approval and
          // still-working states keep it, because the task can resume or be
          // canceled afterwards with a frame that carries no text.
          delegatedTaskText.delete(id)
        } else if ((status === "queued" || status === "running") && incoming) {
          // Only the request is remembered, never a status line such as
          // "Waiting for your approval."
          delegatedTaskText.set(id, incoming)
          // Safety bound only: settled tasks leave the map, so it holds the
          // in-progress tasks and never reaches this in practice.
          if (delegatedTaskText.size > 50) {
            const oldest = delegatedTaskText.keys().next().value
            if (oldest !== undefined) delegatedTaskText.delete(oldest)
          }
        }
        setDelegatedTasks((tasks) =>
          [...tasks.filter((existing) => existing.id !== id), task].slice(-5)
        )
        showDelegatedTask(task)
        break
      }

      case "user_approval_resolved": {
        const id = (data.id as string) ?? ""
        approvalReadBackBuffer = ""
        if (
          id &&
          data.status !== "not_recorded" &&
          approvalReadBackReportedId === id
        ) {
          approvalReadBackReportedId = ""
        }
        if (id && data.status === "not_recorded") {
          // The answer did not land; nothing changed and the card is still
          // open on the server. Show it again rather than a final failure.
          const card =
            (pendingApproval()?.id === id ? pendingApproval() : null) ??
            (approvalResolution()?.id === id ? approvalResolution() : null)
          if (card) {
            const {
              id: cardId,
              name,
              args,
              delegated,
              tapOnly,
              tapOnlyReason,
              approvalAction,
              approvalTarget,
            } = card
            setApprovalResolution(null)
            setPendingApproval({
              id: cardId,
              name,
              args,
              ...(delegated ? { delegated: true } : {}),
              ...(tapOnly ? { tapOnly: true } : {}),
              ...(tapOnlyReason ? { tapOnlyReason } : {}),
              ...(approvalAction ? { approvalAction } : {}),
              ...(approvalTarget ? { approvalTarget } : {}),
            })
          }
          // Its own toast id: clearing the resolution above dismisses the
          // pending "Sending…" receipt, which uses live-approval:<id>.
          toast.warning(t(msg("Your answer wasn’t recorded")), {
            id: `live-approval-retry:${id}`,
            description: card
              ? t(msg("Nothing changed. Try again, or answer it in the chat."))
              : t(msg("Nothing changed. You can answer it in the chat.")),
            retention: "transient",
            duration: 6000,
          })
          break
        }
        const status = approvalStatusFromServer(data.status)
        if (!id || !status) break
        const current =
          (pendingApproval()?.id === id ? pendingApproval() : null) ??
          (approvalResolution()?.id === id ? approvalResolution() : null)
        if ((status === "canceled" || status === "interrupted") && !current)
          break
        setPendingApproval((approval) =>
          approval?.id === id ? null : approval
        )
        setApprovalResolution({
          id,
          name: current?.name ?? (data.name as string) ?? "tool",
          args: current?.args ?? {},
          ...(current?.delegated ? { delegated: true } : {}),
          ...(current?.tapOnly ? { tapOnly: true } : {}),
          ...(current?.tapOnlyReason
            ? { tapOnlyReason: current.tapOnlyReason }
            : {}),
          ...(current?.approvalAction
            ? { approvalAction: current.approvalAction }
            : {}),
          ...(current?.approvalTarget
            ? { approvalTarget: current.approvalTarget }
            : {}),
          status,
        })
        break
      }

      case "tool_result": {
        setActiveToolCall(null)
        // Backward-compatible terminal fallback for an older backend or a
        // dropped user_approval_resolved frame. Never infer success from model
        // speech: only the server's actual tool result can close this card.
        const approval =
          (pendingApproval()?.id === data.id ? pendingApproval() : null) ??
          (approvalResolution()?.id === data.id ? approvalResolution() : null)
        if (approval) {
          setPendingApproval(null)
          const status = approvalStatusFromToolResult(data.result)
          if (status) {
            setApprovalResolution({ ...approval, status })
          }
        }
        // Don't set "listening" yet — Gemini may still produce audio after the
        // tool response. Stay in "tool_calling" briefly; the next audio or
        // transcript message will transition the state.
        startToolResultGraceTimer()
        startSilenceTimer()
        break
      }

      case "interrupt":
        desktopExt?.cancelQueued("The user interrupted before this action ran.")
        resetToolResultGraceTimer()
        audio.flushPlayback()
        resetSilenceTimer()
        setState("listening")
        break

      case "client_tool_call":
        if (mode() === "meeting") break
        desktopExt?.noteActivity()
        if (desktopExt) {
          desktopExt.handleToolCall(data)
        } else if (
          typeof data.id === "string" &&
          data.id &&
          ws === socket &&
          socket.readyState === WebSocket.OPEN
        ) {
          socket.send(
            JSON.stringify({
              type: "client_tool_result",
              id: data.id,
              ok: false,
              error: "Desktop Computer Use is not active.",
            })
          )
        }
        break

      case "client_tool_cancel":
        desktopExt?.cancelTools(data.ids)
        break

      case "chat.emote":
      case "emote":
        applyChatEmoteEvent(
          callThreadId() ?? "main",
          callGraph()?.kgID ?? "",
          data
        )
        break

      case "error": {
        failConnection(data, "server_error")
        break
      }

      case "client_action":
        desktopExt?.noteActivity()
        // Results go only to the socket that asked; the server times out
        // actions whose socket dropped.
        clientActions.handle(data, (result) => {
          if (ws === socket && socket.readyState === WebSocket.OPEN)
            socket.send(JSON.stringify(result))
        })
        break

      default: {
        const frameType = typeof data.type === "string" ? data.type : "missing"
        if (
          !warnedUnknownFrames.has(frameType) &&
          warnedUnknownFrames.size < 20
        ) {
          warnedUnknownFrames.add(frameType)
          console.warn("[LiveMode] Ignored unknown server frame type", {
            type: frameType,
            appVersion: APP_VERSION,
          })
        }
        break
      }
    }
  }

  async function startSession(
    nextMode: LiveSessionMode,
    // Captured before the first await: consent and microphone prompts can
    // take a while, and the call belongs to the agent the user pressed call
    // on, not to whatever they open while the prompt is up.
    threadId: string | null = activeThreadId(),
    graph: LiveCallGraph = currentGraph()
  ): Promise<void> {
    if (providerDisposed || isActive() || activeStartup !== null) return
    const generation = ++startupGeneration
    activeStartup = generation
    const ownerUid = auth.user()?.uid ?? ""
    const isCurrentStart = () =>
      !providerDisposed &&
      startupGeneration === generation &&
      activeStartup === generation &&
      (auth.user()?.uid ?? "") === ownerUid &&
      auth.isCurrentPrincipal()
    const isCurrentSession = () =>
      !providerDisposed && startupGeneration === generation && isActive()
    try {
      const consentGranted =
        await aiDataConsent.ensureAIDataConsent("live_voice")
      if (!isCurrentStart()) return
      if (!consentGranted) {
        toast.info(
          t(msg("AI processing permission is required before live voice."))
        )
        return
      }

      const token = await auth.getToken()
      if (!isCurrentStart()) return
      if (!token || !ownerUid) {
        toast.error(
          nextMode === "meeting"
            ? t(msg("Please sign in to use meeting mode"))
            : t(msg("Please sign in to use live mode"))
        )
        return
      }

      callOwnerUid = ownerUid

      // Show tasteful notice for free tier users
      const user = userQuery.isPending ? undefined : userQuery.data
      if (user && user.subscriptionStatus === "free") {
        toast.info(
          nextMode === "meeting"
            ? t(msg("Meeting mode will use your subscription balance"))
            : t(msg("Live mode will use your subscription balance")),
          {
            description: t(
              msg(
                "You're on the free plan. This session will draw from your available dollar balance."
              )
            ),
            duration: 5000,
          }
        )
      }

      if (import.meta.env.VITE_SIMULATOR) {
        showSimulatorLiveSession(nextMode, threadId, graph)
        flush()
        return
      }

      setMode(nextMode)
      setState("connecting")
      setCallThreadId(threadId)
      setCallGraph(graph)
      setIsActive(true)
      flush()
      sessionStartedAt = Date.now()
      setCallStartedAt(sessionStartedAt)
      setTranscripts([])
      setMeetingSummary("")
      setTranscriptMayBeIncomplete(false)
      setRecoveryNeedsInput(false)
      setRecoveryNeedsUnmute(false)
      setCallControlNotice(false)
      seenCallControlNotices.clear()
      providerRecoveryId = ""
      providerRecoveryStatus = null
      speechActivityOpen = false
      recoveryAwaitingSpeech = false
      recoverySpeechCanStart = false
      recoveryNewInputSent = false
      setActiveToolCall(null)
      setPendingApproval(null)
      setApprovalResolution(null)
      resumeToken = ""
      resumeReady = false
      sessionEstablished = false
      reconnectAttempts = 0
      connectionLostAt = 0
      connectionGeneration += 1

      // Prime web audio keepalive early in the start gesture before async
      // setup awaits can consume user activation on mobile browsers.
      liveAudioSession.prime()

      await acquireWakeLock(generation)
      if (!isCurrentStart()) return

      // Start audio capture first to request mic permissions
      let captureMode: "client_vad" | "continuous"
      try {
        captureMode = await audio.startCapture({
          onAudioChunk: (base64) => {
            // One long stretch of speech starts only once. Open-mic capture
            // sends silence too, so sound alone is not a sign of anyone.
            if (isCurrentSession() && speechActivityOpen) quietCall.heard()
            if (
              isCurrentSession() &&
              !recoveryAwaitingSpeech &&
              providerRecoveryStatus === "input_required"
            )
              recoveryNewInputSent = true
            if (
              isCurrentSession() &&
              !recoveryAwaitingSpeech &&
              providerRecoveryStatus !== "reconnecting"
            )
              sendLiveMessage({ type: "audio", data: base64 })
          },
          onActivityStart: () => {
            if (!isCurrentSession()) return
            quietCall.heard()
            const wasOpen = speechActivityOpen
            speechActivityOpen = true
            let freshRecoveryId: string | undefined
            if (recoveryAwaitingSpeech) {
              if (
                providerRecoveryStatus === "reconnecting" ||
                !recoverySpeechCanStart ||
                wasOpen
              ) {
                recoverySpeechCanStart = false
                return
              }
              freshRecoveryId = providerRecoveryId
              recoveryAwaitingSpeech = false
              recoveryNewInputSent = true
            }
            if (!wasOpen) setCallControlNotice(false)
            sendLiveMessage({
              type: "activity_start",
              ...(freshRecoveryId ? { id: freshRecoveryId } : {}),
            })
          },
          onActivityEnd: () => {
            if (!isCurrentSession()) return
            quietCall.heard()
            speechActivityOpen = false
            if (recoveryAwaitingSpeech) {
              recoverySpeechCanStart = true
              return
            }
            if (providerRecoveryStatus !== "reconnecting")
              sendLiveMessage({ type: "activity_end" })
          },
        })
      } catch (error) {
        if (!isCurrentStart()) return
        const microphoneError = classifyMicrophoneError(error, {
          isNative: isNativePlatform(),
          isDesktop: isDesktopApp(),
          t,
        })
        const toastOptions = microphoneError.canOpenSettings
          ? {
              action: {
                label: t(msg("Open Settings")),
                onClick: () => {
                  void openNativeAppSettings()
                },
              },
              duration: 10_000,
            }
          : undefined
        toast.error(microphoneError.title, {
          description: microphoneError.message,
          ...toastOptions,
        })
        cleanupSession()
        return
      }

      if (!isCurrentStart()) return

      // Unlock playback AudioContext before the screen can turn off and start
      // the OS/browser background audio session (after mic permission is
      // granted so Android's microphone foreground service satisfies API 34+).
      audio.preparePlayback?.()
      void liveAudioSession.start(buildLiveAudioSessionState())

      // Build WebSocket URL with the call thread's session ID so the backend
      // persists the voice-session memory to the agent that was called.
      // Reconnects reuse currentConnection, so navigation never rebinds it.
      const wsBase = getAPIBaseURL().replace(/^http/, "ws")
      currentConnection = {
        wsBase,
        threadId: threadId ?? "main",
        captureMode,
        mode: nextMode,
      }
      await connectLiveModeWebSocket(false, token)
      if (!isCurrentStart()) return

      // Keep audio alive across screen-off / screen-on transitions and
      // re-acquire the screen wake lock when the page becomes visible again.
      document.addEventListener("visibilitychange", handleVisibilityChange)
      window.addEventListener("pageshow", handleLifecycleResume)
      window.addEventListener("focus", handleLifecycleResume)
      window.addEventListener("online", handleOnline)
      window.addEventListener("offline", handleOffline)
      installNativeAppStateListener(generation)
    } catch (err) {
      if (!isCurrentStart()) return
      console.error("[LiveMode] Startup failed", err)
      toast.error(
        nextMode === "meeting"
          ? t(msg("Failed to start meeting mode"))
          : t(msg("Failed to start live mode"))
      )
      cleanupSession()
    } finally {
      if (activeStartup === generation) activeStartup = null
      flush()
    }
  }

  async function startLiveMode(): Promise<void> {
    // Live is the in-app session everywhere, Ditto Desktop included. The
    // desktop's Computer Use Live is started from the account menu.
    flush()
    return startSession("live")
  }

  function startMeetingMode(): Promise<void> {
    flush()
    return startSession("meeting")
  }

  function stopLiveMode() {
    const endingThread = callThreadId()
    const endingSocket = ws
    const waitForServer =
      endingSocket != null && endingSocket.readyState === WebSocket.OPEN
    if (waitForServer) {
      endingSocket.send(JSON.stringify({ type: "stop_session" }))
    }
    track(mode() === "meeting" ? "Meeting Mode Ended" : "Live Mode Ended")
    cleanupSession({ preserveSocket: waitForServer })
    if (waitForServer) {
      // Let the previous call finish independently. Its acknowledgement must
      // never occupy the socket or run live handlers for a fresh call.
      ws = null
      endingSockets.set(
        endingSocket,
        setTimeout(
          () => closeEndingSocket(endingSocket),
          LIVE_MODE_STOP_ACK_TIMEOUT_MS
        )
      )
      endingSocket.onopen = null
      endingSocket.onerror = null
      endingSocket.onclose = () => closeEndingSocket(endingSocket)
      endingSocket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data as string) as { type?: unknown }
          if (message?.type !== "session_ended") return
          closeEndingSocket(endingSocket)
          invalidateConversationHistory(endingThread)
        } catch {
          // Only the final acknowledgement matters for this retired socket.
        }
      }
    }
  }

  function closeEndingSocket(socket: LiveSocket): void {
    const timer = endingSockets.get(socket)
    if (timer === undefined) return
    clearTimeout(timer)
    endingSockets.delete(socket)
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    if (
      socket.readyState === WebSocket.OPEN ||
      socket.readyState === WebSocket.CONNECTING
    )
      socket.close()
  }

  async function restartLiveMode(): Promise<void> {
    const currentMode = mode()
    // "Start new call" redials the same agent, even from another thread.
    const thread = callThreadId()
    const graph = callGraph()
    cleanupSession()
    flush()
    await startSession(
      currentMode,
      thread === undefined ? activeThreadId() : thread,
      graph ?? currentGraph()
    )
  }

  function handleOnline(): void {
    if (!isActive() || state() !== "reconnecting" || ws) return
    clearReconnectTimer()
    void connectLiveModeWebSocket(true)
  }

  function handleOffline(): void {
    if (!isActive() || state() === "resume_unavailable") return
    clearReconnectTimer()
    clearConnectionWatch()
    if (sessionEstablished) connectionLostAt ||= Date.now()
    resetInterruptedPlayback()
    setState("reconnecting")
    if (!ws) return
    const socket = ws
    ws = null
    socket.onopen = null
    socket.onmessage = null
    socket.onerror = null
    socket.onclose = null
    socket.close()
  }

  async function acquireWakeLock(generation: number): Promise<void> {
    if (!("wakeLock" in navigator) || wakeLock || wakeLockRequest) return
    const request = {}
    wakeLockRequest = request
    try {
      const lock = await navigator.wakeLock.request("screen")
      if (
        providerDisposed ||
        startupGeneration !== generation ||
        wakeLockRequest !== request ||
        !isActive() ||
        state() === "resume_unavailable"
      ) {
        await lock.release().catch(() => {})
        return
      }
      wakeLock = lock
      lock.addEventListener("release", () => {
        if (wakeLock === lock) wakeLock = null
      })
    } catch {
      // Wake lock not supported or denied — non-fatal.
    } finally {
      if (wakeLockRequest === request) wakeLockRequest = null
    }
  }

  function installNativeAppStateListener(generation: number): void {
    if (!isNativePlatform() || state() === "resume_unavailable") return
    removeNativeAppStateListener()
    void CapacitorApp.addListener(
      "appStateChange",
      ({ isActive: appActive }) => {
        if (
          providerDisposed ||
          startupGeneration !== generation ||
          !isActive() ||
          state() === "resume_unavailable"
        ) {
          return
        }
        liveAudioSession.ensureActive()
        void audio.ensureActive?.()
        if (appActive && state() === "reconnecting" && !ws) {
          clearReconnectTimer()
          void connectLiveModeWebSocket(true)
        }
      }
    )
      .then((handle) => {
        if (
          providerDisposed ||
          startupGeneration !== generation ||
          !isActive() ||
          state() === "resume_unavailable"
        ) {
          void handle.remove().catch(() => {})
          return
        }
        nativeAppStateListener = handle
      })
      .catch(() => {
        // Non-fatal if native App plugin is unavailable.
      })
  }

  function removeNativeAppStateListener(): void {
    const handle = nativeAppStateListener
    nativeAppStateListener = null
    if (handle) {
      void handle.remove().catch(() => {})
    }
  }

  function handleLifecycleResume(): void {
    if (!isActive() || state() === "resume_unavailable") return
    liveAudioSession.ensureActive()
    void audio.ensureActive?.()
  }

  async function handleVisibilityChange() {
    if (!isActive()) return
    if (state() !== "resume_unavailable") {
      // Run on both hidden (screen turned off) and visible (screen turned back
      // on) so any AudioContext or keepalive element the browser suspended on
      // lock is resumed immediately.
      liveAudioSession.ensureActive()
      void audio.ensureActive?.()
    }
    if (
      document.visibilityState === "visible" &&
      state() !== "resume_unavailable"
    ) {
      if (state() === "reconnecting" && !ws) {
        clearReconnectTimer()
        void connectLiveModeWebSocket(true)
      }
      await acquireWakeLock(startupGeneration)
    }
  }

  function clearSummarizing() {
    if (summaryPollTimer) {
      clearInterval(summaryPollTimer)
      summaryPollTimer = null
    }
    if (summaryPollTimeout) {
      clearTimeout(summaryPollTimeout)
      summaryPollTimeout = null
    }
    setIsSummarizing(false)
  }

  function startSummaryPolling() {
    clearSummarizing()
    setIsSummarizing(true)
    // Poll every 2.5s — invalidate cache so the query refetches. The thread
    // is captured now: cleanupSession clears callThreadId right after this.
    const pollThread = callThreadId()
    summaryPollTimer = setInterval(() => {
      invalidateConversationHistory(pollThread)
    }, 2500)
    // Auto-stop after 30s to avoid indefinite polling
    summaryPollTimeout = setTimeout(() => {
      clearSummarizing()
    }, 30_000)
  }

  function cleanupSession(
    options: { preserveSocket?: boolean; accountChanged?: boolean } = {}
  ) {
    stopDesktopExtension("Live session ended", true)
    quietCall.stop()
    clientActions.sessionEnded()
    startupGeneration += 1
    activeStartup = null
    wakeLockRequest = null
    const sessionDurationMs = sessionStartedAt
      ? Date.now() - sessionStartedAt
      : 0
    const shouldPollForSummary = shouldPollForLiveSessionSummary(
      transcripts(),
      mode() === "meeting"
        ? Math.max(sessionDurationMs, MIN_SUMMARIZABLE_LIVE_SESSION_MS)
        : sessionDurationMs
    )

    // Refresh chat feed so persisted realtime turns appear after the session
    // ends — covers ws close, error, balance-depleted, and manual stop paths.
    // The session_ended handler also calls this directly; invalidateQueries is
    // idempotent within React Query's bookkeeping so duplicate calls are safe.
    // After an account change there is no such chat to refresh.
    if (isActive() && !options.accountChanged) {
      invalidateConversationHistory()
      if (shouldPollForSummary) {
        startSummaryPolling()
      } else {
        clearSummarizing()
      }
    }
    resetSilenceTimer()
    resetToolResultGraceTimer()
    clearReconnectTimer()
    clearConnectionWatch()
    pendingClientMessages.length = 0
    camera.stopCamera()
    audio.stopCapture()
    if (recoveryAutoMuted && audio.isMuted()) audio.toggleMute()
    recoveryAutoMuted = false
    audio.flushPlayback()
    void liveAudioSession.stop()
    removeNativeAppStateListener()
    document.removeEventListener("visibilitychange", handleVisibilityChange)
    window.removeEventListener("pageshow", handleLifecycleResume)
    window.removeEventListener("focus", handleLifecycleResume)
    window.removeEventListener("online", handleOnline)
    window.removeEventListener("offline", handleOffline)

    // Release wake lock
    if (wakeLock) {
      wakeLock.release().catch(() => {})
      wakeLock = null
    }

    if (ws && !options.preserveSocket) {
      ws.onopen = null
      ws.onmessage = null
      ws.onerror = null
      ws.onclose = null
      // Say so, or the server holds the call open for a reconnect.
      const endForGood = JSON.stringify({ type: "stop_session" })
      if (options.accountChanged && ws.readyState === WebSocket.OPEN)
        ws.send(endForGood)
      if (options.accountChanged && ws.readyState === WebSocket.CONNECTING) {
        // This socket is taking the call up again. It can only be told once open.
        const socket = ws
        const timer = setTimeout(
          () => socket.close(),
          LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS
        )
        socket.onopen = () => {
          socket.send(endForGood)
          socket.close()
        }
        socket.onclose = () => clearTimeout(timer)
      } else if (
        ws.readyState === WebSocket.OPEN ||
        ws.readyState === WebSocket.CONNECTING
      ) {
        ws.close()
      }
      ws = null
    }
    callOwnerUid = ""

    setState("idle")
    setIsActive(false)
    setTranscriptMayBeIncomplete(false)
    setRecoveryNeedsInput(false)
    setRecoveryNeedsUnmute(false)
    setCallControlNotice(false)
    seenCallControlNotices.clear()
    providerRecoveryId = ""
    providerRecoveryStatus = null
    speechActivityOpen = false
    recoveryAwaitingSpeech = false
    recoverySpeechCanStart = false
    recoveryNewInputSent = false
    setActiveToolCall(null)
    setPendingApproval(null)
    setApprovalResolution(null)
    setCallContextSnapshot(null)
    shownApprovalCardCounts.clear()
    lastSentShownCardKey = ""
    shownCardSyncPending = false
    approvalReadBackBuffer = ""
    approvalReadBackReportedId = ""
    setDelegatedTasks([])
    delegatedTaskText.clear()
    warnedUnknownFrames.clear()
    dismissDelegatedTaskToasts()
    sessionStartedAt = 0
    currentConnection = undefined
    setCallThreadId(undefined)
    setCallGraph(undefined)
    setCallStartedAt(null)
    resumeToken = ""
    resumeReady = false
    sessionEstablished = false
    connectingGeneration = null
    connectionGeneration += 1
    reconnectAttempts = 0
    connectionLostAt = 0
  }

  function sendText(text: string) {
    quietCall.heard()
    if (text.trim() !== "") setCallControlNotice(false)
    if (providerRecoveryStatus === "reconnecting") {
      queuePendingLiveClientMessage(pendingClientMessages, {
        type: "text",
        text,
      })
      return
    }
    const sent = sendLiveMessage({ type: "text", text })
    if (
      sent &&
      providerRecoveryStatus === "input_required" &&
      text.trim() !== ""
    )
      recoveryNewInputSent = true
  }

  function cameraAvailable(): boolean {
    return (
      !isDesktopApp() &&
      isActive() &&
      mode() === "live" &&
      (state() === "listening" ||
        state() === "speaking" ||
        state() === "tool_calling") &&
      ws?.readyState === WebSocket.OPEN
    )
  }

  // Video is disposable realtime input. Never queue stale frames for reconnect,
  // and skip encoding/transmission while audio/data already fills the socket.
  function canSendCameraFrame(): boolean {
    return (
      cameraAvailable() &&
      callOwnerIsPresent() &&
      !!ws &&
      ws.bufferedAmount < 256 * 1024
    )
  }

  function sendImage(base64: string, mimeType: string): void {
    if (canSendCameraFrame())
      ws?.send(JSON.stringify({ type: "image", data: base64, mimeType }))
  }

  function reportCameraError(error: unknown): void {
    const cameraError =
      error instanceof CameraCaptureError
        ? error.info
        : classifyCameraError(error, { isNative: isNativePlatform() })
    const toastOptions = cameraError.canOpenSettings
      ? {
          action: {
            label: t(msg("Open Settings")),
            onClick: () => {
              void openNativeAppSettings()
            },
          },
          duration: 10_000,
        }
      : undefined
    toast.error(cameraError.title, {
      description: cameraError.message,
      ...toastOptions,
    })
  }

  async function toggleCamera(): Promise<void> {
    if (camera.cameraOn()) {
      camera.stopCamera()
      return
    }
    if (!cameraAvailable()) return
    try {
      await camera.startCamera({
        onFrame: sendImage,
        canSendFrame: canSendCameraFrame,
        onError: reportCameraError,
      })
    } catch (error) {
      reportCameraError(error)
    }
  }

  async function selectCamera(deviceId: string): Promise<void> {
    if (!cameraAvailable()) return
    try {
      await camera.selectCamera(deviceId)
    } catch (error) {
      reportCameraError(error)
    }
  }

  async function flipCamera(): Promise<void> {
    if (!cameraAvailable()) return
    try {
      await camera.flipCamera()
    } catch (error) {
      reportCameraError(error)
    }
  }

  // This provider outlives a sign-out. End the call, or a start that is still
  // asking for consent or the microphone, when its account leaves, and keep
  // nothing that was said. Keyed on the uid alone: a refreshed token, or adding
  // or removing some other saved account, must not hang up.
  createEffect(
    () => auth.user()?.uid ?? "",
    (uid, previous) => {
      if (!previous || uid === previous) return
      cleanupSession({ accountChanged: true })
      for (const socket of endingSockets.keys()) closeEndingSocket(socket)
      clearSummarizing()
      setTranscripts([])
      setMeetingSummary("")
    }
  )

  onCleanup(() => {
    providerDisposed = true
    cleanupSession()
    for (const socket of endingSockets.keys()) closeEndingSocket(socket)
    clearSummarizing()
  })

  function syncShownApprovalCards(force = false) {
    if (!isActive() || mode() !== "live") return
    const ids = Array.from(shownApprovalCardCounts.keys()).sort()
    const key = ids.join(",")
    if (!force && !shownCardSyncPending && key === lastSentShownCardKey) return
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "shown_approval_cards", cardIds: ids }))
      lastSentShownCardKey = key
      shownCardSyncPending = false
      return
    }
    shownCardSyncPending = true
  }

  function reportShownApprovalCard(cardId: string, shown: boolean) {
    const id = cardId.trim()
    if (!id) return
    const current = shownApprovalCardCounts.get(id) ?? 0
    if (shown) {
      shownApprovalCardCounts.set(id, current + 1)
    } else if (current <= 1) {
      shownApprovalCardCounts.delete(id)
    } else {
      shownApprovalCardCounts.set(id, current - 1)
    }
    syncShownApprovalCards(false)
  }

  function reportApprovalReadBack(
    cardId: string,
    action: string,
    target: string
  ) {
    const id = cardId.trim()
    if (!id || !isActive() || mode() !== "live") return
    sendLiveMessage({
      type: "approval_read_back",
      id,
      action,
      target,
    })
  }

  function refreshCallContext() {
    if (!isActive() || mode() !== "live") return
    sendLiveMessage({ type: "refresh_context" })
  }

  // Sends the user's tap on the approval card back to the backend, which
  // resolves the parked tool call. Replace the actionable card with an
  // in-flight indicator immediately; only the backend resolution can mark it
  // sent, so model-claimed success never drives the UI.
  function respondToApproval(approved: boolean) {
    const approval = pendingApproval()
    if (!approval || !callOwnerIsPresent()) return
    quietCall.heard()
    sendLiveMessage({
      type: "user_approval_response",
      id: approval.id,
      approved,
    })
    setPendingApproval(null)
    setApprovalResolution({
      ...approval,
      status: approved ? "sending" : "declining",
    })
    track("Live Mode User Approval", {
      action: approved ? "approve" : "decline",
    })
  }

  async function switchDesktopComputerMode(enabled: boolean): Promise<void> {
    if (
      providerDisposed ||
      !isActive() ||
      mode() !== "live" ||
      !currentConnection ||
      state() === "resume_unavailable"
    ) {
      return
    }
    // Reconnect with a fresh WS session (no resume_token) on the same
    // callThreadId/callGraph so Gemini adds or drops desktop tool declarations
    // while keeping the call timer, transcripts, audio, and floating Pixel.
    stopDesktopExtension(
      enabled ? "computer-upgrade" : "computer-disabled",
      !(enabled && voiceAccess)
    )
    clearReconnectTimer()
    clearConnectionWatch()
    resetInterruptedPlayback()
    connectionGeneration += 1
    connectingGeneration = null
    resumeToken = ""
    resumeReady = false
    sessionEstablished = false
    reconnectAttempts = 0
    connectionLostAt = 0
    if (ws) {
      const previous = ws
      ws = null
      previous.onopen = null
      previous.onmessage = null
      previous.onerror = null
      previous.onclose = null
      if (
        previous.readyState === WebSocket.OPEN ||
        previous.readyState === WebSocket.CONNECTING
      ) {
        try {
          previous.send(JSON.stringify({ type: "stop_session" }))
        } catch {
          // Socket may still be connecting; closing is sufficient.
        }
        previous.close()
      }
    }
    setState("reconnecting")
    if (!voiceAccess)
      toast.info(
        enabled
          ? t(msg("Computer Use enabled for this call"))
          : t(msg("Computer Use turned off — continuing voice call"))
      )
    await connectLiveModeWebSocket(false)
  }

  createEffect(
    () => ({
      active: isActive(),
      liveMode: mode() === "live",
      available: computerLiveAvailable(),
      enabled: desktopComputerEnabled(),
      connectionState: state(),
    }),
    ({ active, liveMode, available, enabled, connectionState }, prev) => {
      if (!active || !liveMode || !prev || !prev.active) return
      const want = available && (enabled || voiceAccess)
      const currentActive = untrack(desktopComputerActive)
      if (want === currentActive) return
      if (
        connectionState === "connecting" ||
        connectionState === "reconnecting" ||
        connectionState === "resume_unavailable"
      )
        return
      queueMicrotask(() => {
        void switchDesktopComputerMode(want)
      })
    }
  )

  async function toggleDesktopComputer(): Promise<void> {
    const bridge = computerLiveBridge()
    if (!bridge || !computerLiveAvailable()) return
    try {
      if (voiceAccess) return await switchDesktopComputerMode(false)
      cancelVoiceOffer()
      const result = desktopComputerEnabled()
        ? await bridge.revoke()
        : await bridge.openSetup()
      if (!result.ok) {
        toast.error(t(msg("Couldn't update Computer Use. Try again.")))
      }
    } catch {
      toast.error(t(msg("Couldn't update Computer Use. Try again.")))
    }
  }

  const value: LiveModeContextValue = {
    isActive,
    mode,
    state,
    transcripts,
    meetingSummary,
    transcriptMayBeIncomplete,
    recoveryNeedsInput,
    recoveryNeedsUnmute,
    callControlNotice,
    activeToolCall,
    pendingApproval,
    approvalResolution,
    delegatedTasks,
    callContextSnapshot,
    refreshCallContext,
    reportShownApprovalCard,
    reportApprovalReadBack,
    respondToApproval,
    amplitude: audio.amplitude,
    speechAmplitude: audio.playbackAmplitude,
    isSummarizing,
    clearSummarizing,
    startLiveMode,
    startMeetingMode,
    restartLiveMode,
    stopLiveMode,
    sendText,
    isMuted: audio.isMuted,
    toggleMute: handleToggleMute,
    cameraOn: camera.cameraOn,
    cameraBusy: camera.cameraBusy,
    cameraAvailable,
    cameras: camera.cameras,
    selectedCameraId: camera.selectedCameraId,
    selectCamera,
    flipCamera,
    toggleCamera,
    getVideoElement: camera.getVideoElement,
    callThreadId,
    callGraph,
    callStartedAt,
    actionCaption,
    setActionCaption,
    desktopAvailable: computerLiveAvailable,
    desktopComputerEnabled: () =>
      desktopComputerEnabled() || desktopComputerActive(),
    desktopComputerActive,
    desktopActing,
    toggleDesktopComputer,
  }

  return <LiveModeContext value={value}>{props.children}</LiveModeContext>
}
