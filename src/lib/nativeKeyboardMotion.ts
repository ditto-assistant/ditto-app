import { isAndroidRenderingStabilityEnabled } from "./androidRenderingStability"
import { ANDROID_VIEWPORT_WIDTH_RESET_PX } from "./androidViewportKeyboard"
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
  let sizedShell: HTMLElement | null = null
  let previousHeight = ""
  let appliedHeight = ""
  const restoreShell = () => {
    if (sizedShell && sizedShell.style.height === appliedHeight)
      sizedShell.style.height = previousHeight
    sizedShell = null
  }
  let ownsAndroidKeyboard = false
  let ownsGeometry = false
  let ownsIOSGeometry = false
  let appliedViewportWidth = 0
  const releaseGeometry = () => {
    cancelMotion?.()
    cancelMotion = undefined
    appliedViewportWidth = 0
    if (!ownsGeometry) return
    ownsGeometry = false
    iosPaddingTracker = undefined
    document.body.classList.remove("native-keyboard-motion", "kb-open")
    if (android) restoreShell()
    else {
      document.documentElement.style.removeProperty("--native-keyboard-height")
      document.documentElement.style.removeProperty("--keyboard-height")
    }
    if (ownsIOSGeometry) {
      ownsIOSGeometry = false
      document.body.classList.remove("ios-keyboard-open")
      document.documentElement.style.removeProperty("--ios-keyboard-height")
    }
  }
  const releaseAndroidOwnership = () => {
    if (!ownsAndroidKeyboard) return
    ownsAndroidKeyboard = false
    releaseGeometry()
    delete window.__dittoKeyboardMotion
    void setAndroidKeyboardMotionEnabled(false)
  }
  const selectOwner = (target: EventTarget | null) => {
    if (!android || !(target instanceof Element)) return
    const editable = target.closest(
      "textarea,input,select,[contenteditable='true']"
    )
    if (!editable) {
      if (
        isAndroidRenderingStabilityEnabled() &&
        ownsAndroidKeyboard &&
        !document.querySelector(
          ".mobile-command-region:not(.is-composer-hidden)"
        )
      ) {
        releaseAndroidOwnership()
      }
      return
    }
    const composer = !!editable.closest(".mobile-command-region")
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
  const handleAndroidViewportShift = (orientationChanged = false) => {
    if (!android || !isAndroidRenderingStabilityEnabled() || !ownsGeometry)
      return
    const viewport = window.visualViewport
    const currentWidth = viewport
      ? viewport.width * viewport.scale
      : window.innerWidth
    const widthShifted =
      appliedViewportWidth > 0 &&
      currentWidth > 0 &&
      Math.abs(currentWidth - appliedViewportWidth) >
        ANDROID_VIEWPORT_WIDTH_RESET_PX
    if (orientationChanged || widthShifted) {
      releaseAndroidOwnership()
    }
  }
  const onOrientationChange = () => handleAndroidViewportShift(true)
  const onVisualViewportResize = () => handleAndroidViewportShift(false)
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
      ? document.querySelector<HTMLElement>(".mobile-command-region")
      : null
    const iosPadding = iosFooter
      ? parseFloat(getComputedStyle(iosFooter).paddingBottom)
      : 0
    cancelMotion?.()
    cancelMotion = undefined
    const viewport = window.visualViewport
    const viewportWidth = viewport
      ? viewport.width * viewport.scale
      : window.innerWidth
    const scale = viewportWidth / motion.width
    const heights = motion.heights.map((height) => height * scale)
    const end = heights[heights.length - 1]
    const keyboardHeight = Math.max(0, motion.height * scale - end)
    const open = keyboardHeight > 150
    const root = document.documentElement
    ownsGeometry = true
    appliedViewportWidth = viewportWidth
    document.body.classList.add("native-keyboard-motion")
    document.body.classList.toggle("kb-open", open)
    const shell = document.querySelector<HTMLElement>(".product-shell")
    // On Android only the shell needs the height. Inherited root variables
    // invalidate styles down the whole transcript on every keyboard change.
    if (android) {
      if (shell !== sizedShell) {
        restoreShell()
        sizedShell = shell
        previousHeight = shell?.style.height ?? ""
      }
      if (shell) {
        shell.style.height = `${end}px`
        appliedHeight = shell.style.height
      }
    } else {
      root.style.setProperty("--native-keyboard-height", `${end}px`)
      root.style.setProperty("--keyboard-height", `${keyboardHeight}px`)
    }
    if (document.body.classList.contains("platform-ios")) {
      ownsIOSGeometry = true
      document.body.classList.toggle("ios-keyboard-open", open)
      root.style.setProperty("--ios-keyboard-height", `${keyboardHeight}px`)
    }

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
    const footer = shell.querySelector<HTMLElement>(".mobile-command-region")
    const moveFooter =
      footer && window.matchMedia("(max-width: 1023px)").matches
    // Android already commits the target height directly on the shell.
    // Reflowing the entire transcript on every IME frame competes with typing.
    // Let the composited footer track the IME and own completion instead.
    const layout =
      android && moveFooter
        ? undefined
        : shell.animate(
            heights.map((height) => ({ height: `${height}px` })),
            options
          )
    // currentTime alone starts playback on a later browser frame. Absolute
    // startTime preserves the native clock even if bridge delivery is delayed.
    if (layout) layout.startTime = startTime
    let timeline = layout
    let restoreComposer: (() => void) | undefined
    if (moveFooter) {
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
      timeline ??= moving
      restoreComposer = () => {
        moving.cancel()
        iosMotion?.cancel()
        resize.disconnect()
        footer.removeAttribute("data-native-keyboard-animating")
        spacer.remove()
      }
    }
    const cancel = () => {
      layout?.cancel()
      restoreComposer?.()
      document.body.classList.remove("native-keyboard-animating")
    }
    cancelMotion = cancel
    void timeline?.finished.then(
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
  if (android) {
    window.addEventListener("orientationchange", onOrientationChange)
    window.visualViewport?.addEventListener("resize", onVisualViewportResize)
  }
  apply()
  return () => {
    window.removeEventListener(NATIVE_KEYBOARD_MOTION_EVENT, apply)
    if (android) {
      window.removeEventListener("orientationchange", onOrientationChange)
      window.visualViewport?.removeEventListener(
        "resize",
        onVisualViewportResize
      )
    }
    document.removeEventListener("pointerdown", focus, true)
    document.removeEventListener("focusin", focus, true)
    if (ownsAndroidKeyboard) void setAndroidKeyboardMotionEnabled(false)
    releaseGeometry()
  }
}
