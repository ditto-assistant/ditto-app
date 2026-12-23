import * as THREE from "three"
import { type Frame, frame, hold, mixFrames, reach } from "./frames"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * It mostly stands upright, breathing and glancing about, and every few
 * seconds does one clear, unhurried thing. Four rules keep it natural:
 *
 * - The eyes go first and the body follows.
 * - A movement winds up, happens once and settles. Nothing beats time.
 * - Weight stays over the feet, so it never hangs at an angle.
 * - Arms trail a moment behind the body.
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

const { clamp, lerp, smoothstep } = THREE.MathUtils

/** Swings past its mark once or twice after `from`, less each time. */
const settle = (t: number, from: number) =>
  t < from ? 0 : Math.exp(-5 * (t - from)) * Math.sin(12 * (t - from))

/** A paw planted on the hip, elbow out to the side. */
const HIP = {
  ...reach(66, 20, 4, [0.2, -0.25, -1]),
  from: 40,
  root: 90,
  bow: 9,
}

export const STANCES: Stance[] = [
  {
    id: "stand",
    label: "Standing easy",
    mood: "happy",
    pose: { turn: 6, la: -44, ra: -40 },
    // Moves its weight onto one foot, and back again.
    move: {
      seconds: 4,
      at: (t, p) => {
        const over = hold(t, 0, 0.9, 2.6, 3.6)
        return {
          x: p.x + over,
          lean: p.lean + 2.5 * over,
          squash: p.squash + 0.02 * over,
          fl: 2.5 * over,
        }
      },
    },
  },
  {
    id: "hips",
    label: "Hands on hips",
    mood: "happy",
    pose: { lh: HIP, rh: HIP, turn: 6, nod: -3 },
    // Fills its chest, then lets it all out.
    move: {
      seconds: 3.4,
      at: (t, p) => {
        const full = hold(t, 0.1, 1.1, 1.6, 2.2)
        const out = hold(t, 1.7, 2.2, 2.4, 3.3)
        return {
          squash: p.squash - 0.05 * full + 0.035 * out,
          nod: p.nod - 5 * full + 3 * out,
          gy: -1.5 * full,
        }
      },
    },
  },
  {
    id: "hip",
    label: "One hand on hip",
    mood: "happy",
    pose: { rh: HIP, turn: 9, la: -42 },
    // Rocks back on its heels and up on its toes.
    move: {
      seconds: 3.6,
      at: (t, p) => {
        const back = hold(t, 0, 0.7, 0.9, 1.6)
        const up = hold(t, 1.1, 1.8, 2.2, 3)
        return {
          nod: p.nod - 6 * back + 4 * up,
          squash: p.squash + 0.02 * back - 0.04 * up,
        }
      },
    },
  },
  {
    id: "sit",
    label: "Sitting down",
    mood: "happy",
    pose: { sit: 1, turn: 8, nod: -3, la: -40, ra: -40, lf: 0.05, rf: 0.05 },
    // Swings one foot, then the other.
    move: {
      seconds: 3.4,
      at: (t) => ({
        fl: 11 * hold(t, 0.1, 0.5, 0.6, 1.1) + 11 * hold(t, 1.7, 2.1, 2.2, 2.7),
        fr: 11 * hold(t, 0.9, 1.3, 1.4, 1.9) + 11 * hold(t, 2.5, 2.9, 2.9, 3.3),
      }),
    },
  },
]

