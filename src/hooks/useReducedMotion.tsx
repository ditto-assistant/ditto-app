import { createEffect, createSignal, onCleanup } from "solid-js"

/**
 * Hook to detect user's preference for reduced motion
 * Respects the prefers-reduced-motion CSS media query
 */
export function useReducedMotion(): () => boolean {
  const getInitialValue = () => {
    // Check if window is available (SSR safe)
    if (typeof window === "undefined") {
      return false
    }
    // Check for prefers-reduced-motion media query support
    if (!window.matchMedia) {
      return false
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches
  }

  const [prefersReducedMotion, setPrefersReducedMotion] = createSignal(
    getInitialValue()
  )

  createEffect(() => {
    // Check if window is available (SSR safe)
    if (typeof window === "undefined") {
      return
    }

    // Check for prefers-reduced-motion media query support
    if (!window.matchMedia) {
      return
    }

    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")

    // Listen for changes
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches)
    }

    // Add listener
    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", handleChange)
    } else {
      // Fallback for older browsers
      mediaQuery.addListener(handleChange)
    }

    // Cleanup
    onCleanup(() => {
      if (mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener("change", handleChange)
      } else {
        // Fallback for older browsers
        mediaQuery.removeListener(handleChange)
      }
    })
  })

  return prefersReducedMotion
}
