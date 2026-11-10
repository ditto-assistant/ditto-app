/**
 * Simulator-only helpers to inspect `.messages-scroll-view` from DevTools or
 * automated browser runs. No impact outside VITE_SIMULATOR builds.
 *
 * Foundation B: the scroller is column-reverse, so the native scrollTop is
 * 0 at the latest message and negative above it. These helpers keep their
 * historical top-origin contract (`scrollTop` 0 = oldest loaded row) so
 * harness math still reads the same way; `nativeScrollTop` is the raw value.
 */

import {
  captureChatScrollPosition,
  readChatScroll,
} from "@/lib/chat/scrollController"

const SCROLL_VIEW = ".messages-scroll-view"

export type DittoChatScrollReading =
  | {
      /** Distance from the oldest loaded row (historical top-origin value). */
      scrollTop: number
      /** Raw column-reverse scrollTop: 0 at the latest message, negative above. */
      nativeScrollTop: number
      clientHeight: number
      scrollHeight: number
      maxScroll: number
      distanceFromBottom: number
      fractionFromTop: number
      wasAtBottom: boolean
      wasAtTop: boolean
      anchor?: {
        messageId: string
        offsetTop: number
      }
      visibleMessageIds: string[]
      visibleNodeSerials: Array<{
        messageId: string
        nodeSerial: number
      }>
    }
  | { error: "no_scroll_view" }

export interface DittoChatScrollResetProbe {
  before: DittoChatScrollReading
  immediate: DittoChatScrollReading
  after: DittoChatScrollReading
}

declare global {
  interface Window {
    /** Current scroll metrics for the chat feed, or an error if the scroll view is not in the DOM. */
    __dittoReadChatScroll?: () => DittoChatScrollReading
    /** Sets `.messages-scroll-view.scrollTop` directly and returns the new metrics. */
    __dittoSetChatScrollTop?: (scrollTop: number) => DittoChatScrollReading
    /** Sets chat scroll position by max-scroll fraction, clamped to [0, 1]. */
    __dittoSetChatScrollFraction?: (
      fractionFromTop: number
    ) => DittoChatScrollReading
    /**
     * Simulates the ghost reset class: force scrollTop to 0 without user input,
     * dispatch a scroll event, then wait for the guard to restore the anchor.
     */
    __dittoSimulateChatScrollReset?: () => Promise<DittoChatScrollResetProbe>
    /**
     * Simulates browser/OS restoration bugs where a background tab comes back
     * with scrollTop reset but no scroll event was delivered while hidden.
     */
    __dittoSilentlyResetChatScroll?: () => DittoChatScrollReading
    /**
     * Logs scroll metrics to the console every `intervalMs`. Returns a stop function.
     * @example const stop = __dittoSampleScroll?.(200); …; stop?.()
     */
    __dittoSampleScroll?: (intervalMs?: number) => () => void
  }
}

