import { createSignal, onSettled } from "solid-js"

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
  syncInterfaceMotion(enabled)
}
function syncInterfaceMotion(enabled = interfaceMotionEnabled()): void {
  if (typeof document === "undefined") return
  const reduced =
    typeof matchMedia !== "undefined" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  document.documentElement.dataset.interfaceMotion =
    !enabled || reduced ? "reduced" : "full"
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
  onSettled(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)")
    const pointer = () => {
      if (document.documentElement.dataset.interfaceInput !== "pointer") {
        document.documentElement.dataset.interfaceInput = "pointer"
      }
    }
    const keyboard = (event: KeyboardEvent) => {
      if (document.documentElement.dataset.interfaceInput === "keyboard") return
      // Typing into a clicked composer is not shell navigation. Changing the
      // root attribute here restyles the shell while the editor syncs selection.
      // Leave Tab, arrows, Escape and command shortcuts on the keyboard path.
      if (
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        (event.isComposing ||
          event.key === "Shift" ||
          event.key === "Dead" ||
          event.key?.length === 1) &&
        event.target instanceof Element &&
        event.target.closest('.composer-tiptap[contenteditable="true"]')
      )
        return
      document.documentElement.dataset.interfaceInput = "keyboard"
    }
    const storage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      setInterfaceMotionSignal(event.newValue !== "reduced")
      syncInterfaceMotion(event.newValue !== "reduced")
    }
    const sync = () => syncInterfaceMotion()
    sync()
    media.addEventListener("change", sync)
    document.addEventListener("pointerdown", pointer, true)
    document.addEventListener("keydown", keyboard, true)
    window.addEventListener("storage", storage)
    return () => {
      media.removeEventListener("change", sync)
      document.removeEventListener("pointerdown", pointer, true)
      document.removeEventListener("keydown", keyboard, true)
      window.removeEventListener("storage", storage)
    }
  })
}
