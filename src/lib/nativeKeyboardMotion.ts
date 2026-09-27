import { getPlatformInfo } from "./platform"
import { setAndroidKeyboardMotionEnabled } from "./systemBars"
import {
  animateIOSKeyboardComposer,
  createIOSKeyboardPaddingTracker,
} from "./iosKeyboardComposerMotion"

/** Native coordinates and timing, sent once per system keyboard transition. */
export interface NativeKeyboardMotion {
  width: number
  height: number
  heights: number[]
  duration: number
  startedAt: number
}

declare global {
  interface Window {
    __dittoKeyboardMotion?: NativeKeyboardMotion
  }
}

export const NATIVE_KEYBOARD_MOTION_EVENT = "ditto:native-keyboard-motion"

/** Native and browser renderers have separate frame pipelines. Hand the
 * committed system timeline to Web Animations instead of painting the native
 * keyboard's previous frame after another bridge round trip.
 */
export function installNativeKeyboardMotion() {
  let cancelMotion: (() => void) | undefined
  let iosPaddingTracker:
    | ReturnType<typeof createIOSKeyboardPaddingTracker>
    | undefined
  const android = getPlatformInfo().isAndroid
  let ownsAndroidKeyboard = false
  let ownsGeometry = false
  let ownsIOSGeometry = false
  const releaseGeometry = () => {
    cancelMotion?.()
    cancelMotion = undefined
    if (!ownsGeometry) return
    ownsGeometry = false
    iosPaddingTracker = undefined
    document.body.classList.remove("native-keyboard-motion", "kb-open")
    document.documentElement.style.removeProperty("--native-keyboard-height")
    document.documentElement.style.removeProperty("--keyboard-height")
    if (ownsIOSGeometry) {
      ownsIOSGeometry = false
      document.body.classList.remove("ios-keyboard-open")
      document.documentElement.style.removeProperty("--ios-keyboard-height")
    }
  }
  const selectOwner = (target: EventTarget | null) => {
    if (!android || !(target instanceof Element)) return
    const editable = target.closest(
      "textarea,input,select,[contenteditable='true']"
    )
    if (!editable) return
    const composer = !!editable.closest(".v2-mobile-command-region")
    if (composer === ownsAndroidKeyboard) return
    ownsAndroidKeyboard = composer
    // Opt in before the composer requests the IME. Other inputs (including
    // portalled modals) keep Capacitor's normal native viewport resizing.
    if (!composer) {
      releaseGeometry()
      delete window.__dittoKeyboardMotion
    }
    void setAndroidKeyboardMotionEnabled(composer)
  }
  const focus = (event: Event) => selectOwner(event.target)
  const apply = () => {
    if (android && !ownsAndroidKeyboard) return
    const motion = window.__dittoKeyboardMotion
    if (
      !motion ||
      motion.width <= 0 ||
      motion.height <= 0 ||
      !Number.isFinite(motion.startedAt) ||
      !Number.isFinite(motion.duration) ||
      !motion.heights.length ||
      !motion.heights.every(Number.isFinite)
    )
      return

    const iosFooter = document.body.classList.contains("platform-ios")
      ? document.querySelector<HTMLElement>(".v2-mobile-command-region")
      : null
    const iosPadding = iosFooter
      ? parseFloat(getComputedStyle(iosFooter).paddingBottom)
      : 0
    cancelMotion?.()
    cancelMotion = undefined
    const viewport = window.visualViewport
    const scale =
      (viewport ? viewport.width * viewport.scale : window.innerWidth) /
      motion.width
    const heights = motion.heights.map((height) => height * scale)
    const end = heights[heights.length - 1]
    const keyboardHeight = Math.max(0, motion.height * scale - end)
    const open = keyboardHeight > 150
    const root = document.documentElement
    ownsGeometry = true
    document.body.classList.add("native-keyboard-motion")
    document.body.classList.toggle("kb-open", open)
    root.style.setProperty("--native-keyboard-height", `${end}px`)
    root.style.setProperty("--keyboard-height", `${keyboardHeight}px`)
    if (document.body.classList.contains("platform-ios")) {
      ownsIOSGeometry = true
      document.body.classList.toggle("ios-keyboard-open", open)
      root.style.setProperty("--ios-keyboard-height", `${keyboardHeight}px`)
    }

    const shell = document.querySelector<HTMLElement>(".v2-product-shell")
    // Reconcile the clocks at delivery: performance.now() can pause while the
    // device sleeps, so timeOrigin is no longer the native wall-clock offset.
    const startTime = performance.now() - (Date.now() - motion.startedAt)
    const iosSnapshotPadding = iosFooter
      ? (iosPaddingTracker ??= createIOSKeyboardPaddingTracker())(
          iosFooter,
          iosPadding,
          keyboardHeight,
          open,
          motion.duration > 0 && heights.length > 1
        )
      : undefined
    if (
      !shell ||
      motion.duration <= 0 ||
      heights.length < 2 ||
      performance.now() >= startTime + motion.duration
    ) {
      if (
        iosFooter &&
        iosSnapshotPadding !== undefined &&
        Math.abs(
          iosSnapshotPadding -
            parseFloat(getComputedStyle(iosFooter).paddingBottom)
        ) > 0.01
      ) {
        // A constant effect keeps this position until the next native frame.
        // Cancel it before reading the CSS endpoints on the next update.
        const padding = iosFooter.animate(
          [{ paddingBottom: `${iosSnapshotPadding}px` }],
          { duration: 0, fill: "both" }
        )
        padding.startTime = performance.now()
        cancelMotion = () => padding.cancel()
      }
      return
    }

    document.body.classList.add("native-keyboard-animating")
    const options: KeyframeAnimationOptions = {
      duration: motion.duration,
      easing: "linear",
      fill: "both",
    }
    const layout = shell.animate(
      heights.map((height) => ({ height: `${height}px` })),
      options
    )
    // currentTime alone starts playback on a later browser frame. Absolute
    // startTime preserves the native clock even if bridge delivery is delayed.
    layout.startTime = startTime
    let restoreComposer: (() => void) | undefined
    const footer = shell.querySelector<HTMLElement>(".v2-mobile-command-region")
    if (footer && window.matchMedia("(max-width: 1023px)").matches) {
      // Keep the focused DOM node mounted, reserving its normal flow space.
      // Transform motion is composited independently of transcript layout.
      const spacer = document.createElement("div")
      spacer.setAttribute("aria-hidden", "true")
      spacer.style.flex = "0 0 auto"
      const reserve = () => {
        spacer.style.height = `${footer.offsetHeight}px`
      }
      reserve()
      footer.before(spacer)
      footer.setAttribute("data-native-keyboard-animating", "")
      const origin = footer.getBoundingClientRect().top
      const iosMotion =
        iosFooter === footer
          ? animateIOSKeyboardComposer(
              footer,
              heights,
              origin,
              iosPadding,
              options,
              startTime
            )
          : undefined
      const resize = new ResizeObserver(
        iosMotion
          ? () => {
              reserve()
              iosMotion.resize()
            }
          : reserve
      )
      resize.observe(footer)
      const moving =
        iosMotion?.moving ??
        footer.animate(
          heights.map((height) => ({
            transform: `translate3d(0,calc(${height - origin}px - 100%),0)`,
          })),
          options
        )
      moving.startTime = startTime
      restoreComposer = () => {
        moving.cancel()
        iosMotion?.cancel()
        resize.disconnect()
        footer.removeAttribute("data-native-keyboard-animating")
        spacer.remove()
      }
    }
    const cancel = () => {
      layout.cancel()
      restoreComposer?.()
      document.body.classList.remove("native-keyboard-animating")
    }
    cancelMotion = cancel
    void layout.finished.then(
      () => {
        if (cancelMotion === cancel) {
          cancel()
          cancelMotion = undefined
        }
      },
      () => {}
    )
  }
  document.addEventListener("pointerdown", focus, true)
  document.addEventListener("focusin", focus, true)
  selectOwner(document.activeElement)
  window.addEventListener(NATIVE_KEYBOARD_MOTION_EVENT, apply)
  apply()
  return () => {
    window.removeEventListener(NATIVE_KEYBOARD_MOTION_EVENT, apply)
    document.removeEventListener("pointerdown", focus, true)
    document.removeEventListener("focusin", focus, true)
    if (ownsAndroidKeyboard) void setAndroidKeyboardMotionEnabled(false)
    releaseGeometry()
  }
}
