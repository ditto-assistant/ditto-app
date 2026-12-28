import { type Frame, frame } from "./frames"

/** Arms hanging loosely at the sides. */
const LOOSE = { la: -42, ra: -42, lf: 0.15, rf: 0.15, lb: -38, rb: -38 }

/** How Pixel stands when there is nothing to do. */
export const STANCES: Partial<Frame>[] = [
  { ...LOOSE, turn: 5 },
  { ...LOOSE, shift: 4, lean: -3, fl: 1.5, turn: -6 },
]

/** The same moment seen in a mirror. */
const flip = (f: Frame): Frame => ({
  ...f,
  x: -f.x,
  turn: -f.turn,
  gx: -f.gx,
  lean: -f.lean,
  shift: -f.shift,
  la: f.ra,
  ra: f.la,
  lf: f.rf,
  lb: f.rb,
  rb: f.lb,
  rf: f.lf,
  fl: f.fr,
  fr: f.fl,
  lh: f.rh,
  rh: f.lh,
})

/** Any whole number to another that looks unrelated. */
function scramble(n: number) {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** One position for good. Different seeds give a list of Pixels a good mix. */
export function atEase(seed: number): Frame {
  const mix = scramble(Math.round(seed * 10))
  const pose = frame(STANCES[mix % STANCES.length])
  return scramble(mix) % 2 ? flip(pose) : pose
}