export function installSimulatorScrollProbe(): void {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return

  const getScrollView = () =>
    document.querySelector(SCROLL_VIEW) as HTMLElement | null
  const nodeSerials = new WeakMap<HTMLElement, number>()
  let nextNodeSerial = 1

  const nodeSerial = (el: HTMLElement) => {
    const existing = nodeSerials.get(el)
    if (existing !== undefined) return existing
    const serial = nextNodeSerial++
    nodeSerials.set(el, serial)
    return serial
  }

  const visibleRows = (el: HTMLElement) => {
    const containerRect = el.getBoundingClientRect()
    return Array.from(
      el.querySelectorAll<HTMLElement>(".message-pair[data-message-id]")
    ).filter((row) => {
      const rect = row.getBoundingClientRect()
      return rect.bottom > containerRect.top && rect.top < containerRect.bottom
    })
  }

  window.__dittoReadChatScroll = (): DittoChatScrollReading => {
    const el = getScrollView()
    if (!el) return { error: "no_scroll_view" }
    const metrics = readChatScroll(el)
    const position = captureChatScrollPosition(el)
    const fromTop = metrics.fromOldest

    return {
      scrollTop: fromTop,
      nativeScrollTop: metrics.scrollTop,
      clientHeight: metrics.clientHeight,
      scrollHeight: metrics.scrollHeight,
      maxScroll: metrics.maxScroll,
      distanceFromBottom: metrics.fromLatest,
      fractionFromTop: metrics.maxScroll > 0 ? fromTop / metrics.maxScroll : 0,
      wasAtBottom: metrics.atLatest,
      wasAtTop: metrics.maxScroll > 0 && fromTop <= 2,
      // The anchor row's TOP edge below the viewport top, as before the
      // column-reverse feed: a row that grows while its top moves must not
      // read as still.
      anchor: position.anchor
        ? (() => {
            const { messageId, fromBottom } = position.anchor!
            const row = el.querySelector<HTMLElement>(
              `[data-message-id="${CSS.escape(messageId)}"]`
            )
            return {
              messageId,
              offsetTop: row
                ? row.getBoundingClientRect().top -
                  el.getBoundingClientRect().top
                : el.clientHeight - fromBottom,
            }
          })()
        : undefined,
      visibleMessageIds: visibleRows(el)
        .map((row) => row.dataset.messageId)
        .filter((id): id is string => !!id),
      visibleNodeSerials: visibleRows(el)
        .map((row) => {
          const messageId = row.dataset.messageId
          return messageId
            ? {
                messageId,
                nodeSerial: nodeSerial(row),
              }
            : null
        })
        .filter(
          (
            entry
          ): entry is {
            messageId: string
            nodeSerial: number
          } => !!entry
        ),
    }
  }

  window.__dittoSetChatScrollTop = (scrollTop) => {
    const el = getScrollView()
    if (!el) return { error: "no_scroll_view" }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    const fromTop = Math.min(Math.max(scrollTop, 0), maxScroll)
    // Top-origin input → column-reverse native value (<= 0).
    el.scrollTop = fromTop - maxScroll
    el.dispatchEvent(
      new CustomEvent("ditto:simulated-user-scroll", { bubbles: true })
    )
    el.dispatchEvent(new Event("scroll", { bubbles: true }))
    return window.__dittoReadChatScroll?.() ?? { error: "no_scroll_view" }
  }

  window.__dittoSetChatScrollFraction = (fractionFromTop) => {
    const el = getScrollView()
    if (!el) return { error: "no_scroll_view" }
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight)
    const clampedFraction = Math.min(Math.max(fractionFromTop, 0), 1)
    return (
      window.__dittoSetChatScrollTop?.(maxScroll * clampedFraction) ?? {
        error: "no_scroll_view",
      }
    )
  }

  window.__dittoSimulateChatScrollReset = async () => {
    const el = getScrollView()
    const before = window.__dittoReadChatScroll?.() ?? {
      error: "no_scroll_view" as const,
    }
    if (!el) {
      const missing = { error: "no_scroll_view" as const }
      return { before, immediate: missing, after: missing }
    }

    el.scrollTop = 0
    el.dispatchEvent(new Event("scroll", { bubbles: true }))
    const immediate = window.__dittoReadChatScroll?.() ?? {
      error: "no_scroll_view" as const,
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    )
    const after = window.__dittoReadChatScroll?.() ?? {
      error: "no_scroll_view" as const,
    }
    return { before, immediate, after }
  }

  window.__dittoSilentlyResetChatScroll = () => {
    const el = getScrollView()
    if (!el) return { error: "no_scroll_view" as const }
    el.scrollTop = 0
    return (
      window.__dittoReadChatScroll?.() ?? {
        error: "no_scroll_view" as const,
      }
    )
  }

  window.__dittoSampleScroll = (intervalMs = 250) => {
    const id = window.setInterval(() => {
      const r = window.__dittoReadChatScroll?.()
      console.log("[ditto-sim scroll]", r)
    }, intervalMs)
    return () => window.clearInterval(id)
  }
}
