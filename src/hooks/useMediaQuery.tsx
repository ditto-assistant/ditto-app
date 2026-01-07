import { createEffect, createSignal, onCleanup } from "solid-js"

export function useMediaQuery(query: string): () => boolean {
  const getInitialValue = () => {
    if (typeof window !== "undefined") {
      return window.matchMedia(query).matches
    }
    return false
  }

  const [matches, setMatches] = createSignal(getInitialValue())

  createEffect(() => {
    const media = window.matchMedia(query)
    const listener = () => setMatches(media.matches)
    media.addEventListener("change", listener)
    onCleanup(() => media.removeEventListener("change", listener))
  })

  return matches
}
