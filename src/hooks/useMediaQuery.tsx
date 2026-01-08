import { createRenderEffect, createSignal, onCleanup } from "solid-js"

export function useMediaQuery(query: string): () => boolean {
  const getInitialValue = () => {
    if (typeof window !== "undefined") {
      return window.matchMedia(query).matches
    }
    return false
  }

  const [matches, setMatches] = createSignal(getInitialValue())

  // Use createRenderEffect instead of createEffect for synchronous execution.
  // This is appropriate for DOM event listener setup which should happen
  // immediately during render, not deferred to the next microtask.
  createRenderEffect(() => {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  })

  return matches
}
