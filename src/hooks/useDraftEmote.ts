import {
  type Accessor,
  createEffect,
  createSignal,
  onCleanup,
  onSettled,
} from "solid-js"
import type { ChatSocketClient, ChatSocketStatus } from "@/api/chatSocket"
import { classifyAgentDraftEmote } from "@/api/userDrafts"
import {
  applyChatEmoteEvent,
  beginDraftEmoteRequest,
  hasDraftEmoteApplied,
  invalidateDraftEmote,
} from "@/lib/chatEmote"
import { getErrorStatus } from "@/types/errors"

/**
 * Trailing debounce for draft emotion decisions — deliberately much slower
 * than the 300ms composer draft persistence debounce so we keep Jev decision
 * costs low while still reacting promptly as the user pauses between thoughts.
 */
export const DRAFT_EMOTE_DEBOUNCE_MS = 1200

/**
 * Maximum wait during continuous typing before classifying newly typed text,
 * so Pixel's expression updates even as the user types a longer message.
 */
export const DRAFT_EMOTE_MAX_WAIT_MS = 3500

/** Minimum trimmed character count before calling the decision model. */
export const DRAFT_EMOTE_MIN_CHARS = 8

/**
 * Minimum character delta required for the continuous-typing `maxWait` fire
 * (small edits still classify on the trailing debounce once the user pauses).
 */
export const DRAFT_EMOTE_CONTINUOUS_MIN_DELTA = 12

export interface UseDraftEmoteOptions {
  userId: Accessor<string | undefined>
  graphId: Accessor<string | undefined>
  sessionId: Accessor<string>
  /**
   * Agent ID for the REST fallback route (`/api/v5/agents/{agentId}/draft/emote`).
   * Differs from `sessionId` when composing a pending new agent thread before a
   * thread ID exists. Defaults to `sessionId`.
   */
  agentId?: Accessor<string>
  text: Accessor<string>
  enabled: Accessor<boolean>
  isStreaming: Accessor<boolean>
  composing?: Accessor<boolean>
  socketClient: Accessor<ChatSocketClient | null>
  socketStatus: Accessor<ChatSocketStatus>
  socketSupportsDraftEmote: Accessor<boolean>
  classifyREST?: typeof classifyAgentDraftEmote
  debounceMs?: number
  maxWaitMs?: number
}

/**
 * Drives realtime Pixel expressions while the user types in the chat composer.
 *
 * Uses a slower debounce (1200ms) + bounded continuous-typing cadence (3500ms)
 * than draft saving (300ms). Prefers the already-open agent-chat WebSocket
 * (`draft.emote` → private `chat.emote`) and falls back to the REST endpoint
 * (`POST /api/v5/agents/{id}/draft/emote`) only when the socket is not open.
 */
