import { createEffect, Show } from "solid-js"
import { pixelIsFlat, pixelStudio, wantPixel3D } from "./pixel3d"
import type { PixelSeat, PixelWish } from "./studio"

/**
 * The 3D Pixel. Decorative: whoever shows it names it.
 *
 * Renders nothing where 3D isn't available, so pair it with a flat fallback
 * shown while `pixelIsFlat()`.
 */
export default function Pixel3D(props: {
  wish: PixelWish
  /** Off-screen Pixels hold still. */
  visible: boolean
  class?: string
  /** Handed over once Pixel is up, for one-off movements. */
  onSeat?: (seat: PixelSeat | undefined) => void
}) {
  let canvas!: HTMLCanvasElement
  let seat: PixelSeat | undefined
  wantPixel3D()

  return (
    <Show when={!pixelIsFlat()}>
      <Canvas />
    </Show>
  )

  function Canvas() {
    createEffect(pixelStudio, (studio) => {
      if (!studio) return
      seat = studio.seatPixel(canvas, props.wish)
      seat?.show(props.visible)
      props.onSeat?.(seat)
      return () => {
        seat?.leave()
        seat = undefined
        props.onSeat?.(undefined)
      }
    })
    createEffect(
      () => props.wish,
      (wish) => seat?.set(wish)
    )
    createEffect(
      () => props.visible,
      (visible) => seat?.show(visible)
    )
    return (
      <canvas
        ref={(el) => (canvas = el)}
        class={["pixel-3d", props.class]}
        style={{
          display: "block",
          width: `${props.wish.width}px`,
          height: `${props.wish.height}px`,
        }}
        aria-hidden="true"
      />
    )
  }
}
