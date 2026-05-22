import { createEffect, on } from "solid-js"
import {
  captureChatScrollState,
  type ChatScrollSnapshot,
  restoreChatScrollState,
} from "@/lib/chat-scroll"

interface ScrollPreservationOptions {
  /**
   * CSS selector for the scroll container element
   */
  containerSelector: string

  /**
   * Reactive signal indicating if content is currently loading
   */
  isFetching: () => boolean
}

interface ScrollPreservationReturn {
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

  let scrollPreservationData: ChatScrollSnapshot | null = null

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

          restoreChatScrollState(scrollPreservationData, {
            container: scrollContainer,
            mode: "prepend",
          })

          // Clear the saved data
          scrollPreservationData = null
        })
      }
    })
  )

  return {
    preserveScrollPosition: () => {
      scrollPreservationData = captureChatScrollState(containerSelector)
    },
  }
}
