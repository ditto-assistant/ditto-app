/* Desktop sidebar width -----------------------------------------------------
   The left panel is a grid track on `.v2-product-shell`, so resizing it is a
   matter of writing one custom property. Keeping the arithmetic here (rather
   than inline in the pointer handlers) means the clamping rules are unit
   tested and the shell only owns the gesture. */

export const V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY =
  "ditto.v2.desktopSidebarWidth"

/** Includes the 56px icon rail, leaving 288px for chat names and controls. */
export const V2_DESKTOP_SIDEBAR_DEFAULT_WIDTH = 344
/** Compact navigation and an explicitly resized chat sidebar can stay narrow. */
export const V2_DESKTOP_SIDEBAR_MIN_WIDTH = 288
export const V2_DESKTOP_SIDEBAR_MAX_WIDTH = 800
export const V2_DESKTOP_SIDEBAR_KEYBOARD_STEP = 16
export const V2_DESKTOP_SIDEBAR_KEYBOARD_COARSE_STEP = 64

/** The chat stage stays usable no matter how wide the viewport lets the panel go. */
const V2_DESKTOP_STAGE_MIN_WIDTH = 480

export function desktopSidebarMaxWidth(viewportWidth: number): number {
  const roomForStage = viewportWidth - V2_DESKTOP_STAGE_MIN_WIDTH
  return Math.max(
    V2_DESKTOP_SIDEBAR_MIN_WIDTH,
    Math.min(V2_DESKTOP_SIDEBAR_MAX_WIDTH, roomForStage)
  )
}

export function clampDesktopSidebarWidth(
  width: number,
  viewportWidth: number
): number {
  if (!Number.isFinite(width)) return V2_DESKTOP_SIDEBAR_MIN_WIDTH
  return Math.round(
    Math.min(
      desktopSidebarMaxWidth(viewportWidth),
      Math.max(V2_DESKTOP_SIDEBAR_MIN_WIDTH, width)
    )
  )
}

export function loadDesktopSidebarWidth(): number | null {
  if (typeof window === "undefined") return null
  try {
    const stored = window.localStorage.getItem(
      V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY
    )
    if (stored === null) return null
    const width = Number.parseFloat(stored)
    return Number.isFinite(width) ? width : null
  } catch {
    return null
  }
}

export function persistDesktopSidebarWidth(width: number | null): void {
  try {
    if (width === null) {
      window.localStorage.removeItem(V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY)
      return
    }
    window.localStorage.setItem(
      V2_DESKTOP_SIDEBAR_WIDTH_STORAGE_KEY,
      String(Math.round(width))
    )
  } catch {
    // A blocked localStorage only makes the preference session-scoped.
  }
}
