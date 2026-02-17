import { createEffect, on } from "solid-js"

export interface ScrollPreservationOptions {
  /**
   * CSS selector for the scroll container element
   */
  containerSelector: string

  /**
   * Reactive signal indicating if content is currently loading
   */
  isFetching: () => boolean
}

export interface ScrollPreservationReturn {
  /**
   * Call this function when initiating content fetch to capture current scroll state
   */
  preserveScrollPosition: () => void
}

/**
 * Hook for preserving scroll position during pagination operations.
 *
 * Captures scroll state before fetching new content, then automatically restores
 * the user's viewport position after content loads (accounting for new content height).
 *
 * @example
 * ```tsx
 * const { preserveScrollPosition } = useScrollPreservation({
 *   containerSelector: ".messages-scroll-view",
 *   isFetching: () => conversationHistory.isFetchingNextPage
 * })
 *
 * const loadMore = () => {
 *   preserveScrollPosition()
 *   fetchNextPage()
 * }
 * ```
 */
export function useScrollPreservation(
  options: ScrollPreservationOptions
): ScrollPreservationReturn {
  const { containerSelector, isFetching } = options

  let scrollPreservationData: {
    scrollHeight: number
    scrollTop: number
  } | null = null

  // Restore scroll position after new content loads (when isFetching becomes false)
  createEffect(
    on(isFetching, (isFetchingNow, wasFetching) => {
      // Detect transition from fetching to not fetching
      if (!isFetchingNow && wasFetching && scrollPreservationData) {
        requestAnimationFrame(() => {
          const scrollContainer = document.querySelector(
            containerSelector
          ) as HTMLElement
          if (!scrollContainer) return

          // Calculate how much content was added (new scrollHeight - old scrollHeight)
          const heightDelta =
            scrollContainer.scrollHeight - scrollPreservationData!.scrollHeight

          // Adjust scroll position by the height of new content
          // This keeps the user's view in the same place
          scrollContainer.scrollTop =
            scrollPreservationData!.scrollTop + heightDelta

          // Clear the saved data
          scrollPreservationData = null
        })
      }
    })
  )

  return {
    preserveScrollPosition: () => {
      const scrollContainer = document.querySelector(
        containerSelector
      ) as HTMLElement
      if (scrollContainer) {
        // Capture current scroll state before fetching
        scrollPreservationData = {
          scrollHeight: scrollContainer.scrollHeight,
          scrollTop: scrollContainer.scrollTop,
        }
      }
    },
  }
}
