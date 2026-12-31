import { createSignal } from "solid-js"
import { watchDevice } from "./calm"
import { hasGraphicsCard } from "./graphicsCard"
import type * as Studio from "./studio"

/**
 * The door to the 3D Pixel. three.js is heavy, so it only loads once a Pixel
 * is on the page, and only when the browser is otherwise idle. Until then, and
 * wherever 3D isn't available, callers show their flat fallback.
 */
type Stage3D =
  /** No WebGL, no graphics card, or the download failed: stay flat. */
  | "off"
  /** On its way. Nothing is shown yet, so two Pixels never swap in view. */
  | "loading"
  /** Taking too long, or taken away: show the flat fallback until it's back. */
  | "late"
  | "ready"

/** How long an empty space is acceptable before the flat Pixel steps in. */
const PATIENCE_MS = 2500
/** How long to wait for a lost graphics card before the flat Pixel steps in. */
const LOST_MS = 600

const supported =
  typeof window !== "undefined" &&
  typeof window.WebGL2RenderingContext === "function"

const [state, setState] = createSignal<Stage3D>(supported ? "loading" : "off")
let studio: typeof Studio | undefined
let asked = false

let lost: ReturnType<typeof setTimeout> | undefined
/** Without this, every Pixel stays blank until the app is opened again. */
function onGraphics(usable: boolean) {
  clearTimeout(lost)
  if (!studio) return
  if (usable) setState("ready")
  else lost = setTimeout(() => setState("late"), LOST_MS)
}

/** Call when a Pixel appears. Safe to call any number of times. */
export function wantPixel3D() {
  if (asked) return
  asked = true
  watchDevice()
  if (!supported) return
  const late = setTimeout(() => setState("late"), PATIENCE_MS)
  const load = async () => {
    try {
      if (!hasGraphicsCard()) return setState("off")
      const mod = await import("./studio")
      if (await mod.openStudio(onGraphics)) {
        studio = mod
        setState("ready")
      } else setState("off")
    } catch {
      setState("off")
    } finally {
      clearTimeout(late)
    }
  }
  if (typeof requestIdleCallback === "function")
    requestIdleCallback(() => void load(), { timeout: 1000 })
  else setTimeout(() => void load(), 200)
}

/** Draw the flat fallback instead of (or until) the 3D one. */
export const pixelIsFlat = () => state() === "off" || state() === "late"
/** The place that draws Pixels, once it is up. */
export const pixelStudio = () => (state() === "ready" ? studio : undefined)
