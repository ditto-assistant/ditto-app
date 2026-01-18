// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

// Track sidebar transition state to prevent scroll operations during layout changes
let sidebarTransitioning = false
let transitionTimeoutId: ReturnType<typeof setTimeout> | null = null

/**
 * Returns whether a sidebar transition is currently in progress.
 * Used by ChatFeed to prevent scroll operations during layout changes.
 */
export function getIsSidebarTransitioning(): boolean {
  return sidebarTransitioning
}

/**
 * Sets the sidebar transitioning state.
 * Called internally by withScrollPreservation.
 */
function setSidebarTransitioning(value: boolean): void {
  sidebarTransitioning = value
}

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

  // Mark sidebar as transitioning to prevent scroll operations in ChatFeed
  setSidebarTransitioning(true)

  const scrollContainer = document.querySelector(
    scrollSelector
  ) as HTMLElement | null

  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    const distanceFromBottom =
      scrollContainer.scrollHeight -
      scrollContainer.scrollTop -
      scrollContainer.clientHeight
    // Use REATTACH_THRESHOLD for consistency with ChatFeed's bottom detection
    wasAtBottom = distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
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
            container.scrollTop = container.scrollHeight
          } else {
            // User was scrolled up, restore absolute position
            container.scrollTop = savedScrollTop
          }
        }

        // Clear transitioning state after scroll restoration with a buffer
        // to allow any pending scroll operations to see the transitioning flag
        transitionTimeoutId = setTimeout(() => {
          setSidebarTransitioning(false)
          transitionTimeoutId = null
        }, 100)
      })
    })
  })
}
