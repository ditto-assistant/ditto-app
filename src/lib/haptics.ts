/**
 * Haptic feedback.
 *
 * Two layers, because the platforms genuinely differ:
 *
 * 1. `navigator.vibrate` — the duration-based web patterns this app has always
 *    used. Present on Android (browser and WebView), absent on every iOS
 *    browser AND inside the iOS WKWebView that the Capacitor shell runs in.
 * 2. A NATIVE bridge for the Capacitor shells, addressed by MEANING rather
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

interface NativeHapticsPlugin {
  impact?: (options: { style: "LIGHT" | "MEDIUM" | "HEAVY" }) => unknown
  notification?: (options: { type: "SUCCESS" | "WARNING" | "ERROR" }) => unknown
  selectionStart?: () => unknown
  selectionChanged?: () => unknown
  selectionEnd?: () => unknown
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean
  isPluginAvailable?: (name: string) => boolean
  Plugins?: { Haptics?: NativeHapticsPlugin }
}

function capacitorGlobal(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null
  return (window as { Capacitor?: CapacitorGlobal }).Capacitor ?? null
}

/**
 * The native Haptics plugin, or null.
 *
 * Read off the Capacitor global rather than `import`ed on purpose:
 * `@capacitor/haptics` is NOT a dependency of this app today, and importing a
 * package that is not installed does not build. Read this way the web/PWA
 * builds are unaffected, and a native build that later adds the plugin lights
 * this path up without touching a single call site.
 *
 * Until that plugin is added to the iOS/Android projects this returns null on
 * a real device too — which is why `hapticsAvailable()` exists and why no
 * caller may claim a device buzzed.
 */
function nativeHaptics(): NativeHapticsPlugin | null {
  const global = capacitorGlobal()
  if (!global?.isNativePlatform?.()) return null
  if (global.isPluginAvailable && !global.isPluginAvailable("Haptics")) {
    return null
  }
  return global.Plugins?.Haptics ?? null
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

/** The native call for a gesture. Returns false when it could not play it. */
function playNativeGesture(
  plugin: NativeHapticsPlugin,
  gesture: HapticGesture
): boolean {
  try {
    switch (gesture) {
      case "menu-open":
        if (!plugin.impact) return false
        void plugin.impact({ style: "MEDIUM" })
        return true
      case "reaction-added":
        if (!plugin.impact) return false
        void plugin.impact({ style: "LIGHT" })
        return true
      case "reaction-removed":
      case "selection":
        if (plugin.selectionChanged) {
          void plugin.selectionChanged()
          return true
        }
        if (!plugin.impact) return false
        void plugin.impact({ style: "LIGHT" })
        return true
    }
  } catch {
    // A native bridge that rejects (permission, an older plugin, a shell that
    // registered the name without the method) must never break the gesture
    // that asked for it.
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
