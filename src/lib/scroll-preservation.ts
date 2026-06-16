// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import {
  captureChatScrollState,
  DEFAULT_CHAT_SCROLL_SELECTOR,
  getChatStreamReaderSnapshot,
  restoreChatScrollState,
  shouldPreserveChatScroll,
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

/**
 * Like withScrollPreservation but captures the snapshot synchronously (before
 * the action fires) and continuously guards the scroll position on every frame
 * until the CSS transition settles. This prevents the chat from jumping to
 * top during the 300ms sidebar width transition.
 *
 * Uses a simple scrollTop guard instead of ratio-based restore — ratio mode
 * can set scrollTop to 0 when scrollHeight fluctuates during reflow.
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

  // Capture raw scrollTop before anything changes — this is the simplest
  // reliable value that doesn't depend on scrollHeight staying stable.
  const savedScrollTop = container.scrollTop
  const savedSnapshot = captureChatScrollState(container)
  const shouldKeepReaderAnchor = shouldPreserveChatScroll(savedSnapshot)
  const wasAtBottom =
    container.scrollHeight - container.scrollTop - container.clientHeight < 40

  action()

  // Guard: on every frame, if scrollTop was yanked to 0 (or near 0) but it
  // shouldn't have been, restore it. This covers both CSS-transition reflows
  // and Solid <Show> mount/unmount layout thrashing.
  const start = performance.now()
  let rafId = 0

  const guard = () => {
    if (wasAtBottom) {
      // Pin to bottom
      container.scrollTop = container.scrollHeight - container.clientHeight
    } else if (shouldKeepReaderAnchor) {
      // Keep the visible message stable through desktop width transitions. A
      // raw scrollTop guard only catches top resets; anchor restore also
      // catches jumps caused by reflow while a response is streaming.
      const restored = restoreChatScrollState(savedSnapshot, {
        container,
        mode: "anchor-only",
      })
      if (!restored && Math.abs(container.scrollTop - savedScrollTop) > 120) {
        container.scrollTop = Math.min(
          savedScrollTop,
          Math.max(0, container.scrollHeight - container.clientHeight)
        )
      }
    } else if (container.scrollTop < 2 && savedScrollTop > 2) {
      // Something reset us to top — fight it
      container.scrollTop = savedScrollTop
    }

    if (performance.now() - start < durationMs) {
      rafId = requestAnimationFrame(guard)
    }
  }

  rafId = requestAnimationFrame(guard)

  // Safety cleanup
  setTimeout(() => cancelAnimationFrame(rafId), durationMs + 50)
}
