// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

let transitionTimeoutId: ReturnType<typeof setTimeout> | null = null

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses absolute pixel preservation for users not at bottom, and keeps users
 * at bottom if they were already there.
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

  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    // With column-reverse: scrollTop near 0 = at visual bottom
    wasAtBottom = Math.abs(scrollContainer.scrollTop) < 10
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
          if (wasAtBottom) {
            // User was at bottom, keep them at bottom
            // With column-reverse: scrollTop = 0 is visual bottom
            container.scrollTop = 0
          } else {
            // User was scrolled up, restore absolute position
            container.scrollTop = savedScrollTop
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
