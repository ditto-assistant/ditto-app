import { createMemo } from "solid-js"
import {
  type ChatEmoteMood,
  COMPANION_HEAD_SHAPES,
} from "@/components/chat/pixelEngine"
import type { PixelShape } from "@/components/shell/PixelAvatar"
import { figureWish } from "./figure"
import Pixel3D from "./Pixel3D"
import type { PixelSeat } from "./studio"
import "./PixelFigure.css"

/**
 * Pixel standing free, laid over companion artwork `width` pixels wide so that
 * drawn effects (tears, hearts, a thought cloud) still land on its face. Its
 * parent must be positioned, with the artwork at its top left.
 */
export default function PixelFigure(props: {
  shape: PixelShape
  color: string
  mood: ChatEmoteMood
  width: number
  yaw?: number
  pitch?: number
  visible: boolean
  onSeat?: (seat: PixelSeat | undefined) => void
}) {
  const figure = createMemo(() =>
    figureWish({
      path: COMPANION_HEAD_SHAPES[props.shape].outer,
      color: props.color,
      mood: props.mood,
      width: props.width,
      yaw: props.yaw,
      pitch: props.pitch,
    })
  )
  return (
    <div
      class="pixel-figure"
      style={{ left: `${figure().left}px`, top: `${figure().top}px` }}
    >
      <Pixel3D
        wish={figure().wish}
        visible={props.visible}
        onSeat={props.onSeat}
      />
    </div>
  )
}
