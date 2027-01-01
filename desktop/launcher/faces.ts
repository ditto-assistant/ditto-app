/**
 * Cutting the round picture of each bot or person out of a picture of the
 * app's window. Pure. The cut-outs stay on this Mac: they go to the bar and,
 * sealed, to the launcher's saved lists.
 */
import type { Frame } from "./messageField"

/** Four bytes a pixel, in any order. */
export interface Bitmap {
  data: Uint8Array
  width: number
  height: number
}

/** How far a channel may be from the background and still be part of it. */
const SAME = 10
/** In points. Smaller is a dot or an icon, not a face. */
const SMALLEST = 20

/**
 * The biggest thing in `area` that stands out from what is behind it, on a
 * square with nothing behind it. Null when nothing there looks like a face.
 */
export function cutOut(
  { data, width, height }: Bitmap,
  area: Frame,
  scale: number
): Bitmap | null {
  const left = Math.max(0, Math.round(area.x * scale))
  const top = Math.max(0, Math.round(area.y * scale))
  const w = Math.min(width, Math.round((area.x + area.w) * scale)) - left
  const h = Math.min(height, Math.round((area.y + area.h) * scale)) - top
  if (w < SMALLEST * scale || h < SMALLEST * scale) return null
  const at = (x: number, y: number) => ((top + y) * width + left + x) * 4

  // What is behind it is the color most of the edge has.
  const edge = new Map<number, number>()
  const count = (x: number, y: number) => {
    const from = at(x, y)
    const color = (data[from] << 16) | (data[from + 1] << 8) | data[from + 2]
    edge.set(color, (edge.get(color) ?? 0) + 1)
  }
  for (let x = 0; x < w; x++) [0, h - 1].forEach((y) => count(x, y))
  for (let y = 0; y < h; y++) [0, w - 1].forEach((x) => count(x, y))
  const [[behind]] = [...edge].sort((a, b) => b[1] - a[1])
  const isBehind = (x: number, y: number) => {
    const from = at(x, y)
    return (
      Math.abs(data[from] - (behind >> 16)) <= SAME &&
      Math.abs(data[from + 1] - ((behind >> 8) & 255)) <= SAME &&
      Math.abs(data[from + 2] - (behind & 255)) <= SAME
    )
  }

  // Background is only what connects to the edge, so a hole stays filled.
  const OUTSIDE = 1
  const parts = new Int32Array(w * h)
  const spread = (
    start: number,
    mark: number,
    takes: (i: number) => boolean
  ) => {
    const queue = [start]
    parts[start] = mark
    const box = { x0: w, y0: h, x1: -1, y1: -1, size: 0 }
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % w
      const y = (i - x) / w
      box.x0 = Math.min(box.x0, x)
      box.y0 = Math.min(box.y0, y)
      box.x1 = Math.max(box.x1, x)
      box.y1 = Math.max(box.y1, y)
      box.size++
      for (const next of [
        x > 0 ? i - 1 : -1,
        x < w - 1 ? i + 1 : -1,
        y > 0 ? i - w : -1,
        y < h - 1 ? i + w : -1,
      ])
        if (next >= 0 && !parts[next] && takes(next)) {
          parts[next] = mark
          queue.push(next)
        }
    }
    return box
  }
  const plain = (i: number) => isBehind(i % w, Math.floor(i / w))
  for (let i = 0; i < w * h; i++) {
    const x = i % w
    const onEdge = x === 0 || x === w - 1 || i < w || i >= w * (h - 1)
    if (onEdge && !parts[i] && plain(i)) spread(i, OUTSIDE, plain)
  }
  let mark = OUTSIDE
  let face: (ReturnType<typeof spread> & { mark: number }) | null = null
  for (let i = 0; i < w * h; i++) {
    if (parts[i]) continue
    const box = spread(i, ++mark, () => true)
    if (!face || box.size > face.size) face = { ...box, mark }
  }
  if (!face) return null
  const wide = face.x1 - face.x0 + 1
  const tall = face.y1 - face.y0 + 1
  const side = Math.max(wide, tall)
  if (
    Math.min(wide, tall) < SMALLEST * scale ||
    side > Math.min(wide, tall) * 1.5
  )
    return null
  const out = new Uint8Array(side * side * 4)
  const shiftX = Math.floor((side - wide) / 2)
  const shiftY = Math.floor((side - tall) / 2)
  for (let y = 0; y < tall; y++)
    for (let x = 0; x < wide; x++) {
      if (parts[(face.y0 + y) * w + face.x0 + x] !== face.mark) continue
      const from = at(face.x0 + x, face.y0 + y)
      const to = ((y + shiftY) * side + x + shiftX) * 4
      out.set(data.subarray(from, from + 3), to)
      out[to + 3] = 255
    }
  // A cloud is wider than it is tall, and was never a circle.
  if (Math.min(wide, tall) > side * 0.95) mend(out, side)
  return { data: out, width: side, height: side }
}

/**
 * A badge drawn over a round picture leaves a bite in its edge. What is on the
 * other side of the picture fills it.
 */
function mend(face: Uint8Array, side: number) {
  const middle = (side - 1) / 2
  const holes: number[] = []
  let inside = 0
  let outside = 0
  for (let i = 0; i < side * side; i++) {
    const x = (i % side) - middle
    const y = Math.floor(i / side) - middle
    const far = Math.hypot(x, y)
    const there = face[i * 4 + 3] > 0
    if (far > middle + 1) outside += there ? 1 : 0
    else if (far < middle - 1) {
      inside++
      if (!there) holes.push(i)
    }
  }
  // Only a circle with one small piece missing is sure to have been round.
  if (holes.length > inside * 0.2 || outside > inside * 0.01) return
  for (const i of holes) {
    const across = (i - (i % side) + (side - 1 - (i % side))) * 4
    if (face[across + 3]) face.copyWithin(i * 4, across, across + 4)
  }
}

const DISC = 64

/**
 * A disc of the color most of `area` has, for a face that can't be cut out
 * whole. Null when nothing there has a color of its own.
 */
export function colorDisc(
  { data, width, height }: Bitmap,
  area: Frame,
  scale: number
): Bitmap | null {
  const colors = new Map<number, { size: number; from: number }>()
  let total = 0
  const right = Math.min(width, (area.x + area.w) * scale)
  const bottom = Math.min(height, (area.y + area.h) * scale)
  for (let y = Math.max(0, Math.round(area.y * scale)); y < bottom; y++)
    for (let x = Math.max(0, Math.round(area.x * scale)); x < right; x++) {
      total++
      const from = (y * width + x) * 4
      const [a, b, c] = data.subarray(from, from + 3)
      // Greys are the window, its text or its shadows.
      if (Math.max(a, b, c) - Math.min(a, b, c) < 40) continue
      const near = ((a >> 4) << 8) | ((b >> 4) << 4) | (c >> 4)
      const seen = colors.get(near)
      if (seen) seen.size++
      else colors.set(near, { size: 1, from })
    }
  const [most] = [...colors.values()].sort((a, b) => b.size - a.size)
  // A dot for an unread message is far smaller.
  if (!most || most.size < total * 0.08) return null
  const out = new Uint8Array(DISC * DISC * 4)
  const middle = (DISC - 1) / 2
  for (let i = 0; i < DISC * DISC; i++) {
    const x = (i % DISC) - middle
    const y = Math.floor(i / DISC) - middle
    if (x * x + y * y > middle * middle) continue
    out.set(data.subarray(most.from, most.from + 3), i * 4)
    out[i * 4 + 3] = 255
  }
  return { data: out, width: DISC, height: DISC }
}