/** Small things any Pixel does, wherever it is. */
export const HABITS: { id: string; label: string; mood: string; move: Move }[] =
  [
    {
      id: "look",
      label: "Looks around",
      mood: "happy",
      move: {
        seconds: 4.4,
        // The eyes arrive first and the body turns after them.
        at: (t, p) => ({
          gx: 5 * hold(t, 0, 0.18, 1.7, 1.95) - 5 * hold(t, 1.8, 2.1, 3.5, 3.8),
          turn:
            p.turn +
            (16 - p.turn) * hold(t, 0.15, 0.75, 1.8, 2.5) -
            (16 + p.turn) * hold(t, 1.95, 2.65, 3.6, 4.3),
        }),
      },
    },
    {
      id: "stretch",
      label: "Has a stretch",
      mood: "cozy",
      move: {
        seconds: 3.6,
        at: (t, p) => {
          const dip = hold(t, 0, 0.4, 0.45, 0.9)
          const up = hold(t, 0.5, 1.2, 2.1, 2.65)
          return {
            la: lerp(p.la, 58, up),
            ra: lerp(p.ra, 58, up),
            lh: { ...p.lh, w: p.lh.w * (1 - up) },
            rh: { ...p.rh, w: p.rh.w * (1 - up) },
            squash: p.squash + 0.05 * dip - 0.07 * up + 0.06 * settle(t, 2.5),
            nod: p.nod - 5 * up,
          }
        },
      },
    },
    {
      id: "hop",
      label: "Happy little hops",
      mood: "happy",
      move: {
        seconds: 2.2,
        at: (t, p) => {
          const stands = 1 - p.sit
          const air = (from: number, long: number) => {
            const k = clamp((t - from) / long, 0, 1)
            return 4 * k * (1 - k)
          }
          const high = air(0.35, 0.42)
          const low = air(0.87, 0.32)
          return {
            jump: stands * (9 * high + 5 * low),
            squash:
              p.squash +
              0.08 * hold(t, 0, 0.25, 0.29, 0.4) -
              0.04 * high +
              0.08 * hold(t, 0.74, 0.8, 0.82, 0.92) -
              0.02 * low +
              0.09 * settle(t, 1.17),
          }
        },
      },
    },
    {
      id: "wave",
      label: "Gives a little wave",
      mood: "happy",
      move: {
        seconds: 3,
        at: (t, p) => {
          const up = hold(t, 0.1, 0.7, 2.1, 2.7)
          const shake = hold(t, 0.6, 0.8, 1.8, 2.1)
          return {
            ra: lerp(p.ra, 38 + 14 * shake * Math.sin((t - 0.6) * 11), up),
            rh: { ...p.rh, w: p.rh.w * (1 - up) },
            lean: p.lean - 3 * up,
            squash: p.squash - 0.02 * up,
          }
        },
      },
    },
    {
      id: "chat",
      label: "Talks to itself",
      mood: "happy",
      move: {
        seconds: 3.8,
        // One arm makes a point, then the other.
        at: (t, p) => {
          const one = hold(t, 0.1, 0.6, 1.2, 1.8)
          const two = hold(t, 1.6, 2.1, 2.7, 3.4)
          return {
            ra: lerp(p.ra, 32, one),
            la: lerp(p.la, 32, two),
            rh: { ...p.rh, w: p.rh.w * (1 - one) },
            lh: { ...p.lh, w: p.lh.w * (1 - two) },
            turn: p.turn + 6 * one - 6 * two,
            squash: p.squash - 0.025 * (one + two),
          }
        },
      },
    },
  ]

/** Seconds it takes to change position. */
const CHANGE = 0.9
/** Seconds of just standing between one thing and the next. */
const GAP = 0.7
/** Seconds the arms are behind the body. */
const TRAIL = 0.09
/** Seconds between glances. */
const GLANCE = 1.7

export type AtEase = {
  frame: Frame
  mood: string
  /** 1 = eyes closed, to change expression behind a blink. */
  shut?: number
}

