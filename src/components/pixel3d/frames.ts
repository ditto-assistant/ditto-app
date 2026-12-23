import * as THREE from "three"
import type { Reach } from "./model"

/** One moment of a performance. Angles in degrees, lengths in model units. */
export type Frame = {
  /** A step to the side, to make room for something. */
  x: number
  turn: number
  nod: number
  /** Where the eyes look: how far the face slides across and down. */
  gx: number
  gy: number
  lean: number
  /** The body's weight, moved sideways over planted feet. */
  shift: number
  jump: number
  squash: number
  sit: number
  /** Arm elevation and forward reach when a hand has nowhere to be. */
  la: number
  lf: number
  ra: number
  rf: number
  /** Elbows: how far each forearm folds up, in degrees. */
  lb: number
  rb: number
  /** Foot lifts. */
  fl: number
  fr: number
  lh: Reach
  rh: Reach
}

const { smoothstep, lerp } = THREE.MathUtils
export const wave = (t: number, seconds: number, shift = 0) =>
  Math.sin(((t + shift) / seconds) * 2 * Math.PI)
/** Rises over a–b, holds, falls over c–d. */
export const hold = (t: number, a: number, b: number, c: number, d: number) =>
  smoothstep(t, a, b) - smoothstep(t, c, d)

export const reach = (
  phi: number,
  y: number,
  out: number,
  aim: Reach["aim"] = [0.35, 0.8, 0.3],
  w = 1
): Reach => ({ w, phi, y, out, aim })
/** A paw held up close in front, its arm tucked underneath. */
export const paw = (phi: number, y: number, w = 1): Reach => ({
  w,
  phi,
  y,
  out: 11,
  aim: [0.45, 1, 0.1],
  from: Math.max(9, y - 9),
  root: phi + 30,
})
const IDLE_HAND: Reach = reach(50, 30, 6, [0.35, 0.8, 0.3], 0)

const REST: Frame = {
  x: 0,
  turn: 0,
  nod: 0,
  gx: 0,
  gy: 0,
  lean: 0,
  shift: 0,
  jump: 0,
  squash: 0,
  sit: 0,
  la: -55,
  lf: 0.12,
  ra: -55,
  rf: 0.12,
  lb: 0,
  rb: 0,
  fl: 0,
  fr: 0,
  lh: IDLE_HAND,
  rh: IDLE_HAND,
}

export const frame = (part: Partial<Frame>): Frame => ({ ...REST, ...part })

const RAD = Math.PI / 180
/** Roughly where the hands, feet, head and eyes are, in model units. */
function places(f: Frame): number[][] {
  const head = f.shift + 90 * Math.sin(f.lean * RAD)
  const top = f.jump - 90 * f.squash
  const hand = (upper: number, forward: number, elbow: number) => {
    const a = upper * RAD
    const b = (upper + elbow) * RAD
    return [
      f.shift + 15 * (Math.cos(a) + Math.cos(b)),
      f.jump + 15 * (Math.sin(a) + Math.sin(b)),
      15 * forward,
    ]
  }
  return [
    hand(f.la, f.lf, f.lb),
    hand(f.ra, f.rf, f.rb),
    [f.x + head, top, f.nod],
    [40 * Math.sin(f.turn * RAD) + f.gx, f.gy, f.sit],
    [f.jump + f.fl, f.jump + f.fr],
  ]
}
/** How far the part of Pixel that moved most is from where it was. */
export function travel(a: Frame, b: Frame) {
  const from = places(a)
  return Math.max(
    ...places(b).map((to, i) => Math.hypot(...to.map((v, k) => v - from[i][k])))
  )
}

/** Optional values blend when both poses set them, and switch midway if not. */
const blend = (a: number | undefined, b: number | undefined, k: number) =>
  a !== undefined && b !== undefined ? lerp(a, b, k) : k < 0.5 ? a : b

/** Blends two moments, so changing activity never snaps. */
export function mixFrames(a: Frame, b: Frame, k: number): Frame {
  const out = { ...b }
  for (const key of Object.keys(REST) as (keyof Frame)[]) {
    if (key === "lh" || key === "rh") {
      const p = a[key]
      const q = b[key]
      // A hand with nowhere to be takes the other pose's place as it lets go.
      const from = p.w > 0 ? p : q
      const to = q.w > 0 ? q : p
      out[key] = {
        w: lerp(p.w, q.w, k),
        phi: lerp(from.phi, to.phi, k),
        y: lerp(from.y, to.y, k),
        out: lerp(from.out, to.out, k),
        aim: from.aim.map((v, i) => lerp(v, to.aim[i], k)) as Reach["aim"],
        from: blend(from.from, to.from, k),
        root: blend(from.root, to.root, k),
        bow: lerp(from.bow ?? 0, to.bow ?? 0, k),
      }
    } else out[key] = lerp(a[key], b[key], k)
  }
  return out
}
