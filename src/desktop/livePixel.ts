import { watchDevice } from "@/components/pixel3d/calm"
import { figureWish } from "@/components/pixel3d/figure"
import { hasGraphicsCard } from "@/components/pixel3d/graphicsCard"
import {
  openStudio,
  type PixelSeat,
  seatPixel,
} from "@/components/pixel3d/studio"

/**
 * The app's 3D Pixel for the floating Live window, which is a plain page
 * outside the app. scripts/desktop/build-live-pixel.mjs bundles it to
 * desktop/runtime/src/live/client/pixel-3d.js.
 *
 * Resolves to undefined when this Mac can't draw Pixels well in 3D.
 */
export async function openLivePixel(
  canvas: HTMLCanvasElement,
  look: Parameters<typeof figureWish>[0],
  onGraphics: (usable: boolean) => void
) {
  if (!hasGraphicsCard() || !(await openStudio(onGraphics))) return undefined
  watchDevice()
  const place = (next: typeof look) => {
    const { wish, left, top } = figureWish(next)
    Object.assign(canvas.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${wish.width}px`,
      height: `${wish.height}px`,
    })
    return wish
  }
  const seat = seatPixel(canvas, place(look))
  if (!seat) return undefined
  seat.show(true)
  return {
    set: (next: typeof look) => seat.set(place(next)),
    play: (motion: Parameters<PixelSeat["play"]>[0]) => seat.play(motion),
    leave: () => seat.leave(),
  }
}
