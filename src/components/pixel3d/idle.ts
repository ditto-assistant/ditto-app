import * as THREE from "three"
import { type Frame, frame, hold, mixFrames } from "./frames"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * It mostly stands upright, breathing and glancing about, and every few
 * seconds does one clear, unhurried thing. Four rules keep it natural:
 *
 * - The eyes go first and the body follows.
 * - A movement winds up, happens once and settles. Nothing beats time.
 * - Feet stay planted, and lift when the weight has moved off them.
 * - Arms bend at the elbow: the upper arm leads and the forearm follows.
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

/** When something starts, is there, lets go and is over. */
type Beat = [number, number, number, number]
type Arm = [upper: number, forward: number, elbow: number]
/**
 * An arm on its way from `rest` to `to` and back. The forearm folds up in
 * front before the upper arm lifts, and opens again once it is down, so the
 * arm never sticks straight out sideways.
 */
function raise(rest: Arm, to: Arm, t: number, [a, b, c, d]: Beat): Arm {
  const elbow = hold(t, a, lerp(a, b, 0.6), lerp(c, d, 0.4), d)
  const arm = hold(t, lerp(a, b, 0.45), b, c, lerp(c, d, 0.55))
  return [
    lerp(rest[0], to[0], arm),
    lerp(rest[1], to[1], arm) + 0.25 * Math.min(1, 2 * elbow) * (1 - arm),
    lerp(rest[2], to[2], elbow),
  ]
}
const left = (p: Frame): Arm => [p.la, p.lf, p.lb]
const right = (p: Frame): Arm => [p.ra, p.rf, p.rb]
const asLeft = ([la, lf, lb]: Arm) => ({ la, lf, lb })
const asRight = ([ra, rf, rb]: Arm) => ({ ra, rf, rb })

/** Arms hanging loosely at the sides. */
const LOOSE = { la: -42, ra: -42, lf: 0.15, rf: 0.15, lb: -38, rb: -38 }

export const STANCES: Stance[] = [
  {
    id: "stand",
    label: "Standing",
    mood: "happy",
    pose: { ...LOOSE, turn: 5 },
    // Sways to one side and back over planted feet, its arms swinging along.
    move: {
      seconds: 4,
      at: (t, p) => {
        const sway = hold(t, 0, 1, 1.3, 2.3) - hold(t, 1.6, 2.6, 2.9, 3.9)
        return {
          shift: p.shift + 3.5 * sway,
          lean: p.lean + 3 * sway,
          turn: p.turn + 3 * sway,
          gx: 2 * sway,
          squash: p.squash + 0.02 * Math.abs(sway),
          la: p.la + 13 * Math.max(0, sway) - 5 * Math.max(0, -sway),
          ra: p.ra + 13 * Math.max(0, -sway) - 5 * Math.max(0, sway),
        }
      },
    },
  },
  {
    id: "lean",
    label: "Leaning",
    mood: "happy",
    pose: { ...LOOSE, shift: 4, lean: -3, fl: 1.5, turn: -6 },
    // Steps over to the other foot, and back again.
    move: {
      seconds: 3.4,
      at: (t, p) => {
        const other = hold(t, 0.2, 0.7, 2.2, 2.7)
        const lift = (from: number) =>
          hold(t, from, from + 0.2, from + 0.25, from + 0.5)
        return {
          shift: p.shift - 9 * other,
          lean: p.lean + 6 * other,
          fr: 10 * lift(0),
          fl: p.fl * (1 - other) + 10 * lift(2.05),
          jump: 2 * (lift(0.15) + lift(2.2)),
        }
      },
    },
  },
]

