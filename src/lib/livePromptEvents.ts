import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"

/**
 * Live Mode asks the chat composer to send a message on the user's behalf.
 *
 * When the user tells Live Mode "ask the research agent to …", the message has
 * to land in that agent's feed as the user's own message, through the same
 * submit path as typing it: auth, consent, graph targeting, queueing,
 * optimistic rows and streaming. Transport mirrors genUIEvents and
 * errorFeedback: a window event the mounted composer claims, submitting the
 * text while setting aside and restoring whatever the person had typed.
 */

const LIVE_PROMPT_EVENT = "ditto:live-prompt"

export type LivePromptRequest = {
  text: string
  /** The thread the message must land in; omit for the open draft target. */
  threadId?: string
  /**
   * Who asked. "voice" (the default) is Live Mode, labelled "Voice Agent
   * message" in the feed. "suggestion" is a reply the person tapped (Home's
   * suggested replies, DITTO-3082): their own message, so it carries no label.
   * "launcher" was typed in the desktop launcher bar, so it carries none
   * either.
   */
  source?: "voice" | "suggestion" | "launcher"
  /** Files to send with it, in place of any in the composer. */
  attachments?: File[]
}

/** What the composer gets alongside a request. */
export interface LivePromptControl {
  /** Aborts if Live Mode gave up first; check it before taking the message. */
  signal: AbortSignal
  /** Call the moment the message is handed to the submit path. */
  accept: () => void
}

type Detail = LivePromptRequest & {
  handled: boolean
  complete: (receipt: ComposeSubmitReceipt) => void
  control: LivePromptControl
}

/**
 * How long a composer that claimed a request may take to answer. Above the
 * 75s reply cap, because the legacy send path only resolves its receipt once
 * the whole reply has streamed; below the server's 90s prompt timeout.
 */
export const LIVE_PROMPT_CLAIM_TIMEOUT_MS = 80_000

export function requestLivePrompt(
  request: LivePromptRequest,
  options: {
    /** Aborts when Live Mode ends; withdraws a message not yet taken. */
    signal?: AbortSignal
    /** A taken prompt can no longer safely be offered for automatic retry. */
    onTaken?: () => void
    claimTimeoutMs?: number
  } = {}
): Promise<ComposeSubmitReceipt> {
  const { signal, claimTimeoutMs = LIVE_PROMPT_CLAIM_TIMEOUT_MS } = options
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let accepted = false
    const cancel = new AbortController()
    const settle = (receipt: ComposeSubmitReceipt) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onSessionEnd)
      resolve(receipt)
    }
    // A composer may hold a claimed request in its queue for a while. If Live
    // Mode ends first, withdraw it so the abandoned message is never sent; once
    // taken it is already on its way and the composer's receipt still counts.
    const onSessionEnd = () => {
      if (accepted) return
      cancel.abort()
      settle({ status: "cancelled", reason: "Live Mode ended." })
    }
    if (signal?.aborted) {
      resolve({ status: "cancelled", reason: "Live Mode ended." })
      return
    }
    const detail: Detail = {
      ...request,
      handled: false,
      complete: settle,
      control: {
        signal: cancel.signal,
        accept: () => {
          if (accepted) return
          accepted = true
          options.onTaken?.()
        },
      },
    }
    window.dispatchEvent(new CustomEvent<Detail>(LIVE_PROMPT_EVENT, { detail }))
    if (!detail.handled) {
      resolve({ status: "unavailable", reason: "The composer is not ready." })
      return
    }
    signal?.addEventListener("abort", onSessionEnd, { once: true })
    // A claimed request must still end, but "not sent" and "sent, still
    // finishing" are different answers: reporting a sent message as failed
    // invites a duplicate resend. A message never taken is withdrawn, so the
    // composer cannot send it after this has said it failed.
    timer = setTimeout(() => {
      if (accepted) {
        settle({
          status: "started",
          reason: "Sent; the composer has not finished confirming it.",
        })
        return
      }
      cancel.abort()
      settle({
        status: "failed",
        reason: "The composer did not take the message in time.",
      })
    }, claimTimeoutMs)
  })
}

export const COMPOSER_READY_TIMEOUT_MS = 3000
export const COMPOSER_RETRY_MS = 120

/**
 * Send once a composer is mounted to take the request: it remounts with the
 * surface it belongs to, so right after a navigation there may be none for a
 * moment. Stops as soon as `signal` aborts (Live Mode ended), so an abandoned
 * spoken message is never submitted by a composer that mounts afterwards.
 */
export async function submitWhenComposerReady(
  request: LivePromptRequest,
  options: {
    signal?: AbortSignal
    timeoutMs?: number
    retryMs?: number
  } = {}
): Promise<ComposeSubmitReceipt> {
  const cancelled: ComposeSubmitReceipt = {
    status: "cancelled",
    reason: "Live Mode ended.",
  }
  const deadline = Date.now() + (options.timeoutMs ?? COMPOSER_READY_TIMEOUT_MS)
  for (;;) {
    if (options.signal?.aborted) return cancelled
    const receipt = await requestLivePrompt(request, {
      signal: options.signal,
    })
    if (receipt.status !== "unavailable" || Date.now() >= deadline)
      return receipt
    const resumed = await new Promise<boolean>((resolve) => {
      const onAbort = () => {
        clearTimeout(timer)
        resolve(false)
      }
      const timer = setTimeout(() => {
        options.signal?.removeEventListener("abort", onAbort)
        resolve(true)
      }, options.retryMs ?? COMPOSER_RETRY_MS)
      options.signal?.addEventListener("abort", onAbort, { once: true })
    })
    if (!resumed) return cancelled
  }
}

/** Registered by the chat composer. Returns an unsubscribe function. */
export function onLivePromptRequest(
  handler: (
    request: LivePromptRequest,
    control: LivePromptControl
  ) => Promise<ComposeSubmitReceipt>
): () => void {
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<Detail>).detail
    if (!detail || detail.handled) return
    detail.handled = true
    void Promise.resolve()
      .then(() => handler(detail, detail.control))
      .then(detail.complete)
      .catch(() => {
        detail.complete({ status: "failed", reason: "Could not reach Ditto." })
      })
  }
  window.addEventListener(LIVE_PROMPT_EVENT, listener)
  return () => window.removeEventListener(LIVE_PROMPT_EVENT, listener)
}
