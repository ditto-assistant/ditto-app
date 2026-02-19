import { getPlatformInfo, PlatformInfo } from "@/lib/platform"

/**
 * Returns static platform info for the current session.
 * Platform characteristics don't change at runtime, so this is
 * a plain accessor (no reactive signals needed).
 *
 * Wraps the singleton `getPlatformInfo()` from `@/lib/platform`
 * and follows the hooks naming convention used across the app.
 *
 * Usage:
 *   const platform = usePlatform()
 *   if (platform.isMobile) { ... }
 */
export function usePlatform(): PlatformInfo {
  return getPlatformInfo()
}
