/**
 * iOS ViewportModel: the one owner of the iOS keyboard variables.
 *
 * iOS ignores `interactive-widget=resizes-content`, so the layout viewport
 * keeps its full height while the keyboard is open and the shell has to be
 * sized from the visual viewport instead. This module is the only code that
 * writes that geometry:
 *
 *   --ios-visual-viewport-height     the visible height
 *   --ios-visual-viewport-offset-top how far Safari has panned the page
 *   --ios-keyboard-height            the keyboard's height, 0 when closed
 *   body.ios-keyboard-open / kb-open the same state as classes
 *
 * Safari fires `visualViewport` resize and scroll, focus and blur in bursts
 * while the keyboard moves; writing on each one is what produced 31 writes in
 * one simulator session. In the browser every event only schedules a commit,
 * and the commit reads the viewport once and writes height and offset
 * together, at most once per animation frame, skipping values that did not
 * change. The pan guard that stops Safari sliding the page under the keyboard
 * is installed from here too.
 *
 * The native app (Capacitor) keeps its strategy unchanged: the native
 * animators own the motion while `native-keyboard-motion` is set, nothing is
 * written then, and outside that motion each event commits synchronously, as
 * the handler in App.tsx did before this module existed.
 */
import {
  evaluateIOSKeyboardState,
  getEditableElement,
  MOBILE_KEYBOARD_DISMISSED_EVENT,
} from "@/lib/iosKeyboardState"
import { installIOSViewportPanGuard } from "./iosViewportPanGuard"

export interface ViewportSnapshot {
  /** Visible height in CSS px (`visualViewport.height`). */
  height: number
  /** Distance Safari has panned the visual viewport down (`offsetTop`). */
  offsetTop: number
  keyboardHeight: number
  keyboardOpen: boolean
}

export type ViewportStrategy = "ios-safari" | "ios-native"

declare global {
  interface Window {
    /** Commits by the iOS ViewportModel, for device captures and tests. */
    __dittoViewportCommits?: number
  }
}

const NATIVE_MOTION_CLASS = "native-keyboard-motion"

const sameSnapshot = (
  a: ViewportSnapshot | null,
  b: ViewportSnapshot
): boolean =>
  !!a &&
  a.height === b.height &&
  a.offsetTop === b.offsetTop &&
  a.keyboardHeight === b.keyboardHeight &&
  a.keyboardOpen === b.keyboardOpen

/**
 * Install the model for iOS. Returns its cleanup. Does nothing without a
 * `visualViewport` (the handler it replaces had the same guard).
 */
export function installIOSViewportModel(
  strategy: ViewportStrategy
): () => void {
  const vv = window.visualViewport
  if (!vv) return () => {}
  const root = document.documentElement
  const body = document.body
  const native = strategy === "ios-native"

  let initialHeight = vv.height
  let dismissedKeyboardFocus: HTMLElement | null = null
  let written: ViewportSnapshot | null = null
  let frame: number | undefined

  const write = (next: ViewportSnapshot) => {
    if (sameSnapshot(written, next)) return
    if (
      !written ||
      written.height !== next.height ||
      written.offsetTop !== next.offsetTop
    ) {
      // Height and offset always land together: the shell is positioned by
      // one and sized by the other, so writing either alone is a visible jump.
      root.style.setProperty("--ios-visual-viewport-height", `${next.height}px`)
      root.style.setProperty(
        "--ios-visual-viewport-offset-top",
        `${next.offsetTop}px`
      )
    }
    if (!written || written.keyboardHeight !== next.keyboardHeight)
      root.style.setProperty(
        "--ios-keyboard-height",
        next.keyboardOpen ? `${next.keyboardHeight}px` : "0px"
      )
    if (!written || written.keyboardOpen !== next.keyboardOpen) {
      body.classList.toggle("ios-keyboard-open", next.keyboardOpen)
      // Platform-neutral mirror so cross-platform CSS (the welcome hero
      // collapsing up, say) can react to the keyboard without an iOS gate.
      body.classList.toggle("kb-open", next.keyboardOpen)
    }
    written = next
    window.__dittoViewportCommits = (window.__dittoViewportCommits ?? 0) + 1
  }

  const commit = () => {
    // The native animator owns the geometry while it runs.
    if (native && body.classList.contains(NATIVE_MOTION_CLASS)) return
    const state = evaluateIOSKeyboardState({
      initialHeight,
      viewportHeight: vv.height,
      activeElement: document.activeElement,
      dismissedKeyboardFocus,
    })
    initialHeight = state.nextInitialHeight
    dismissedKeyboardFocus = state.dismissedKeyboardFocus
    write({
      height: vv.height,
      offsetTop: vv.offsetTop,
      keyboardHeight: state.isKeyboardOpen ? state.keyboardHeight : 0,
      keyboardOpen: state.isKeyboardOpen,
    })
  }

  const commitNextFrame = () => {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      commit()
    })
  }

  // Native commits on the event, as before; the browser coalesces per frame.
  const request = native ? commit : commitNextFrame

  // Focus moves settle a frame later in both strategies: the old handler read
  // the viewport after the next frame on blur, and so does this.
  const onFocusOut = commitNextFrame
  const onDismissed = () => {
    dismissedKeyboardFocus = getEditableElement(document.activeElement)
    request()
    commitNextFrame()
  }
  const onPointerDown = (event: Event) => {
    if (!dismissedKeyboardFocus) return
    if (!(event.target instanceof Element)) return
    if (!getEditableElement(event.target)) return
    dismissedKeyboardFocus = null
    commitNextFrame()
  }

  vv.addEventListener("resize", request)
  vv.addEventListener("scroll", request)
  window.addEventListener("focusin", request)
  window.addEventListener("focusout", onFocusOut)
  window.addEventListener("pointerdown", onPointerDown, { capture: true })
  window.addEventListener(MOBILE_KEYBOARD_DISMISSED_EVENT, onDismissed)
  // The first snapshot is written now so the shell never paints unsized.
  commit()
  const removePanGuard = native ? undefined : installIOSViewportPanGuard()

  return () => {
    removePanGuard?.()
    vv.removeEventListener("resize", request)
    vv.removeEventListener("scroll", request)
    window.removeEventListener("focusin", request)
    window.removeEventListener("focusout", onFocusOut)
    window.removeEventListener("pointerdown", onPointerDown, { capture: true })
    window.removeEventListener(MOBILE_KEYBOARD_DISMISSED_EVENT, onDismissed)
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    body.classList.remove("ios-keyboard-open", "kb-open")
    root.style.removeProperty("--ios-keyboard-height")
    root.style.removeProperty("--ios-visual-viewport-height")
    root.style.removeProperty("--ios-visual-viewport-offset-top")
  }
}
