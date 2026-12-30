import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { join } from "node:path"
import type { SpotlightConflict } from "./model"

/** Opens Keyboard settings, where Spotlight's shortcut is turned off. */
export const KEYBOARD_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.Keyboard-Settings.extension"

/**
 * Whether "Show Spotlight search" (symbolic hot key 64) still owns Command +
 * Space. macOS leaves the entry out until it is first changed, and then it is
 * on with its default keys.
 */
export function spotlightConflict(json: string | null): SpotlightConflict {
  if (json === null) return "command-space"
  try {
    const entry = JSON.parse(json) as {
      enabled?: unknown
      value?: { parameters?: unknown }
    }
    if (entry.enabled === false || entry.enabled === 0) return "none"
    const keys = entry.value?.parameters
    // [character, key code 49 = Space, modifier mask 1<<20 = Command]
    if (Array.isArray(keys) && (keys[1] !== 49 || keys[2] !== 1 << 20))
      return "none"
    return "command-space"
  } catch {
    return "command-space"
  }
}

export function readSpotlightConflict(): Promise<SpotlightConflict> {
  const plist = join(
    homedir(),
    "Library/Preferences/com.apple.symbolichotkeys.plist"
  )
  return new Promise((resolve) => {
    execFile(
      "/usr/bin/plutil",
      ["-extract", "AppleSymbolicHotKeys.64", "json", "-o", "-", plist],
      { timeout: 3000 },
      (error, stdout) => resolve(spotlightConflict(error ? null : stdout))
    )
  })
}
