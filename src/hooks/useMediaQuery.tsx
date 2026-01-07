import { createEffect, createSignal, onCleanup } from "solid-js"

export function useMediaQuery(query: string): () => boolean {
  const [matches, setMatches] = createSignal(() => {
    if (typeof window !== "undefined") {
      return window.matchMedia(query).matches
    }
    return false
  })

  createEffect(() => {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  })

  return matches
}
