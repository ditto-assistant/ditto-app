import * as THREE from "three"
import { type Frame, frame, hold, mixFrames, reach, wave } from "./frames"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * Every Pixel has a few favourite ways to stand or sit, picked by its seed, so
 * no two neighbours look alike. Now and then it does something small, and once
 * in a while it changes position. In between it holds perfectly still.
 */
export type Move = {
  seconds: number
  /** Starts and ends at the pose it is done from. */
  at: (t: number, pose: Frame) => Partial<Frame>
}
export type Stance = {
  id: string
  label: string
  mood: string
  pose: Partial<Frame>
  /** Something small that suits this position. */
  move: Move
}

const { smoothstep } = THREE.MathUtils

/** A paw planted on the hip, elbow out to the side. */
const HIP = {
  ...reach(66, 20, 4, [0.2, -0.25, -1]),
  from: 40,
  root: 90,
  bow: 9,
}
/** A paw tucked behind the head, elbow out. */
const BEHIND = {
  ...reach(92, 76, 1, [0, 0.35, -1]),
  from: 46,
  root: 88,
  bow: 9,
}
/** A paw up against the cheek. */
const CHEEK = { ...reach(40, 30, 13, [0.4, 1, 0.1]), from: 20, root: 70 }

export const STANCES: Stance[] = [
  {
    id: "hips",
    label: "Hands on hips",
    mood: "happy",
    pose: { lh: HIP, rh: HIP, turn: 8, squash: -0.02, nod: -4 },
    // Puffs itself up, then settles.
    move: {
      seconds: 2.4,
      at: (t, p) => {
        const up = hold(t, 0.2, 0.7, 1.3, 1.9)
        return { squash: p.squash - 0.05 * up, nod: p.nod - 5 * up }
      },
    },
  },
  {
    id: "hip",
    label: "One hand on hip",
    mood: "smirk",
    pose: { rh: HIP, turn: 10, lean: -8, fr: 5, la: -40 },
    // Taps a foot.
    move: {
      seconds: 2.6,
      at: (t, p) => {
        const on = hold(t, 0.2, 0.4, 2.1, 2.4)
        return { fr: p.fr + 5 * on * Math.max(0, wave(t - 0.2, 0.6)) }
      },
    },
  },
  {
    id: "scratch",
    label: "Hand behind head",
    mood: "bashful",
    pose: { rh: { ...BEHIND, bow: 5 }, turn: -4, lean: 4, x: -3, la: -62 },
    // A quick scratch.
    move: {
      seconds: 1.8,
      at: (t, p) => ({
        rh: {
          ...p.rh,
          y: p.rh.y + 3 * wave(t, 0.36) * hold(t, 0.1, 0.3, 1.4, 1.7),
        },
      }),
    },
  },
  {
    id: "lounge",
    label: "Both hands behind head",
    mood: "cozy",
    pose: { lh: BEHIND, rh: BEHIND, nod: -9, turn: 6 },
    // Leans back a bit more, and in again.
    move: {
      seconds: 3,
      at: (t, p) => ({
        nod: p.nod - 7 * hold(t, 0.2, 1, 1.8, 2.8),
        lean: 2 * wave(t, 3),
      }),
    },
  },
  {
    id: "balance",
    label: "Arms out, off balance",
    mood: "smirk",
    pose: {
      x: 4,
      turn: 8,
      lean: -6,
      fr: 8,
      la: -18,
      ra: -4,
      lf: 0.05,
      rf: 0.05,
    },
    // Wobbles, and catches itself.
    move: {
      seconds: 2.4,
      at: (t, p) => {
        const s = wave(t, 0.8) * hold(t, 0, 0.3, 1.2, 2.3)
        return { lean: p.lean + 3 * s, la: p.la - 14 * s, ra: p.ra + 14 * s }
      },
    },
  },
  {
    id: "sit",
    label: "Sitting, propped on one arm",
    mood: "happy",
    pose: {
      x: 5,
      sit: 1,
      lean: -10,
      turn: 14,
      la: -38,
      lf: -0.1,
      ra: -62,
      fr: 4,
    },
    // Swings its feet.
    move: {
      seconds: 3,
      at: (t, p) => {
        const s = wave(t, 1) * hold(t, 0, 0.3, 2.7, 3)
        return {
          fl: 6 * Math.max(0, s),
          fr: p.fr * (1 - Math.abs(s)) + 6 * Math.max(0, -s),
        }
      },
    },
  },
  {
    id: "recline",
    label: "Sitting back",
    mood: "cozy",
    pose: {
      x: -1,
      sit: 1,
      nod: -12,
      turn: -8,
      la: -30,
      ra: -30,
      lf: -0.1,
      rf: -0.1,
    },
    // Rolls its head from one side to the other.
    move: {
      seconds: 3.4,
      at: (t, p) => ({
        lean: 5 * wave(t, 3.4),
        nod: p.nod - 3 * hold(t, 0.2, 0.8, 2.4, 3.2),
      }),
    },
  },
  {
    id: "daydream",
    label: "Daydreaming",
    mood: "admire",
    pose: { sit: 1, lh: CHEEK, rh: CHEEK, turn: 4, lean: 6, nod: 2 },
    // Tips its head the other way.
    move: {
      seconds: 3,
      at: (t, p) => ({ lean: p.lean - 12 * hold(t, 0.2, 0.9, 1.9, 2.7) }),
    },
  },
]
const byId = (id: string) => STANCES.find((s) => s.id === id)!

