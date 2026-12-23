import { createSignal, onCleanup } from "solid-js"

export type MemoryViewMode = "list" | "map"

const isViewMode = (value: string | null): value is MemoryViewMode =>
  value === "list" || value === "map"

/** Keep an explicit view choice for this tab; otherwise follow the viewport. */
export function useMemoryViewMode(storageKey: string) {
  const media =
    typeof window === "undefined"
      ? undefined
      : window.matchMedia?.("(min-width: 768px)")
  let saved: string | null = null
  try {
    saved = window.sessionStorage.getItem(storageKey)
  } catch {
    // Storage can be unavailable in a restricted browser context.
  }
  let userSelected = isViewMode(saved)
  const [mode, setMode] = createSignal<MemoryViewMode>(
    isViewMode(saved) ? saved : media?.matches ? "map" : "list"
  )

  const followViewport = (event: MediaQueryListEvent) => {
    if (!userSelected) setMode(event.matches ? "map" : "list")
  }
  media?.addEventListener?.("change", followViewport)
  onCleanup(() => media?.removeEventListener?.("change", followViewport))

  const chooseMode = (next: MemoryViewMode) => {
    userSelected = true
    setMode(next)
    try {
      window.sessionStorage.setItem(storageKey, next)
    } catch {
      // The current mount still keeps the selection.
    }
  }
  return [mode, chooseMode] as const
}