export function useDraftEmote(options: UseDraftEmoteOptions): void {
  const classifyREST = options.classifyREST ?? classifyAgentDraftEmote
  const debounceMs = options.debounceMs ?? DRAFT_EMOTE_DEBOUNCE_MS
  const maxWaitMs = options.maxWaitMs ?? DRAFT_EMOTE_MAX_WAIT_MS

  const [visible, setVisible] = createSignal(
    typeof document === "undefined" || document.visibilityState !== "hidden"
  )

  onSettled(() => {
    if (typeof document === "undefined") return
    const onVisibility = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", onVisibility)
    return () => document.removeEventListener("visibilitychange", onVisibility)
  })

  let trailingTimer: ReturnType<typeof setTimeout> | undefined
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined
  let activeController: AbortController | undefined
  let lastClassifiedText = ""
  let restRetryAttemptedForText = ""
  let latestText = ""
  let prevScope: {
    graphId: string
    sessionId: string
    agentId: string
  } | null = null
  let prevSocketStatus: ChatSocketStatus | null = null
  let pendingWS: {
    graphId: string
    sessionId: string
    draftSeq: number
    text: string
  } | null = null
  let restEndpointUnsupported = false
  let disposed = false

  const clearTimers = () => {
    if (trailingTimer !== undefined) {
      clearTimeout(trailingTimer)
      trailingTimer = undefined
    }
    if (maxWaitTimer !== undefined) {
      clearTimeout(maxWaitTimer)
      maxWaitTimer = undefined
    }
  }

  const abortInFlight = () => {
    activeController?.abort()
    activeController = undefined
  }

  const dispatch = (
    userId: string,
    graphId: string,
    sessionId: string,
    agentId: string,
    trimmed: string,
    client: ChatSocketClient | null,
    status: ChatSocketStatus,
    supportsWS: boolean
  ) => {
    clearTimers()
    if (disposed || trimmed.length < DRAFT_EMOTE_MIN_CHARS) return
    if (trimmed === lastClassifiedText) return

    const draftSeq = beginDraftEmoteRequest(graphId, sessionId)

    // Primary path: open agent-chat WebSocket when the server advertises support.
    if (status === "open") {
      if (!supportsWS) {
        // Socket is open so negotiated capabilities are authoritative: an older
        // backend without `draft_emote_v1` will not have the REST route either.
        lastClassifiedText = trimmed
        pendingWS = null
        return
      }
      if (
        client?.sendDraftEmote?.({
          graphID: graphId,
          threadID: sessionId,
          content: trimmed,
          draftSeq,
        })
      ) {
        lastClassifiedText = trimmed
        pendingWS = { graphId, sessionId, draftSeq, text: trimmed }
        return
      }
      // Socket transitioned out of sendable state before status updated; fall
      // through to the REST fallback so the draft is not dropped while status
      // remains "open".
    }

    // Fallback path: socket is connecting/degraded/closed (or send rejected) -> REST endpoint.
    if (restEndpointUnsupported) return
    lastClassifiedText = trimmed
    pendingWS = null
    abortInFlight()
    const controller = new AbortController()
    activeController = controller
    const handleRestFailure = (statusCode?: number) => {
      if (lastClassifiedText === trimmed) lastClassifiedText = ""
      if (
        disposed ||
        restEndpointUnsupported ||
        (statusCode !== undefined &&
          statusCode >= 400 &&
          statusCode < 500 &&
          statusCode !== 408 &&
          statusCode !== 425) ||
        trimmed !== latestText ||
        restRetryAttemptedForText === trimmed ||
        trailingTimer !== undefined
      ) {
        return
      }
      restRetryAttemptedForText = trimmed
      trailingTimer = setTimeout(() => {
        trailingTimer = undefined
        if (
          disposed ||
          !options.enabled() ||
          options.isStreaming() ||
          !visible() ||
          (options.composing?.() ?? false) ||
          latestText !== trimmed
        ) {
          return
        }
        const currentUserId = options.userId()
        const currentGraphId = options.graphId()
        if (!currentUserId || currentGraphId === undefined) return
        const currentSessionId = options.sessionId()
        dispatch(
          currentUserId,
          currentGraphId,
          currentSessionId,
          options.agentId?.() ?? currentSessionId,
          latestText,
          options.socketClient(),
          options.socketStatus(),
          options.socketSupportsDraftEmote()
        )
      }, maxWaitMs)
    }

    void classifyREST(agentId, trimmed, userId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || disposed) return
        if (result.err) {
          const code = getErrorStatus(result.err)
          if (code === 404 || code === 405) {
            restEndpointUnsupported = true
          }
          handleRestFailure(code)
          return
        }
        if (!result.ok?.decided || !result.ok.mood) return
        if (trimmed !== latestText) return
        applyChatEmoteEvent(
          sessionId,
          graphId,
          {
            mood: result.ok.mood,
            phase: result.ok.phase || "draft",
            motion: result.ok.motion,
            confidence: result.ok.confidence,
          },
          { draftSeq }
        )
      })
      .catch(() => {
        if (controller.signal.aborted || disposed) return
        handleRestFailure()
        // Best-effort interactive polish; never disrupt typing.
      })
  }

  onCleanup(() => {
    disposed = true
    clearTimers()
    abortInFlight()
    pendingWS = null
    if (prevScope) {
      invalidateDraftEmote(prevScope.graphId, prevScope.sessionId)
      prevScope = null
    }
  })

  createEffect(
    () => ({
      userId: options.userId(),
      graphId: options.graphId(),
      sessionId: options.sessionId(),
      agentId: options.agentId?.() ?? options.sessionId(),
      text: options.text(),
      enabled: options.enabled(),
      isStreaming: options.isStreaming(),
      composing: options.composing?.() ?? false,
      isVisible: visible(),
      socketClient: options.socketClient(),
      socketStatus: options.socketStatus(),
      socketSupportsDraftEmote: options.socketSupportsDraftEmote(),
    }),
    ({
      userId,
      graphId,
      sessionId,
      agentId,
      text,
      enabled,
      isStreaming,
      composing,
      isVisible,
      socketStatus,
    }) => {
      const wasOpen = prevSocketStatus === "open"
      prevSocketStatus = socketStatus

      const scopeChanged =
        prevScope !== null &&
        (prevScope.graphId !== (graphId ?? "") ||
          prevScope.sessionId !== sessionId ||
          prevScope.agentId !== agentId)

      if (scopeChanged && prevScope) {
        clearTimers()
        abortInFlight()
        invalidateDraftEmote(prevScope.graphId, prevScope.sessionId)
        lastClassifiedText = ""
        restRetryAttemptedForText = ""
        restEndpointUnsupported = false
        pendingWS = null
      }

      if (graphId !== undefined) {
        prevScope = { graphId, sessionId, agentId }
      } else {
        prevScope = null
      }

      // If the WebSocket dropped before answering an in-flight draft frame,
      // clear its dedupe marker so the unchanged draft retries on fallback or
      // reconnect instead of silently losing its expression.
      if (wasOpen && socketStatus !== "open" && pendingWS !== null) {
        if (
          !hasDraftEmoteApplied(
            pendingWS.graphId,
            pendingWS.sessionId,
            pendingWS.draftSeq
          ) &&
          lastClassifiedText === pendingWS.text
        ) {
          lastClassifiedText = ""
        }
        pendingWS = null
      }

      const trimmed = text.trim()
      if (trimmed !== latestText) {
        restRetryAttemptedForText = ""
      }
      latestText = trimmed

      if (!enabled || !userId || graphId === undefined || isStreaming) {
        clearTimers()
        abortInFlight()
        pendingWS = null
        if (graphId !== undefined) {
          invalidateDraftEmote(graphId, sessionId)
        }
        lastClassifiedText = ""
        return
      }

      if (!isVisible || composing) {
        clearTimers()
        return
      }

      if (trimmed.length < DRAFT_EMOTE_MIN_CHARS) {
        clearTimers()
        abortInFlight()
        invalidateDraftEmote(graphId, sessionId)
        lastClassifiedText = ""
        pendingWS = null
        return
      }

      if (trimmed === lastClassifiedText) {
        clearTimers()
        return
      }

      // Reset the trailing pause timer on every meaningful edit.
      if (trailingTimer !== undefined) {
        clearTimeout(trailingTimer)
      }
      trailingTimer = setTimeout(() => {
        trailingTimer = undefined
        dispatch(
          userId,
          graphId,
          sessionId,
          options.agentId?.() ?? agentId,
          latestText,
          options.socketClient(),
          options.socketStatus(),
          options.socketSupportsDraftEmote()
        )
      }, debounceMs)

      // Bounded max-wait timer: while continuously typing, classify once per
      // window when enough new characters have accumulated.
      if (maxWaitTimer === undefined && maxWaitMs > debounceMs) {
        maxWaitTimer = setTimeout(() => {
          maxWaitTimer = undefined
          const delta = Math.abs(latestText.length - lastClassifiedText.length)
          if (
            lastClassifiedText === "" ||
            delta >= DRAFT_EMOTE_CONTINUOUS_MIN_DELTA
          ) {
            dispatch(
              userId,
              graphId,
              sessionId,
              options.agentId?.() ?? agentId,
              latestText,
              options.socketClient(),
              options.socketStatus(),
              options.socketSupportsDraftEmote()
            )
          }
        }, maxWaitMs)
      }
    }
  )
}
