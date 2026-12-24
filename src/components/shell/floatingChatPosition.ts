/**
 * Position of the floating chat window that the shell shows over a
 * fullscreen artifact or browser (FB-151).
 *
 * The window is laid out at its default spot (bottom right) and moved by an
 * offset from there. The offset is clamped so the window stays on screen, and
 * it is remembered across surfaces and reloads.
 */

export type FloatingOffset = { x: number; y: number }

export type FloatingRect = {
  left: number
  top: number
  right: number
  bottom: number
}

export const FLOATING_CHAT_OFFSET_KEY = "ditto:floating-chat-offset"

/** Gap kept between the window and the edges of the screen. */
export const FLOATING_CHAT_MARGIN = 8

/** Pointer travel before a press on the header counts as a drag. */
export const FLOATING_CHAT_DRAG_THRESHOLD = 4

/** Keyboard step for moving the window; Shift moves further. */
export const FLOATING_CHAT_KEY_STEP = 24
export const FLOATING_CHAT_KEY_STEP_LARGE = 96

export const ZERO_OFFSET: FloatingOffset = { x: 0, y: 0 }

const clampAxis = (
  value: number,
  baseStart: number,
  baseEnd: number,
  boundStart: number,
  boundEnd: number,
  margin: number
) => {
  // The default spot (offset 0) is always allowed, even when it sits closer
  // to an edge than the margin or the window is larger than the screen; a
  // drag can only be stopped from going further off screen.
  const min = Math.min(0, boundStart + margin - baseStart)
  const max = Math.max(0, boundEnd - margin - baseEnd)
  return Math.min(max, Math.max(min, value))
}

/**
 * Clamp an offset so the window, laid out at `base` (its rect with no offset),
 * stays inside `bounds` with `margin` to spare.
 */
export const clampFloatingOffset = (
  offset: FloatingOffset,
  base: FloatingRect,
  bounds: FloatingRect,
  margin = FLOATING_CHAT_MARGIN
): FloatingOffset => ({
  x: Math.round(
    clampAxis(
      offset.x,
      base.left,
      base.right,
      bounds.left,
      bounds.right,
      margin
    )
  ),
  y: Math.round(
    clampAxis(
      offset.y,
      base.top,
      base.bottom,
      bounds.top,
      bounds.bottom,
      margin
    )
  ),
})

/** The offset a keyboard arrow press asks for, or null for other keys. */
export const keyboardFloatingOffset = (
  offset: FloatingOffset,
  key: string,
  large: boolean
): FloatingOffset | null => {
  const step = large ? FLOATING_CHAT_KEY_STEP_LARGE : FLOATING_CHAT_KEY_STEP
  switch (key) {
    case "ArrowLeft":
      return { x: offset.x - step, y: offset.y }
    case "ArrowRight":
      return { x: offset.x + step, y: offset.y }
    case "ArrowUp":
      return { x: offset.x, y: offset.y - step }
    case "ArrowDown":
      return { x: offset.x, y: offset.y + step }
    case "Home":
      return ZERO_OFFSET
    default:
      return null
  }
}

export const parseFloatingOffset = (
  raw: string | null | undefined
): FloatingOffset => {
  if (!raw) return ZERO_OFFSET
  try {
    const value: unknown = JSON.parse(raw)
    if (
      value &&
      typeof value === "object" &&
      "x" in value &&
      "y" in value &&
      typeof value.x === "number" &&
      typeof value.y === "number" &&
      Number.isFinite(value.x) &&
      Number.isFinite(value.y)
    ) {
      return { x: Math.round(value.x), y: Math.round(value.y) }
    }
  } catch {
    // Ignore a corrupt value; the window returns to its default spot.
  }
  return ZERO_OFFSET
}

const storage = (): Storage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage
  } catch {
    return null
  }
}

export const loadFloatingOffset = (): FloatingOffset =>
  parseFloatingOffset(storage()?.getItem(FLOATING_CHAT_OFFSET_KEY))

export const saveFloatingOffset = (offset: FloatingOffset) => {
  const store = storage()
  if (!store) return
  try {
    if (offset.x === 0 && offset.y === 0) {
      store.removeItem(FLOATING_CHAT_OFFSET_KEY)
    } else {
      store.setItem(FLOATING_CHAT_OFFSET_KEY, JSON.stringify(offset))
    }
  } catch {
    // Storage can be full or blocked; the position just isn't remembered.
  }
}

/** True once a press has travelled far enough to be a drag, not a click. */
export const passedDragThreshold = (dx: number, dy: number) =>
  Math.hypot(dx, dy) >= FLOATING_CHAT_DRAG_THRESHOLD
