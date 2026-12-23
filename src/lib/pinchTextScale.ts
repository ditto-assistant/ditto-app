/**
 * Pinch-to-resize-text.
 *
 * Native browser zoom is disabled app-wide (`user-scalable=no` in the viewport
 * meta), so a pinch would otherwise do nothing. This turns that gesture into a
 * text-size change instead — the whole UI reflows at the new size rather than
 * magnifying a fixed-width page, the way Google Messages resizes a thread.
 *
 * Because native zoom is off, this gesture and the Settings slider it shares a
 * value with are the entirety of our WCAG 1.4.4 (Resize Text) story. That is
 * why the scale reaches 200%, why the slider exists at all (a gesture is not
 * keyboard operable), and why both write the same `textScale` in the
 * appearance model rather than keeping separate state.
 *
 * Elements that own a pinch of their own — the fullscreen image viewer — opt
 * out with `data-native-pinch`, so magnifying a photo does not also resize
 * every label in the app.
 */
import {
  clampTextScale,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  TEXT_SCALE_STEP,
} from "@/lib/appearance"

/** Marks a subtree that handles its own pinch gesture. */
export const NATIVE_PINCH_ATTR = "data-native-pinch"

export function touchDistance(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}

/**
 * The scale a pinch lands on, given the scale it started from and how far the
 * fingers have spread. Linear in finger distance, which is what makes the text
 * appear to track the gesture rather than accelerate away from it.
 */
export function pinchScale(startScale: number, ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return clampTextScale(startScale)
  return clampTextScale(startScale * ratio)
}

/**
 * Settle onto the same stops the Settings slider offers, so a gesture and the
 * slider can't disagree by a fraction of a percent about the same size.
 */
export function quantizeTextScale(scale: number): number {
  const steps = Math.round(clampTextScale(scale) / TEXT_SCALE_STEP)
  return clampTextScale(Number((steps * TEXT_SCALE_STEP).toFixed(4)))
}

/** Whole-percent label for the live readout and the slider. */
export function textScalePercent(scale: number): number {
  return Math.round(clampTextScale(scale) * 100)
}

export interface PinchTextScaleOptions {
  /** Current committed scale, read when a gesture begins. */
  getScale: () => number
  /** Called continuously during the gesture (already clamped). */
  onPreview: (scale: number) => void
  /** Called once when the fingers lift, with the quantized final scale. */
  onCommit: (scale: number) => void
}

/**
 * Attach the gesture to a root (normally `document`). Returns a disposer.
 *
 * Only a two-finger gesture counts, so ordinary one-finger scrolling and
 * long-press selection are untouched. The listener is non-passive purely so a
 * genuine two-finger pinch can be `preventDefault`ed; every other touch path
 * returns before that.
 */
export function attachPinchTextScale(
  target: Document | HTMLElement,
  options: PinchTextScaleOptions
): () => void {
  let startDistance = 0
  let startScale = 1
  let active = false
  let latest = 1

  const isOptedOut = (event: TouchEvent): boolean => {
    const node = event.target
    return (
      node instanceof Element && node.closest(`[${NATIVE_PINCH_ATTR}]`) !== null
    )
  }

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length !== 2 || isOptedOut(event)) {
      active = false
      return
    }
    startDistance = touchDistance(event.touches[0], event.touches[1])
    if (startDistance <= 0) return
    startScale = clampTextScale(options.getScale())
    latest = startScale
    active = true
  }

  const onTouchMove = (event: TouchEvent) => {
    if (!active || event.touches.length !== 2) return
    const distance = touchDistance(event.touches[0], event.touches[1])
    if (distance <= 0) return
    // Stop the browser treating this as a scroll/selection drag mid-pinch.
    event.preventDefault()
    latest = pinchScale(startScale, distance / startDistance)
    options.onPreview(latest)
  }

  const end = () => {
    if (!active) return
    active = false
    options.onCommit(quantizeTextScale(latest))
  }

  const onTouchEnd = (event: TouchEvent) => {
    if (event.touches.length < 2) end()
  }

  target.addEventListener("touchstart", onTouchStart as EventListener, {
    passive: true,
  })
  target.addEventListener("touchmove", onTouchMove as EventListener, {
    passive: false,
  })
  target.addEventListener("touchend", onTouchEnd as EventListener, {
    passive: true,
  })
  target.addEventListener("touchcancel", onTouchEnd as EventListener, {
    passive: true,
  })

  return () => {
    target.removeEventListener("touchstart", onTouchStart as EventListener)
    target.removeEventListener("touchmove", onTouchMove as EventListener)
    target.removeEventListener("touchend", onTouchEnd as EventListener)
    target.removeEventListener("touchcancel", onTouchEnd as EventListener)
  }
}

export { TEXT_SCALE_MAX, TEXT_SCALE_MIN, TEXT_SCALE_STEP }
