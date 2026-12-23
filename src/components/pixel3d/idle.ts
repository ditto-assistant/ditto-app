import * as THREE from "three"
import { type Frame, frame, hold, mixFrames, reach, wave } from "./frames"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * Every Pixel has its own favourite ways to stand or sit, picked by its seed,
 * so neighbours rarely look alike. It is never frozen: each position is a loop
 * of small movements, and every so often it takes up another one.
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
    // Puffs itself up, then rolls its shoulders.
    move: {
      seconds: 2.8,
      at: (t, p) => {
        const up = hold(t, 0.1, 0.5, 0.9, 1.3)
        return {
          squash: p.squash - 0.08 * up,
          nod: p.nod - 7 * up,
          lean: 7 * wave(t - 1.2, 1.6) * hold(t, 1.2, 1.3, 2.7, 2.8),
        }
      },
    },
  },
  {
    id: "hip",
    label: "One hand on hip",
    mood: "smirk",
    pose: { rh: HIP, turn: 10, lean: -8, fr: 5, la: -40 },
    // Taps a foot, and the rest of it bounces along.
    move: {
      seconds: 2.6,
      at: (t, p) => {
        const beat = Math.max(0, wave(t, 0.65)) * hold(t, 0, 0.1, 2.4, 2.6)
        return {
          fr: p.fr + 9 * beat,
          lean: p.lean - 4 * beat,
          squash: 0.05 * beat,
        }
      },
    },
  },
  {
    id: "scratch",
    label: "Hand behind head",
    mood: "bashful",
    pose: { rh: { ...BEHIND, bow: 5 }, turn: -4, lean: 4, x: -3, la: -62 },
    // A good scratch.
    move: {
      seconds: 2.2,
      at: (t, p) => {
        const s = wave(t, 0.44) * hold(t, 0, 0.2, 1.9, 2.2)
        return {
          rh: { ...p.rh, y: p.rh.y + 6 * s },
          lean: p.lean + 3 * hold(t, 0, 0.4, 1.7, 2.2) + 1.5 * s,
        }
      },
    },
  },
  {
    id: "lounge",
    label: "Both hands behind head",
    mood: "cozy",
    pose: { lh: BEHIND, rh: BEHIND, nod: -9, turn: 6 },
    // Sways, leaning right back.
    move: {
      seconds: 3.2,
      at: (t, p) => ({
        nod: p.nod - 6 * hold(t, 0.2, 0.8, 2.2, 3),
        lean: 8 * wave(t, 3.2),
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
    // Wobbles from side to side, and catches itself.
    move: {
      seconds: 2.6,
      at: (t, p) => {
        const s = wave(t, 0.87) * hold(t, 0, 0.3, 1.8, 2.6)
        return { lean: p.lean + 5 * s, la: p.la - 24 * s, ra: p.ra + 24 * s }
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
          fl: 13 * Math.max(0, s),
          fr: p.fr * (1 - Math.abs(s)) + 13 * Math.max(0, -s),
          lean: p.lean + 4 * s,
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
    // Rolls from one side to the other, kicking its feet.
    move: {
      seconds: 3.4,
      at: (t, p) => {
        const s = wave(t, 1.7) * hold(t, 0, 0.3, 3.1, 3.4)
        return {
          lean: 8 * s,
          nod: p.nod - 3 * hold(t, 0.2, 0.8, 2.4, 3.2),
          fl: 9 * Math.max(0, s),
          fr: 9 * Math.max(0, -s),
        }
      },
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
      at: (t, p) => ({
        lean: p.lean - 15 * hold(t, 0.1, 0.7, 1.7, 2.4),
        turn: p.turn - 12 * hold(t, 0.1, 0.7, 1.7, 2.4),
      }),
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
    {
      id: "hop",
      label: "Little hop",
      mood: "happy",
      move: {
        seconds: 1.5,
        at: (t, p) => {
          const air = Math.max(0, Math.min(1, (t - 0.35) / 0.5))
          const up = 4 * air * (1 - air) * (1 - p.sit)
          const dip = hold(t, 0, 0.25, 0.3, 0.45)
          const land = hold(t, 0.82, 0.92, 0.95, 1.4)
          return {
            jump: 9 * up,
            squash: p.squash + 0.08 * dip - 0.05 * up + 0.09 * land,
          }
        },
      },
    },
    {
      id: "bop",
      label: "Bops along",
      mood: "content",
      move: {
        seconds: 3.6,
        at: (t, p) => {
          const on = hold(t, 0, 0.3, 3.3, 3.6)
          const s = wave(t, 1.2) * on
          return {
            lean: p.lean + 6 * s,
            nod: p.nod + 3 * on * Math.abs(wave(t, 1.2)),
            fl: p.fl + 4 * Math.max(0, s),
            fr: p.fr + 4 * Math.max(0, -s),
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
/** Seconds between one small movement and the next. */
const GAP = 0.4

export type AtEase = { frame: Frame; mood: string }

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

/** The `n`th position that a Pixel takes up. */
function spellOf(mix: number, n: number) {
  const stance = ORDER[(mix + n * 3) % ORDER.length]
  // Each position faces one way or the other.
  const side = scramble(mix + n) % 2 ? flip : (f: Frame) => f
  const pose = frame(stance.pose)
  const habit = HABITS[(mix + n) % HABITS.length]
  // Its own movement twice, then something else, over and over.
  const loop = [stance, stance, habit]
  const length = loop.reduce((sum, { move }) => sum + move.seconds + GAP, 0)
  return {
    rest: { frame: side(pose), mood: stance.mood },
    at(t: number): AtEase {
      let p = t % length
      for (const { move, mood } of loop) {
        if (p < move.seconds)
          return { frame: side({ ...pose, ...move.at(p, pose) }), mood }
        p -= move.seconds + GAP
        if (p < 0) break
      }
      return this.rest
    },
  }
}

const mixOf = (seed: number) => scramble(Math.round(seed * 10))

/** Pixel at `now`, changing position every `spell` seconds. */
export function atEase(now: number, seed: number, spell: number): AtEase {
  const mix = mixOf(seed)
  // Everyone keeps their own time, so a list never moves together.
  const clock = now + ((mix % 1009) / 1009) * spell * ORDER.length
  const n = Math.floor(clock / spell)
  const t = clock - n * spell
  const next = spellOf(mix, n).at(t)
  if (t >= CHANGE || n === 0) return next
  // It carries on with the last thing while it moves over to the new one.
  const last = spellOf(mix, n - 1).at(spell + t)
  const k = smoothstep(t, 0, CHANGE)
  const between = mixFrames(last.frame, next.frame, k)
  // A little dip on the way makes it a movement rather than a slide.
  between.squash += 0.07 * Math.sin(Math.PI * k)
  return { frame: between, mood: k < 0.5 ? last.mood : next.mood }
}

/** One position for good, for a picture of Pixel. */
export const posedAs = (seed: number): AtEase => spellOf(mixOf(seed), 0).rest
