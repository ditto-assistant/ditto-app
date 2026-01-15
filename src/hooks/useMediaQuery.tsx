import { Accessor, from } from "solid-js"

export function useMediaQuery(query: string): Accessor<boolean | undefined> {
  return from((set) => {
    if (typeof window === "undefined") {
      set(false)
      return () => {}
    }
    const media = window.matchMedia(query)
    set(media.matches)
    const listener = () => set(media.matches)
    media.addEventListener("change", listener)
    return () => media.removeEventListener("change", listener)
  })
}

/**
 * Hook to detect user's preference for reduced motion.
 * Respects the prefers-reduced-motion CSS media query.
 */
export function useReducedMotion() {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}
