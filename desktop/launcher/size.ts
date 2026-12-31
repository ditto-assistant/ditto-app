/** How big the launcher is, and how it grows to show a whole prompt. */

export interface Size {
  width: number
  height: number
}
export interface Bounds extends Size {
  x: number
  y: number
}

export const LAUNCHER_SIZE: Size = { width: 720, height: 460 }
/** Lines much longer than this are hard to follow back to the left. */
const WIDE = 960
/** One line of text in the field, and each line after it. */
const LINE = 26
export const FIELD_HEIGHT = 36
const linesHigh = (lines: number) => FIELD_HEIGHT + (lines - 1) * LINE
/** The gap kept to the edges of the screen. */
const MARGIN = 16
/** A heading and three rows stay in sight under the longest prompt. */
const MIN_LIST = 176
export const GROW_MS = 240

/**
 * Wide past six lines, and back only under five, so editing at the edge does
 * not make the bar jump. `height` is the prompt's at the usual width.
 */
export const fitWidth = (height: number, wide: boolean, room: Size): number =>
  height > linesHigh(wide ? 4 : 6)
    ? Math.max(LAUNCHER_SIZE.width, Math.min(WIDE, room.width - 2 * MARGIN))
    : LAUNCHER_SIZE.width

/**
 * The bar grows by what the prompt and `extras` (files, a quoted message) take,
 * so the list keeps its height. Only on a full screen does the list give way,
 * and only then does the prompt scroll. `chrome` is everything but those.
 */
export function fitHeight(
  { text, extras, chrome }: { text: number; extras: number; chrome: number },
  atLeast: number,
  room: Size
): { height: number; text: number; list: number } {
  const usual = LAUNCHER_SIZE.height - FIELD_HEIGHT - chrome
  const height = Math.max(
    LAUNCHER_SIZE.height,
    Math.min(
      Math.max(atLeast, text + extras + chrome + usual),
      room.height - 2 * MARGIN
    )
  )
  const free = height - extras - chrome
  const shown = Math.max(FIELD_HEIGHT, Math.min(text, free - MIN_LIST))
  return { height, text: shown, list: Math.max(0, free - shown) }
}

/** Where the top middle of the launcher sits. */
export interface Anchor {
  x: number
  y: number
}

export const defaultAnchor = (area: Bounds): Anchor => ({
  x: area.x + area.width / 2,
  y: area.y + Math.max(0, (area.height - LAUNCHER_SIZE.height) * 0.3),
})

/** Keeps a side on the screen, but never pulls back one the person moved off. */
function within(
  at: number,
  length: number,
  home: { at: number; length: number },
  screen: { at: number; length: number }
): number {
  const low = Math.min(screen.at + MARGIN, home.at)
  const end = Math.max(
    screen.at + screen.length - MARGIN,
    home.at + home.length
  )
  return Math.round(Math.max(low, Math.min(at, end - length)))
}

/** Grows down and to both sides, and up only where the screen ends. */
export function boundsAt(anchor: Anchor, size: Size, area: Bounds): Bounds {
  const { width, height } = LAUNCHER_SIZE
  return {
    ...size,
    x: within(
      anchor.x - size.width / 2,
      size.width,
      { at: anchor.x - width / 2, length: width },
      { at: area.x, length: area.width }
    ),
    y: within(
      anchor.y,
      size.height,
      { at: anchor.y, length: height },
      { at: area.y, length: area.height }
    ),
  }
}

/** Fast away and soft to a stop. */
export function boundsBetween(from: Bounds, to: Bounds, ms: number): Bounds {
  const left = 1 - Math.min(1, Math.max(0, ms / GROW_MS))
  const done = 1 - left ** 4
  const at = (key: keyof Bounds) =>
    Math.round(from[key] + (to[key] - from[key]) * done)
  return { x: at("x"), y: at("y"), width: at("width"), height: at("height") }
}

export const sameBounds = (a: Bounds, b: Bounds): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** What the panel asks for, or null when it is not a size. */
export function parseSize(width: unknown, height: unknown): Size | null {
  const ok = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0
  if (!ok(width) || !ok(height)) return null
  return {
    width: Math.max(LAUNCHER_SIZE.width, Math.round(width)),
    height: Math.max(LAUNCHER_SIZE.height, Math.round(height)),
  }
}
