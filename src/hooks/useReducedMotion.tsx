import { useMediaQuery } from "./useMediaQuery"

/**
 * Hook to detect user's preference for reduced motion.
 * Respects the prefers-reduced-motion CSS media query.
 */
export function useReducedMotion(): () => boolean {
  return useMediaQuery("(prefers-reduced-motion: reduce)")
}
