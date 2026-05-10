// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

let transitionTimeoutId: ReturnType<typeof setTimeout> | null = null

/** Matches CustomScrollToBottom — user "following" the newest messages within this gap. */
const BOTTOM_NEAR_DISTANCE_PX = SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE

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
  scrollSelector: string = ".messages-scroll-view"
): void {
  // Clear any pending transition timeout
  if (transitionTimeoutId !== null) {
    clearTransitionTimeout()
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const scrollContainer = document.querySelector(
        scrollSelector
      ) as HTMLElement | null

      let scrollRatio = 0
      let wasAtBottom = false
      // If we could not read the scroll container before the layout action, default
      // ratio (0) + wasAtBottom (false) would restore scrollTop to 0 and jump the
      // user to the top. Skip programmatic restore and let the browser keep whatever
      // position it had after reflow.
      let capturedScrollState = false

      if (scrollContainer) {
        capturedScrollState = true
        const { scrollTop, scrollHeight, clientHeight } = scrollContainer
        const maxScroll = Math.max(0, scrollHeight - clientHeight)

        // Normal column flow: at bottom when scrollTop is near maxScroll
        const distanceFromBottom = maxScroll - scrollTop
        wasAtBottom = distanceFromBottom < BOTTOM_NEAR_DISTANCE_PX

        // Save scroll ratio for relative position restoration
        // This handles content reflow when width changes
        if (maxScroll > 0) {
          scrollRatio = scrollTop / maxScroll
        }
      }

      action()

      // Restore scroll position after layout settles
      // Triple RAF ensures the browser has painted the new layout and transitions have started
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (!capturedScrollState) {
              transitionTimeoutId = setTimeout(() => {
                transitionTimeoutId = null
              }, 100)
              return
            }

            const container = document.querySelector(
              scrollSelector
            ) as HTMLElement | null
            if (container) {
              const newMaxScroll = Math.max(
                0,
                container.scrollHeight - container.clientHeight
              )

              if (wasAtBottom) {
                // User was at bottom, keep them at bottom
                // Normal column flow: scrollTop = maxScroll is at bottom
                container.scrollTop = newMaxScroll
              } else {
                // User was scrolled up, restore relative position
                // This accounts for content height changes due to width reflow
                container.scrollTop = scrollRatio * newMaxScroll
              }
            }

            // Clear timeout reference after restoration
            transitionTimeoutId = setTimeout(() => {
              transitionTimeoutId = null
            }, 100)
          })
        })
      })
    })
  })
}

function clearTransitionTimeout() {
  if (transitionTimeoutId !== null) {
    clearTimeout(transitionTimeoutId)
    transitionTimeoutId = null
  }
}
