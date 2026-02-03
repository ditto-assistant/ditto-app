// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

let transitionTimeoutId: ReturnType<typeof setTimeout> | null = null

// Tolerance for "at bottom" detection (accounts for rounding and subpixel rendering)
const BOTTOM_TOLERANCE = 20

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses relative position (scroll ratio) preservation to handle content reflow
 * when width changes cause text to wrap differently.
 *
 * For normal column flow (oldest at top, newest at bottom):
 * - scrollTop = 0 means at the top (oldest messages)
 * - scrollTop = scrollHeight - clientHeight means at the bottom (newest messages)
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
    clearTimeout(transitionTimeoutId)
    transitionTimeoutId = null
  }

  const scrollContainer = document.querySelector(
    scrollSelector
  ) as HTMLElement | null

  let scrollRatio = 0
  let wasAtBottom = false

  if (scrollContainer) {
    const { scrollTop, scrollHeight, clientHeight } = scrollContainer
    const maxScroll = scrollHeight - clientHeight

    // Normal column flow: at bottom when scrollTop is near maxScroll
    const distanceFromBottom = maxScroll - scrollTop
    wasAtBottom = distanceFromBottom < BOTTOM_TOLERANCE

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
        const container = document.querySelector(
          scrollSelector
        ) as HTMLElement | null
        if (container) {
          const newMaxScroll = container.scrollHeight - container.clientHeight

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
}
