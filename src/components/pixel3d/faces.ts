import {
  computePixelRenderVals,
  type PixelRenderVals,
} from "@/components/chat/pixelEngine"
import type { ChatEmoteMood } from "@/lib/chatEmote"

const faces = new Map<string, PixelRenderVals>()

/** Small mouths for things that no mood does. */
const MOUTHS = {
  chewLeft: "M52.5 69.4q4.5 3 11-.6",
  chewRight: "M56.5 68.8q6.5 3.6 11 .6",
  flat: "M55 69.5h10",
  pursed: "M58.4 70a1.6 1.4 0 1 0 3.2 0a1.6 1.4 0 1 0 -3.2 0",
}
export type Mouth = keyof typeof MOUTHS

/** Pixel's drawn face for a mood, facing straight ahead. */
export function faceFor(mood: string, mouth?: Mouth): PixelRenderVals {
  const key = mouth ? `${mood}|${mouth}` : mood
  let v = faces.get(key)
  if (!v && mouth) {
    const own = faceFor(mood)
    v = { ...own, f: { ...own.f, mouthStroke: MOUTHS[mouth], mouthFill: "" } }
    faces.set(key, v)
  }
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
