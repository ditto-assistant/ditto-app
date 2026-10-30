import { Capacitor } from "@capacitor/core"
import { Haptics, ImpactStyle } from "@capacitor/haptics"

/**
 * Haptic feedback.
 *
 * Two layers, because the platforms genuinely differ:
 *
 * 1. `navigator.vibrate` — the duration-based web patterns this app has always
 *    used. Present on Android (browser and WebView), absent on every iOS
 *    browser AND inside the iOS WKWebView that the Capacitor shell runs in.
 * 2. `@capacitor/haptics` for the Capacitor shells, addressed by MEANING rather
 *    than by milliseconds, because that is the only thing iOS exposes: the
 *    system taptic engine is driven by impact/selection/notification styles,
 *    not by a duration.
 *
 * Everything here is silent where the channel does not exist. A device with no
 * vibration motor, a browser without the API, a user on desktop — all no-ops,
 * never a throw and never a visible difference.
 */

/**
 * Haptic feedback intensity presets
 */
export enum HapticPattern {
  Light = 10,
  Medium = 15,
  Heavy = 20,
  Success = 25,
  Error = 30,
  Warning = 35,
}

/**
 * Complex vibration patterns for special interactions
 */
export const VibrationPatterns = {
  Success: [10, 20], // Short double-pulse for success
  Error: [20, 30, 40], // Escalating triple-pulse for errors
  Warning: [15, 50, 15], // Warning pattern
  Complete: [10, 20, 10, 20], // Task completion pattern
  Notification: [5, 30, 10], // Notification arrival
}

/**
 * Standalone function to trigger haptic feedback without using the hook
 * Useful for event handlers where hooks can't be used directly
 *
 * @param pattern - Vibration pattern or duration in ms
 * @return void
 */
export function triggerHaptic(pattern: HapticPattern | number | number[]) {
  if (typeof navigator !== "undefined" && navigator.vibrate) {
    navigator.vibrate(pattern)
  }
}

// ---------------------------------------------------------------------------
// Gesture feedback (meaning, not milliseconds)
// ---------------------------------------------------------------------------

/**
 * A gesture that asks for feedback by what it MEANS.
 *
 * Named this way because the native APIs are: iOS has no "vibrate for 15ms",
 * it has "this was a selection" and "this was a medium impact". Mapping our
 * intent once, here, is what lets the same call site feel right on a phone and
 * cost nothing on a laptop.
 */
export type HapticGesture =
  | "menu-open"
  | "reaction-added"
  | "reaction-removed"
  | "selection"

/** The slice of `@capacitor/haptics` this module drives. */
type NativeHapticsPlugin = Pick<
  typeof Haptics,
  "impact" | "selectionStart" | "selectionChanged" | "selectionEnd"
>

/**
 * The native Haptics plugin, or null off-device.
 *
 * Imported, not read off `window.Capacitor.Plugins`: that global is only
 * populated by `registerPlugin()`, which runs when `@capacitor/haptics` is
 * imported, so a global-only read stays null on a real phone even with the
 * plugin installed. On the web the import is harmless — `isNativePlatform()`
 * is false and the plugin's own web shim (which would also vibrate, with
 * different durations) is never called.
 */
function nativeHaptics(): NativeHapticsPlugin | null {
  if (!Capacitor.isNativePlatform()) return null
  if (!Capacitor.isPluginAvailable("Haptics")) return null
  return Haptics
}

/**
 * Whether ANY haptic channel exists on this device.
 *
 * Exported so a caller can tell "we chose not to buzz" apart from "there is
 * nothing here to buzz with" — the two look identical from the outside, and
 * only one of them is a bug.
 */
export function hapticsAvailable(): boolean {
  if (nativeHaptics()) return true
  return (
    typeof navigator !== "undefined" && typeof navigator.vibrate === "function"
  )
}

/**
 * Fire a native call without letting a rejected promise escape. The bridge
 * resolves before the taptic engine runs, so a rejection here means the
 * plugin refused the call, not that the buzz was skipped.
 */
function fire(call: () => Promise<void>) {
  call().catch(() => {})
}

/** The native call for a gesture. Returns false when it could not play it. */
function playNativeGesture(
  plugin: NativeHapticsPlugin,
  gesture: HapticGesture
): boolean {
  try {
    switch (gesture) {
      case "menu-open":
        fire(() => plugin.impact({ style: ImpactStyle.Medium }))
        return true
      case "reaction-added":
        fire(() => plugin.impact({ style: ImpactStyle.Light }))
        return true
      case "reaction-removed":
      case "selection":
        // `selectionChanged()` is a silent no-op on BOTH native platforms
        // unless `selectionStart()` ran first (iOS has no generator yet,
        // Android checks a started flag), so a bare call would report true
        // and play nothing. The bridge delivers calls in order, so the three
        // make one selection tick.
        fire(() => plugin.selectionStart())
        fire(() => plugin.selectionChanged())
        fire(() => plugin.selectionEnd())
        return true
    }
  } catch {
    // A native bridge that throws synchronously (a shell that registered the
    // name without the method) must never break the gesture that asked for it.
    return false
  }
}

/** The web fallback duration for a gesture. */
const WEB_GESTURE_PATTERN: Record<HapticGesture, HapticPattern> = {
  "menu-open": HapticPattern.Medium,
  "reaction-added": HapticPattern.Light,
  "reaction-removed": HapticPattern.Light,
  selection: HapticPattern.Light,
}

/**
 * Feedback for one gesture: native where a native engine exists, the web
 * vibration pattern otherwise, and silence where neither does.
 *
 * Returns whether anything was actually played, so a caller that wants to
 * report honestly can. Most callers ignore it.
 *
 * On the native path `true` means "handed to an available native engine", not
 * "the motor ran": it stays synchronous because gesture handlers call it
 * inline, and awaiting would not prove more: the iOS plugin resolves before it
 * queues the haptic on the main thread, and Android resolves once the vibrator
 * request is submitted. A later bridge rejection is swallowed by `fire()` and
 * cannot change this return value.
 */
export function triggerGestureHaptic(gesture: HapticGesture): boolean {
  const plugin = nativeHaptics()
  if (plugin && playNativeGesture(plugin, gesture)) return true
  if (typeof navigator === "undefined" || !navigator.vibrate) return false
  // `vibrate()` returns false when the request is REFUSED — no motor, or the
  // sticky-user-activation rule on a page the user has not interacted with
  // yet. This function is documented as reporting whether anything actually
  // played, and it exists so a caller can tell "we chose not to buzz" from
  // "there was nothing to buzz with"; swallowing the refusal made it answer a
  // confident true on a device that stayed silent.
  return navigator.vibrate(WEB_GESTURE_PATTERN[gesture]) !== false
}
