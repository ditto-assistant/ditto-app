import {
  computePixelRenderVals,
  type PixelRenderVals,
} from "@/components/chat/pixelEngine"
import type { ChatEmoteMood } from "@/lib/chatEmote"

const faces = new Map<string, PixelRenderVals>()

/** An eye going round and round, from its middle out. */
const swirl = (x: number, y: number) =>
  Array.from({ length: 34 }, (_, i) => {
    const [a, r] = [i * 0.42, 0.6 + i * 0.21]
    const at = [x + r * Math.cos(a), y + r * Math.sin(a)]
    return `${i ? "L" : "M"}${at.map((v) => v.toFixed(1)).join(" ")}`
  }).join("")

const small = (mouthStroke: string) => ({ mouthStroke, mouthFill: "" })
/** What a face does that no mood has. The rest of it stays as it is. */
const TWISTS = {
  chewLeft: small("M52.5 69.4q4.5 3 11-.6"),
  chewRight: small("M56.5 68.8q6.5 3.6 11 .6"),
  flat: small("M55 69.5h10"),
  pursed: small("M58.4 70a1.6 1.4 0 1 0 3.2 0a1.6 1.4 0 1 0 -3.2 0"),
  /** Eyes squeezed shut and cheeks full of air. */
  puffed: {
    ...small("M56.5 70.5q3.5-3 7 0M45 64.5q-4 5 0 10M75 64.5q4 5 0 10"),
    brows: "M38 43q8 .5 14 4M82 43q-8 .5 -14 4",
    eyesFill: "",
    eyesStroke: "M41 50l10.5 5l-10.5 5M79 50l-10.5 5l10.5 5",
    bags: "",
  },
  dizzy: {
    ...small("M50 72q2.5-3 5 0t5 0t5 0t5 0"),
    eyesFill: "",
    eyesStroke: swirl(46, 55) + swirl(74, 55),
    bags: "",
  },
}
export type Twist = keyof typeof TWISTS

/** Pixel's drawn face for a mood, facing straight ahead. */
export function faceFor(mood: string, twist?: Twist): PixelRenderVals {
  const key = twist ? `${mood}|${twist}` : mood
  let v = faces.get(key)
  if (!v && twist) {
    const own = faceFor(mood)
    v = { ...own, f: { ...own.f, ...TWISTS[twist] } }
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
