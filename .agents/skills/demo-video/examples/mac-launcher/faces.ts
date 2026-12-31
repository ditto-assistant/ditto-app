/** Draws the made-up agents' faces with the app's own 3D Pixels. */
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import { openStudio, picturePixel } from "@/components/pixel3d/studio"

const LOOKS = {
  ditto: ["round", "#44D7DF", 12],
  inbox: ["bear", "#9B7DF2", 30],
  travel: ["bunny", "#EEBA43", 47],
  research: ["sprout", "#41D484", 61],
} as const

const shapes = COMPANION_HEAD_SHAPES as Record<string, { outer: string }>
const first = Object.values(shapes)[0]!
export const faces = (async () => {
  if (!(await openStudio())) throw new Error("no WebGL to draw the faces with")
  const out: Record<string, string> = {}
  for (const [id, [shape, color, seed]] of Object.entries(LOOKS))
    out[id] =
      picturePixel({
        path: (shapes[shape] ?? first).outer,
        color,
        outfit: "none",
        width: 28,
        height: 28,
        mood: "happy",
        seed,
      }) ?? ""
  return { faces: out, shapes: Object.keys(shapes) }
})()
Object.assign(window, { faces })
