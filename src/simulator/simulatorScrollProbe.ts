/**
 * Simulator-only helpers to inspect `.messages-scroll-view` from DevTools or
 * automated browser runs. No impact outside VITE_SIMULATOR builds.
 */

const SCROLL_VIEW = ".messages-scroll-view"

export type DittoChatScrollReading =
  | {
      scrollTop: number
      clientHeight: number
      scrollHeight: number
      maxScroll: number
      distanceFromBottom: number
      fractionFromTop: number
    }
  | { error: "no_scroll_view" }

declare global {
  interface Window {
    /** Current scroll metrics for the chat feed, or an error if the scroll view is not in the DOM. */
    __dittoReadChatScroll?: () => DittoChatScrollReading
    /**
     * Logs scroll metrics to the console every `intervalMs`. Returns a stop function.
     * @example const stop = __dittoSampleScroll?.(200); …; stop?.()
     */
    __dittoSampleScroll?: (intervalMs?: number) => () => void
  }
}

export function installSimulatorScrollProbe(): void {
  if (!import.meta.env.VITE_SIMULATOR || typeof window === "undefined") return

  window.__dittoReadChatScroll = (): DittoChatScrollReading => {
    const el = document.querySelector(SCROLL_VIEW) as HTMLElement | null
    if (!el) return { error: "no_scroll_view" }
    const maxScroll = el.scrollHeight - el.clientHeight
    const scrollTop = el.scrollTop
    const distanceFromBottom = maxScroll - scrollTop
    return {
      scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      maxScroll,
      distanceFromBottom,
      fractionFromTop: maxScroll > 0 ? scrollTop / maxScroll : 0,
    }
  }

  window.__dittoSampleScroll = (intervalMs = 250) => {
    const id = window.setInterval(() => {
      const r = window.__dittoReadChatScroll?.()
      console.log("[ditto-sim scroll]", r)
    }, intervalMs)
    return () => window.clearInterval(id)
  }
}
