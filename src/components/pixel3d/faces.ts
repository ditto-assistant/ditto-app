import {
  computePixelRenderVals,
  type PixelRenderVals,
} from "@/components/chat/pixelEngine"
import type { ChatEmoteMood } from "@/lib/chatEmote"

const faces = new Map<string, PixelRenderVals>()

/** Pixel's drawn face for a mood, facing straight ahead. */
export function faceFor(mood: string) {
  let v = faces.get(mood)
  if (!v) {
    v = computePixelRenderVals({
      uid: "pixel-3d",
      mood: mood as ChatEmoteMood,
      tint: "#fff",
      yaw: 0,
      pitch: 0,
      size: 240,
      animPhaseSeconds: 0,
    })
    faces.set(mood, v)
  }
  return v
}
