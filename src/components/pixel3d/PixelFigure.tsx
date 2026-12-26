import {
  type ChatEmoteMood,
  COMPANION_HEAD_SHAPES,
} from "@/components/chat/pixelEngine"
import type { PixelShape } from "@/components/shell/PixelAvatar"
import Pixel3D from "./Pixel3D"
import type { PixelSeat } from "./studio"
import "./PixelFigure.css"

/** The companion artwork is 124 units wide, with Pixel's middle at 60. */
const ARTWORK = { width: 124, middle: 60, ground: 104 }
/** Extra picture around the artwork, as shares of its width. */
const ROOM = { side: 0.25, above: 0.3, below: 0.06 }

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
  const scale = () => props.width / ARTWORK.width
  const left = () => props.width * ROOM.side
  const top = () => props.width * ROOM.above
  return (
    <div
      class="pixel-figure"
      style={{ left: `${-left()}px`, top: `${-top()}px` }}
    >
      <Pixel3D
        wish={{
          path: COMPANION_HEAD_SHAPES[props.shape].outer,
          color: props.color,
          mood: props.mood,
          width: Math.round(props.width + left() * 2),
          height: Math.round(
            top() + ARTWORK.ground * scale() + props.width * ROOM.below
          ),
          figure: {
            scale: scale(),
            x: left() + ARTWORK.middle * scale(),
            ground: top() + ARTWORK.ground * scale(),
            yaw: props.yaw ?? 0,
            pitch: props.pitch ?? 0,
          },
        }}
        visible={props.visible}
        onSeat={props.onSeat}
      />
    </div>
  )
}
