/**
 * "smooth" unless the person asked for reduced motion: every programmatic
 * scroll goes through this, since CSS `prefers-reduced-motion` rules do not
 * reach `scrollIntoView({ behavior: "smooth" })`.
 */
export function scrollBehavior(): ScrollBehavior {
  try {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return "auto";
  } catch {
    // no matchMedia (tests): smooth is harmless there
  }
  return "smooth";
}
