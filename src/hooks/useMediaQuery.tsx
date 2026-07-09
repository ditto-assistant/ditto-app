import { Accessor, createSignal, onCleanup } from "solid-js"

export function useMediaQuery(query: string): Accessor<boolean> {
  const [matches, setMatches] = createSignal(
    typeof window !== "undefined" ? window.matchMedia(query).matches : false
  )

  if (typeof window !== "undefined") {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    setMatches(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  }

  return matches
}

/**
 * Hook to detect user's preference for reduced motion.
 * Respects the prefers-reduced-motion CSS media query.
 */
export function useReducedMotion() {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}
