import type { JSX } from "@solidjs/web"
import { createContext, createSignal, Show, useContext } from "solid-js"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import { createOnScreen } from "@/components/shell/PaperAvatar"
import {
  PIXEL_PALETTES,
  type PixelColor,
  type PixelShape,
} from "@/components/shell/PixelAvatar"
import type { PixelActivity } from "./activityFor"
import { pixelIsFlat } from "./pixelState"
import Pixel3D from "./Pixel3D"
import "./PixelTyping.css"

type Look = { color: PixelColor; shape: PixelShape }

/**
 * How the agent a chat belongs to looks, or another agent by its id, so its
 * Pixel is that same agent. Anywhere else it is Ditto's own Pixel.
 */
export const TypingPixelLookContext = createContext<(agentId?: string) => Look>(
  () => ({ color: "tide", shape: "round" })
)

/** The size Pixel's props are designed to be read at. */
const FULL = 40
/** For one-line rows, where a full-size Pixel would push the text apart. */
const INLINE = 30

/**
 * The typing indicator: a tiny Pixel doing what Ditto is doing. Decorative;
 * the row it sits in says the same in words. `children` are the dots it falls
 * back to where 3D isn't available.
 */
export default function PixelTyping(props: {
  activity?: PixelActivity
  inline?: boolean
  look?: Look
  children: JSX.Element
}) {
  const [root, setRoot] = createSignal<HTMLSpanElement>()
  const visible = createOnScreen(root)
  const chatLook = useContext(TypingPixelLookContext)
  const look = () => props.look ?? chatLook()
  const size = () => (props.inline ? INLINE : FULL)
  return (
    <Show when={!pixelIsFlat()} fallback={props.children}>
      <span
        ref={setRoot}
        class="pixel-typing"
        data-testid="pixel-typing"
        data-activity={props.activity ?? "thinking"}
        data-inline={props.inline ? "" : undefined}
        aria-hidden="true"
      >
        <Pixel3D
          wish={{
            path: COMPANION_HEAD_SHAPES[look().shape].outer,
            color: PIXEL_PALETTES[look().color].compactTop,
            width: size(),
            height: size(),
            mood: "happy",
            activity: props.activity ?? "thinking",
          }}
          visible={visible()}
        />
      </span>
    </Show>
  )
}
