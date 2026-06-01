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

/**
 * Like withScrollPreservation but captures the snapshot synchronously (before
 * the action fires) and restores after a configurable delay. Use this when the
 * action triggers a CSS transition whose intermediate frames would corrupt a
 * ratio-based restore scheduled only a few RAFs out.
 */
export function withScrollPreservationSync(
  action: () => void,
  options: {
    scrollSelector?: string
    restoreDelayMs?: number
  } = {}
): void {
  const scrollSelector = options.scrollSelector ?? DEFAULT_CHAT_SCROLL_SELECTOR
  const restoreDelayMs = options.restoreDelayMs ?? 350

  const streamSnapshot =
    scrollSelector === DEFAULT_CHAT_SCROLL_SELECTOR
      ? getChatStreamReaderSnapshot()
      : null
  const snapshot = streamSnapshot ?? captureChatScrollState(scrollSelector)

  captureMessageHeightFreezes(scrollSelector)
  action()

  if (!snapshot) return

  const restore = () => {
    restoreChatScrollState(snapshot, {
      selector: scrollSelector,
      mode: "ratio",
    })
    finalizeMessageHeightFreezes(scrollSelector)
  }

  // Restore once immediately (covers instant / no-transition cases)
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      restore()
    })
  })

  // Restore again after the CSS transition completes
  setTimeout(() => {
    requestAnimationFrame(() => restore())
  }, restoreDelayMs)
}
