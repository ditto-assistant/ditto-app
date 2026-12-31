import type { ChatEmoteMood } from "@/components/chat/pixelEngine"
import type { PixelWish } from "./studio"

/** The companion artwork is 124 units wide, with Pixel's middle at 60. */
const ARTWORK = { width: 124, middle: 60, ground: 104 }
/** Extra picture around the artwork, as shares of its width. */
const ROOM = { side: 0.25, above: 0.3, below: 0.06 }

/**
 * How Pixel stands over companion artwork `width` pixels wide, so that drawn
 * effects still land on its face. `left` and `top` are where the picture goes,
 * from the artwork's top left.
 */
export function figureWish(look: {
  /** Head outline, from COMPANION_HEAD_SHAPES. */
  path: string
  color: string
  mood: ChatEmoteMood
  width: number
  yaw?: number
  pitch?: number
}): { wish: PixelWish; left: number; top: number } {
  const { width } = look
  const scale = width / ARTWORK.width
  const side = width * ROOM.side
  const above = width * ROOM.above
  const ground = above + ARTWORK.ground * scale
  return {
    left: -side,
    top: -above,
    wish: {
      path: look.path,
      color: look.color,
      mood: look.mood,
      width: Math.round(width + side * 2),
      height: Math.round(ground + width * ROOM.below),
      figure: {
        scale,
        x: side + ARTWORK.middle * scale,
        ground,
        yaw: look.yaw ?? 0,
        pitch: look.pitch ?? 0,
      },
    },
  }
}
