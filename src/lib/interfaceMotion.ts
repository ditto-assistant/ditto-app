import { createSignal, onCleanup, onMount } from "solid-js"

const STORAGE_KEY = "ditto-interface-motion"
function readPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== "reduced"
  } catch {
    return true
  }
}
export const [interfaceMotionEnabled, setInterfaceMotionSignal] =
  createSignal(readPreference())
export function setInterfaceMotionEnabled(enabled: boolean): void {
  setInterfaceMotionSignal(enabled)
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "full" : "reduced")
  } catch {
    /* Session preference still works when storage is unavailable. */
  }
  syncInterfaceMotion()
}
function syncInterfaceMotion(): void {
  if (typeof document === "undefined") return
  const reduced =
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  document.documentElement.dataset.interfaceMotion =
    !interfaceMotionEnabled() || reduced ? "reduced" : "full"
}
export function interfaceSpatialMotionAllowed(): boolean {
  return (
    typeof document !== "undefined" &&
    interfaceMotionEnabled() &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
    document.documentElement.dataset.interfaceInput !== "keyboard"
  )
}
/** Mount once with the shell; the user's choice can reduce, never override OS reduction. */
export function useInterfaceMotionPolicy(): void {
  onMount(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const pointer = () => {
      document.documentElement.dataset.interfaceInput = "pointer"
    }
    const keyboard = () => {
      document.documentElement.dataset.interfaceInput = "keyboard"
    }
    const storage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      setInterfaceMotionSignal(event.newValue !== "reduced")
      syncInterfaceMotion()
    }
    syncInterfaceMotion()
    media.addEventListener("change", syncInterfaceMotion)
    document.addEventListener("pointerdown", pointer, true)
    document.addEventListener("keydown", keyboard, true)
    window.addEventListener("storage", storage)
    onCleanup(() => {
      media.removeEventListener("change", syncInterfaceMotion)
      document.removeEventListener("pointerdown", pointer, true)
      document.removeEventListener("keydown", keyboard, true)
      window.removeEventListener("storage", storage)
    })
  })
}