/** Small things any Pixel does, wherever it is. */
export const HABITS: { id: string; label: string; mood: string; move: Move }[] =
  [
    {
      id: "wave",
      label: "Gives a wave",
      mood: "happy",
      move: {
        seconds: 3,
        // The elbow stays put and the forearm does the waving.
        at: (t, p) => {
          const beat: Beat = [0.1, 0.6, 2.1, 2.7]
          const up = hold(t, ...beat)
          const shake = hold(t, 0.65, 0.8, 1.9, 2.15)
          const fold = 80 + 20 * shake * Math.sin((t - 0.65) * 13)
          return {
            ...asRight(raise(right(p), [2, 0.1, fold], t, beat)),
            shift: lerp(p.shift, -2, up),
            lean: lerp(p.lean, -3, up),
            squash: 0.03 * hold(t, 0, 0.15, 0.2, 0.5) - 0.02 * up,
          }
        },
      },
    },
    {
      id: "look",
      label: "Looks around",
      mood: "happy",
      move: {
        seconds: 4.4,
        // The eyes arrive first, then the body steps round after them.
        at: (t, p) => {
          const right = hold(t, 0.15, 0.7, 1.8, 2.5)
          const left = hold(t, 1.95, 2.65, 3.6, 4.3)
          return {
            gx:
              5 * hold(t, 0, 0.18, 1.7, 1.95) - 5 * hold(t, 1.8, 2.1, 3.5, 3.8),
            turn: p.turn + (18 - p.turn) * right - (18 + p.turn) * left,
            fr: p.fr + 5 * hold(t, 0.15, 0.35, 0.4, 0.6),
            fl: p.fl + 5 * hold(t, 2, 2.25, 2.3, 2.55),
            squash:
              0.02 * (hold(t, 0.4, 0.6, 0.7, 1) + hold(t, 2.3, 2.5, 2.6, 3)),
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
        // One hand makes a point, then the other.
        at: (t, p) => {
          const point = Math.sin(t * 8)
          const hand: Arm = [-10 + 4 * point, 0.35, 96 + 13 * point]
          const first: Beat = [0.05, 0.5, 1.5, 2]
          const second: Beat = [1.7, 2.15, 3.2, 3.7]
          const r = hold(t, ...first)
          const l = hold(t, ...second)
          return {
            ...asRight(raise(right(p), hand, t, first)),
            ...asLeft(raise(left(p), hand, t, second)),
            turn: p.turn + 7 * r - 7 * l,
            nod: p.nod + 1.5 * point * Math.max(r, l),
            shift: lerp(p.shift, 2 * r - 2 * l, Math.max(r, l)),
          }
        },
      },
    },
    {
      id: "hop",
      label: "Happy little hops",
      mood: "happy",
      move: {
        seconds: 2.3,
        // Crouches with its fists up, throws them higher, and lands softly.
        at: (t, p) => {
          const air = (from: number, long: number) => {
            const k = clamp((t - from) / long, 0, 1)
            return 4 * k * (1 - k)
          }
          const high = air(0.4, 0.44)
          const low = air(0.98, 0.32)
          const beat: Beat = [0.05, 0.5, 1.2, 1.7]
          const crouch = hold(t, 0, 0.3, 0.34, 0.45)
          const cheer: Arm = [4 * high + 4 * low, 0.3, 95]
          return {
            ...asLeft(raise(left(p), cheer, t, beat)),
            ...asRight(raise(right(p), cheer, t, beat)),
            jump: 10 * high + 5 * low,
            fl: p.fl + 4 * high,
            fr: p.fr + 4 * high,
            squash:
              0.07 * crouch -
              0.04 * high +
              0.08 * hold(t, 0.81, 0.89, 0.92, 1.03) -
              0.02 * low +
              0.09 * settle(t, 1.28),
          }
        },
      },
    },
    {
      id: "stretch",
      label: "Has a stretch",
      mood: "cozy",
      move: {
        seconds: 3.4,
        // Arms go up bent, straighten out at the top, and flop down.
        at: (t, p) => {
          const beat: Beat = [0.4, 1, 2, 2.5]
          const up = hold(t, ...beat)
          const reach = hold(t, 1, 1.5, 1.8, 2.1)
          const sway = Math.sin((t - 1) * 5) * hold(t, 1, 1.3, 1.7, 2)
          const high: Arm = [22 + 10 * reach, 0.05, 72 - 14 * reach]
          return {
            ...asLeft(raise(left(p), high, t, beat)),
            ...asRight(raise(right(p), high, t, beat)),
            squash:
              0.05 * hold(t, 0, 0.35, 0.4, 0.8) -
              0.08 * hold(t, 0.5, 1.4, 1.9, 2.3) +
              0.06 * settle(t, 2.35),
            lean: lerp(p.lean, 3 * sway, up),
            nod: p.nod - 5 * up,
          }
        },
      },
    },
    {
      id: "dance",
      label: "Dances on the spot",
      mood: "happy",
      move: {
        seconds: 4.4,
        // Steps from foot to foot with its elbows tucked in.
        at: (t, p) => {
          const beat: Beat = [0, 0.5, 3.8, 4.3]
          const on = hold(t, ...beat)
          const step = Math.sin((t * 2 * Math.PI) / 1.1)
          const pump = Math.sin((t * 2 * Math.PI) / 1.1 + 0.5)
          const swing = (way: number): Arm => [-18 + 16 * way * pump, 0.3, 112]
          return {
            ...asLeft(raise(left(p), swing(1), t, beat)),
            ...asRight(raise(right(p), swing(-1), t, beat)),
            shift: lerp(p.shift, 5 * step, on),
            lean: lerp(p.lean, 2.5 * step, on),
            turn: lerp(p.turn, 7 * step, on),
            fl: lerp(p.fl, 7 * Math.max(0, step), on),
            fr: lerp(p.fr, 7 * Math.max(0, -step), on),
            squash: on * 0.03 * (1 - 2 * step * step),
          }
        },
      },
    },
  ]

/** Seconds it takes to change position. */
const CHANGE = 0.9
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

/** The `n`th position that a Pixel takes up. */
function spellOf(mix: number, n: number, spell = 0) {
  const stance = STANCES[(mix + n) % STANCES.length]
  // Each position faces one way or the other.
  const side = scramble(mix + n) % 2 ? flip : (f: Frame) => f
  const pose = frame(stance.pose)
  const first = scramble(mix + n * 3)
  const habit = (i: number) => HABITS[(first + i) % HABITS.length]
  const plan = [habit(0), stance, habit(1), habit(2), stance]
  const busy = plan.reduce((sum, { move }) => sum + move.seconds, 0)
  // The pauses share out what is left, so it is back at rest by the end and
  // never changes position halfway through something.
  const pause = Math.max(0, spell - busy) / (plan.length + 1)
  const doing = (t: number) => {
    let p = t
    for (const { move, mood } of plan) {
      if (p < pause) break
      p -= pause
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
          lf: then.lf,
          rf: then.rf,
          lb: then.lb,
          rb: then.rb,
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
    la: f.la + 3 * Math.sin(clock * 1.5),
    ra: f.ra + 3 * Math.sin(clock * 1.5 + 0.9),
  }
}

/** Pixel at `now`, changing position every `spell` seconds. */
export function atEase(now: number, seed: number, spell: number): AtEase {
  const mix = mixOf(seed)
  // Everyone keeps their own time, so a list never moves together.
  const clock = now + ((mix % 1009) / 1009) * spell * STANCES.length
  const n = Math.floor(clock / spell)
  const t = clock - n * spell
  const next = spellOf(mix, n, spell).at(t)
  if (t >= CHANGE || n === 0)
    return { ...next, frame: glancing(next.frame, clock, mix) }
  // It carries on with the last thing while it moves over to the new one.
  const last = spellOf(mix, n - 1, spell).at(spell + t)
  const k = smoothstep(t, 0, CHANGE)
  const between = mixFrames(last.frame, next.frame, k)
  // A little dip on the way makes it a movement rather than a slide.
  between.squash += 0.05 * Math.sin(Math.PI * k)
  return {
    frame: glancing(between, clock, mix),
    mood: k < 0.5 ? last.mood : next.mood,
    shut: k < 0.5 ? last.shut : next.shut,
  }
}

/** One position for good, for a picture of Pixel. */
export const posedAs = (seed: number): AtEase => spellOf(mixOf(seed), 0).rest