/** The same moment seen in a mirror. */
const flip = (f: Frame): Frame => ({
  ...f,
  x: -f.x,
  turn: -f.turn,
  gx: -f.gx,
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
  const stance = STANCES[(mix + n) % STANCES.length]
  // Each position faces one way or the other.
  const side = scramble(mix + n) % 2 ? flip : (f: Frame) => f
  const pose = frame(stance.pose)
  const first = scramble(mix + n * 7)
  const habit = (i: number) => HABITS[(first + i) % HABITS.length]
  const loop = [habit(0), stance, habit(1), stance]
  const length = loop.reduce((sum, { move }) => sum + move.seconds + GAP, 0)
  const doing = (t: number) => {
    let p = t % length
    for (const { move, mood } of loop) {
      if (p < GAP) break
      p -= GAP
      if (p < move.seconds) {
        const edge = mood === stance.mood ? 1 : Math.min(p, move.seconds - p)
        return {
          frame: { ...pose, ...move.at(p, pose) },
          mood,
          shut: Math.max(0, 1 - edge / 0.1),
        }
      }
      p -= move.seconds
    }
    return { frame: pose, mood: stance.mood, shut: 0 }
  }
  return {
    rest: { frame: side(pose), mood: stance.mood },
    at(t: number): AtEase {
      const { frame: now, mood, shut } = doing(t)
      const { frame: then } = doing(Math.max(0, t - TRAIL))
      // Arms drop as the body leaves the ground, and float as it comes down.
      const float =
        clamp(2 * (then.jump - now.jump), -10, 14) +
        clamp(80 * (now.squash - then.squash), -7, 7)
      return {
        frame: side({
          ...now,
          la: then.la + float,
          ra: then.ra + float,
          lh: then.lh,
          rh: then.rh,
        }),
        mood,
        shut,
      }
    },
  }
}

const mixOf = (seed: number) => scramble(Math.round(seed * 10))

/** Where the eyes rest during the `n`th glance. Often straight ahead. */
function glanceAt(mix: number, n: number): [number, number] {
  const h = scramble(mix + n * 31)
  if (h % 5 < 2) return [0, 0]
  return [((h >>> 4) % 9) - 4, ((h >>> 9) % 4) - 1.5]
}

/** Lets the eyes wander, the body turn after them and the arms drift. */
function glancing(f: Frame, clock: number, mix: number): Frame {
  const n = Math.floor(clock / GLANCE)
  const t = clock - n * GLANCE
  const [ax, ay] = glanceAt(mix, n - 1)
  const [bx, by] = glanceAt(mix, n)
  const eyes = smoothstep(t, 0, 0.16)
  const body = smoothstep(t, 0.1, 0.7)
  // Eyes that are already looking somewhere stay there.
  const free = 1 - Math.min(1, Math.abs(f.gx) / 3)
  return {
    ...f,
    gx: f.gx + free * lerp(ax, bx, eyes),
    gy: f.gy + free * lerp(ay, by, eyes),
    turn: f.turn + free * 1.4 * lerp(ax, bx, body),
    // Loose arms are never quite still.
    la: f.la + 5 * Math.sin(clock * 1.5),
    ra: f.ra + 5 * Math.sin(clock * 1.5 + 0.9),
  }
}

/** Pixel at `now`, changing position every `spell` seconds. */
export function atEase(now: number, seed: number, spell: number): AtEase {
  const mix = mixOf(seed)
  // Everyone keeps their own time, so a list never moves together.
  const clock = now + ((mix % 1009) / 1009) * spell * STANCES.length
  const n = Math.floor(clock / spell)
  const t = clock - n * spell
  const next = spellOf(mix, n).at(t)
  if (t >= CHANGE || n === 0)
    return { ...next, frame: glancing(next.frame, clock, mix) }
  // It carries on with the last thing while it moves over to the new one.
  const last = spellOf(mix, n - 1).at(spell + t)
  const k = smoothstep(t, 0, CHANGE)
  const between = mixFrames(last.frame, next.frame, k)
  // A little dip on the way makes it a movement rather than a slide.
  between.squash += 0.05 * Math.sin(Math.PI * k)
  return {
    frame: glancing(between, clock, mix),
    mood: k < 0.5 ? last.mood : next.mood,
  }
}

/** One position for good, for a picture of Pixel. */
export const posedAs = (seed: number): AtEase => spellOf(mixOf(seed), 0).rest