/** Small things any Pixel does, wherever it is. */
export const HABITS: { id: string; label: string; mood: string; move: Move }[] =
  [
    {
      id: "look",
      label: "Looks around",
      mood: "curious",
      move: {
        seconds: 4.4,
        at: (t, p) => ({
          turn:
            p.turn +
            22 * hold(t, 0.2, 0.7, 1.6, 2.1) -
            24 * hold(t, 2.1, 2.6, 3.5, 4.1),
        }),
      },
    },
    {
      id: "stretch",
      label: "Has a stretch",
      mood: "sleepy",
      move: {
        seconds: 3,
        at: (t, p) => {
          const up = hold(t, 0.3, 1, 2, 2.6)
          const drop = hold(t, 2.4, 2.55, 2.6, 2.9)
          return {
            la: p.la + (46 - p.la) * up,
            ra: p.ra + (46 - p.ra) * up,
            lh: { ...p.lh, w: p.lh.w * (1 - up) },
            rh: { ...p.rh, w: p.rh.w * (1 - up) },
            squash: p.squash - 0.05 * up + 0.05 * drop,
            nod: p.nod - 5 * up,
          }
        },
      },
    },
  ]

/** Which position each seed prefers, sitting and standing mixed. */
const ORDER = [
  "hips",
  "sit",
  "scratch",
  "daydream",
  "balance",
  "recline",
  "hip",
  "lounge",
].map(byId)

/** Seconds it takes to change position. */
const CHANGE = 0.8

export type AtEase = {
  frame: Frame
  mood: string
  /** The same whenever Pixel is in this position and still. */
  key: string | undefined
  /** Seconds until something moves again, 0 while it does. */
  next: number
}

/** The same moment seen in a mirror. */
const flip = (f: Frame): Frame => ({
  ...f,
  x: -f.x,
  turn: -f.turn,
  lean: -f.lean,
  la: f.ra,
  ra: f.la,
  lf: f.rf,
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

/**
 * Pixel at `now`. `spell` is how long it keeps a position; it does one small
 * thing halfway through. A `spell` of Infinity holds one position for good.
 */
export function atEase(now: number, seed: number, spell: number): AtEase {
  const mix = scramble(Math.round(seed * 10))
  const pick = (n: number) => {
    const stance = ORDER[(mix + n * 3) % ORDER.length]
    // Each position faces one way or the other.
    const side = scramble(mix + n) % 2 ? flip : (f: Frame) => f
    const pose = frame(stance.pose)
    return {
      stance,
      side,
      pose,
      rest: side(pose),
      key: `${stance.id}${side === flip ? "-flipped" : ""}`,
    }
  }
  if (spell === Infinity) {
    const { rest, stance, key } = pick(0)
    return { frame: rest, mood: stance.mood, key, next: Infinity }
  }
  // Everyone keeps their own time, so a list never moves together.
  const clock = now + ((mix % 1009) / 1009) * spell * ORDER.length
  const n = Math.floor(clock / spell)
  const t = clock - n * spell
  const { stance, side, pose, rest, key } = pick(n)
  if (t < CHANGE && n > 0) {
    const k = smoothstep(t, 0, CHANGE)
    const from = pick(n - 1)
    const f = mixFrames(from.rest, rest, k)
    // A little dip on the way makes it a movement rather than a slide.
    f.squash += 0.07 * Math.sin(Math.PI * k)
    return {
      frame: f,
      mood: k < 0.5 ? from.stance.mood : stance.mood,
      key: undefined,
      next: 0,
    }
  }
  const half = spell / 2
  const habit = n % 3 < 2 ? undefined : HABITS[(mix + n) % HABITS.length]
  const move = habit?.move ?? stance.move
  if (t >= half && t < half + move.seconds)
    return {
      frame: side({ ...pose, ...move.at(t - half, pose) }),
      mood: habit?.mood ?? stance.mood,
      key: undefined,
      next: 0,
    }
  return {
    frame: rest,
    mood: stance.mood,
    key,
    next: t < half ? half - t : spell - t,
  }
}
