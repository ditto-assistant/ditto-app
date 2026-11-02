// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import {
  captureChatScrollState,
  DEFAULT_CHAT_SCROLL_SELECTOR,
  getChatStreamReaderSnapshot,
  restoreChatScrollState,
} from "@/lib/chat-scroll"
import {
  captureMessageHeightFreezes,
  finalizeMessageHeightFreezes,
} from "@/lib/message-height-preservation"

let transitionTimeoutId: ReturnType<typeof setTimeout> | null = null

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses relative position (scroll ratio) preservation to handle content reflow
 * when width changes cause text to wrap differently.
 *
 * For normal column flow (oldest at top, newest at bottom):
 * - scrollTop = 0 means at the top (oldest messages)
 * - scrollTop = scrollHeight - clientHeight means at the bottom (newest messages)
 *
 * Capture runs after **two** nested requestAnimationFrames so layout from a
 * just-sent message / streaming token has settled. One frame proved brittle
 * when the sidebar trigger fires mid-stream — width reflow plus token paint
 * often land on consecutive frames before scroll metrics stabilize. Reading too
 * early can see scrollTop=0 vs a large scrollHeight, yielding ratio=0 and a
 * jump to the oldest messages.
 *
 * @param action - The synchronous action that causes the layout change
 * @param scrollSelector - CSS selector for the scroll container (default: ".messages-scroll-view")
 */
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = DEFAULT_CHAT_SCROLL_SELECTOR
): void {
  // Clear any pending transition timeout
  if (transitionTimeoutId !== null) {
    clearTransitionTimeout()
  }

  const runWithSnapshot = (
    snapshot: ReturnType<typeof captureChatScrollState>
  ) => {
    captureMessageHeightFreezes(scrollSelector)

    action()

    // Restore scroll position after layout settles
    // Triple RAF ensures the browser has painted the new layout and transitions have started
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!snapshot) {
            transitionTimeoutId = setTimeout(() => {
              transitionTimeoutId = null
            }, 100)
            return
          }

          restoreChatScrollState(snapshot, {
            selector: scrollSelector,
            mode: "ratio",
          })

          finalizeMessageHeightFreezes(scrollSelector)

          // Clear timeout reference after restoration
          transitionTimeoutId = setTimeout(() => {
            transitionTimeoutId = null
          }, 100)
        })
      })
    })
  }

  const streamSnapshot =
    scrollSelector === DEFAULT_CHAT_SCROLL_SELECTOR
      ? getChatStreamReaderSnapshot()
      : null
  if (streamSnapshot) {
    runWithSnapshot(streamSnapshot)
    return
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      // If we could not read the scroll container before the layout action,
      // skip programmatic restore and let the browser keep whatever position
      // it had after reflow.
      runWithSnapshot(captureChatScrollState(scrollSelector))
    })
  })
}

function clearTransitionTimeout() {
  if (transitionTimeoutId !== null) {
    clearTimeout(transitionTimeoutId)
    transitionTimeoutId = null
  }
}

const activeSyncPreservations = new WeakMap<HTMLElement, () => void>()

/**
 * Capture before a width-changing mutation and hold the visible message at its
 * original viewport offset while wrapping settles. Native scroll anchoring can
 * choose a descendant within that row and drift even when scrollTop never resets.
 * User scroll intent always releases the temporary layout guard.
 */
export function withScrollPreservationSync(
  action: () => void,
  options: {
    scrollSelector?: string
    durationMs?: number
  } = {}
): void {
  const scrollSelector = options.scrollSelector ?? DEFAULT_CHAT_SCROLL_SELECTOR
  const durationMs = options.durationMs ?? 400

  const container = document.querySelector(scrollSelector) as HTMLElement | null
  if (!container) {
    action()
    return
  }

  activeSyncPreservations.get(container)?.()
  const snapshot = captureChatScrollState(container)
  const savedScrollTop = container.scrollTop
  const wasAtBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 40

  action()

  const start = performance.now()
  let rafId = 0
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  const cleanup = () => {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(rafId)
    clearTimeout(timeoutId)
    container.removeEventListener("wheel", cleanup)
    container.removeEventListener("touchstart", cleanup)
    container.removeEventListener("pointerdown", cleanup)
    document.removeEventListener("keydown", onKeyDown)
    document.removeEventListener("ditto:resume-follow", cleanup)
    if (activeSyncPreservations.get(container) === cleanup) {
      activeSyncPreservations.delete(container)
    }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    // Tab can scroll to reveal the newly focused control, even when it starts
    // in the composer. Never restore over the browser's focus navigation.
    if (event.key === "Tab") {
      cleanup()
      return
    }
    const target = event.target as HTMLElement | null
    if (
      target?.isContentEditable ||
      target?.tagName === "INPUT" ||
      target?.tagName === "TEXTAREA"
    )
      return
    if (
      [
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        " ",
      ].includes(event.key)
    )
      cleanup()
  }

  const guard = () => {
    if (stopped) return
    if (!container.isConnected) {
      cleanup()
      return
    }
    if (wasAtBottom) {
      container.scrollTop = container.scrollHeight - container.clientHeight
    } else if (snapshot?.anchor) {
      if (
        !restoreChatScrollState(snapshot, {
          container,
          mode: "anchor-only",
        })
      ) {
        // Navigation removed the captured row. Do not move the next chat.
        cleanup()
        return
      }
    } else if (container.scrollTop < 2 && savedScrollTop > 2) {
      container.scrollTop = savedScrollTop
    }

    if (performance.now() - start < durationMs) {
      rafId = requestAnimationFrame(guard)
    } else {
      cleanup()
    }
  }

  activeSyncPreservations.set(container, cleanup)
  container.addEventListener("wheel", cleanup, { passive: true })
  container.addEventListener("touchstart", cleanup, { passive: true })
  container.addEventListener("pointerdown", cleanup, { passive: true })
  document.addEventListener("keydown", onKeyDown)
  document.addEventListener("ditto:resume-follow", cleanup)
  rafId = requestAnimationFrame(guard)
  timeoutId = setTimeout(cleanup, durationMs + 50)
}
