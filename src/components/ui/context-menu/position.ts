import type { ContextMenuPoint } from "./types"

export type MenuSize = {
  width: number
  height: number
}

export type ViewportSize = {
  width: number
  height: number
}

/**
 * Computes a viewport-clamped top-left coordinate for a context menu opened at
 * `point`. Defaults to extending down-right from the pointer, flips to the
 * opposite side when overflowing an edge, and clamps within `[margin, max]`
 * so the menu never clips off-screen even in narrow viewports.
 */
export function clampContextMenuPosition(
  point: ContextMenuPoint,
  menu: MenuSize,
  viewport: ViewportSize,
  margin = 8
): ContextMenuPoint {
  const maxX = Math.max(margin, viewport.width - menu.width - margin)
  const maxY = Math.max(margin, viewport.height - menu.height - margin)

  let x = point.x
  if (x + menu.width + margin > viewport.width) {
    x = point.x - menu.width
  }
  x = Math.min(Math.max(x, margin), maxX)

  let y = point.y
  if (y + menu.height + margin > viewport.height) {
    y = point.y - menu.height
  }
  y = Math.min(Math.max(y, margin), maxY)

  return { x: Math.round(x), y: Math.round(y) }
}
