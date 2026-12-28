import * as THREE from "three"
import { type Frame, frame, hold } from "./frames"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * It stands in one position, which costs nothing, and now and then does one
 * clear, unhurried thing. Four rules keep that natural:
 *
 * - The eyes go first and the body follows.
 * - A movement winds up, happens and settles, back where it started.
 * - Feet stay planted, and lift when the weight has moved off them.
 * - Arms bend at the elbow: the upper arm leads and the forearm follows.
 */
export type Move = {
  id: string
  label: string
  /** The face that goes with it. */
  mood: string
  seconds: number
  /** Starts and ends at the pose it is done from. */
  at: (t: number, pose: Frame) => Partial<Frame>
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

/** How Pixel stands when there is nothing to do. */
export const STANCES: Partial<Frame>[] = [
  { ...LOOSE, turn: 5 },
  { ...LOOSE, shift: 4, lean: -3, fl: 1.5, turn: -6 },
]

export const MOVES: Move[] = [
  {
    id: "wave",
    label: "Gives a wave",
    mood: "happy",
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
  {
    id: "look",
    label: "Looks around",
    mood: "happy",
    seconds: 4.4,
    // The eyes arrive first, then the body steps round after them.
    at: (t, p) => {
      const right = hold(t, 0.15, 0.7, 1.8, 2.5)
      const left = hold(t, 1.95, 2.65, 3.6, 4.3)
      return {
        gx: 5 * hold(t, 0, 0.18, 1.7, 1.95) - 5 * hold(t, 1.8, 2.1, 3.5, 3.8),
        turn: p.turn + (18 - p.turn) * right - (18 + p.turn) * left,
        fr: p.fr + 5 * hold(t, 0.15, 0.35, 0.4, 0.6),
        fl: p.fl + 5 * hold(t, 2, 2.25, 2.3, 2.55),
        squash: 0.02 * (hold(t, 0.4, 0.6, 0.7, 1) + hold(t, 2.3, 2.5, 2.6, 3)),
      }
    },
  },
  {
    id: "chat",
    label: "Talks to itself",
    mood: "happy",
    seconds: 3.8,
    // One hand makes a point, then the other.
    at: (t, p) => {
      const point = Math.sin(t * 8)
      const hand: Arm = [-13 + 4 * point, 0.35, 104 + 10 * point]
      const first: Beat = [0.05, 0.5, 1.5, 2]
      const second: Beat = [1.7, 2.15, 3.2, 3.7]
      const r = hold(t, ...first)
      const l = hold(t, ...second)
      return {
        ...asRight(raise(right(p), hand, t, first)),
        ...asLeft(raise(left(p), hand, t, second)),
        turn: p.turn + 7 * r - 7 * l,
        nod: p.nod + 1.5 * point * Math.max(r, l),
        shift: lerp(p.shift, r - l, Math.max(r, l)),
      }
    },
  },
  {
    id: "hop",
    label: "Happy little hops",
    mood: "happy",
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
  {
    id: "stretch",
    label: "Has a stretch",
    mood: "cozy",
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
  {
    id: "dance",
    label: "Dances on the spot",
    mood: "happy",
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
  {
    id: "sway",
    label: "Sways",
    mood: "happy",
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
  {
    id: "twirl",
    label: "Twirls",
    mood: "happy",
    seconds: 2.4,
    // Winds up the other way, goes round once and rocks to a stop.
    at: (t, p) => {
      const wind = hold(t, 0, 0.4, 0.42, 0.75)
      const round = smoothstep(t, 0.4, 1.4)
      const beat: Beat = [0.1, 0.6, 1.2, 1.8]
      const out: Arm = [-4, 0.1, 62]
      const high = hold(t, 0.45, 0.75, 1.05, 1.35)
      return {
        ...asLeft(raise(left(p), out, t, beat)),
        ...asRight(raise(right(p), out, t, beat)),
        turn: p.turn - 16 * wind + 360 * round + 9 * settle(t, 1.4),
        jump: 4 * high,
        squash:
          0.05 * wind - 0.03 * high + 0.05 * hold(t, 1.25, 1.4, 1.45, 1.75),
      }
    },
  },
  {
    id: "peek",
    label: "Leans over to peek",
    mood: "curious",
    seconds: 3.2,
    // The eyes find something, the body leans out after them, and again.
    at: (t, p) => {
      const over = hold(t, 0.25, 0.8, 1.1, 1.4) * 0.6
      const more = hold(t, 1.15, 1.55, 2.3, 2.9)
      const k = Math.max(over, more)
      return {
        gx: 5 * hold(t, 0, 0.18, 2.3, 2.6),
        turn: lerp(p.turn, 14, k),
        shift: lerp(p.shift, 6, k),
        lean: lerp(p.lean, 9, k),
        fl: p.fl * (1 - k) + 5 * k,
        la: p.la + 22 * k,
        squash: 0.03 * hold(t, 0.05, 0.25, 0.3, 0.6),
      }
    },
  },
  {
    id: "tiptoe",
    label: "Stands on its toes",
    mood: "curious",
    seconds: 3,
    // Stretches up to look over something, one side and then the other.
    at: (t, p) => {
      const up = hold(t, 0.35, 0.8, 2.1, 2.45)
      const wobble = Math.sin((t - 0.8) * 7) * hold(t, 0.8, 1, 1.8, 2.1)
      return {
        gx: 5 * hold(t, 0.8, 0.95, 1.35, 1.5) - 5 * hold(t, 1.4, 1.6, 2, 2.2),
        gy: -3 * up,
        nod: p.nod - 5 * up,
        jump: 4 * up,
        lean: p.lean * (1 - up) + 1.6 * wobble,
        la: p.la - 10 * up + 5 * wobble,
        ra: p.ra - 10 * up - 5 * wobble,
        squash:
          0.05 * hold(t, 0, 0.3, 0.35, 0.6) - 0.07 * up + 0.06 * settle(t, 2.4),
      }
    },
  },
  {
    id: "groove",
    label: "Hums a tune",
    mood: "cozy",
    seconds: 4.2,
    // Rocks from side to side with its eyes closed.
    at: (t, p) => {
      const on = hold(t, 0, 0.6, 3.5, 4.1)
      const rock = Math.sin((t * 2 * Math.PI) / 1.4)
      return {
        lean: lerp(p.lean, 6 * rock, on),
        shift: lerp(p.shift, 3 * rock, on),
        turn: lerp(p.turn, 5 * rock, on),
        nod: p.nod + on * 2 * Math.abs(rock),
        la: p.la + on * (6 + 8 * rock),
        ra: p.ra + on * (6 - 8 * rock),
      }
    },
  },
  {
    id: "bow",
    label: "Takes a bow",
    mood: "happy",
    seconds: 2.8,
    // Its arms sweep back a little as it bends down, and swing in again.
    at: (t, p) => {
      const down = hold(t, 0.35, 0.95, 1.5, 2.1)
      const face = hold(t, 0, 0.4, 2.1, 2.7)
      return {
        nod: p.nod + 17 * down - 3 * hold(t, 0, 0.25, 0.3, 0.6),
        gy: 2 * down,
        la: p.la + 26 * down,
        ra: p.ra + 26 * down,
        lf: p.lf - 0.35 * down,
        rf: p.rf - 0.35 * down,
        turn: lerp(p.turn, 0, face),
        lean: lerp(p.lean, 0, face),
        squash: 0.05 * down,
      }
    },
  },
  {
    id: "doze",
    label: "Nearly dozes off",
    mood: "sleepy",
    seconds: 4.2,
    // Sinks a little deeper each time, then wakes with a start.
    at: (t, p) => {
      const sink =
        0.45 * hold(t, 0.2, 1.1, 1.2, 1.5) + hold(t, 1.4, 2.8, 3, 3.14)
      const start = hold(t, 3, 3.12, 3.2, 3.5)
      return {
        nod: p.nod + 12 * sink - 4 * start,
        lean: p.lean + 4 * sink,
        gy: 1.5 * sink,
        jump: 4 * start,
        la: p.la - 12 * sink + 18 * start,
        ra: p.ra - 12 * sink + 18 * start,
        squash: 0.05 * sink - 0.04 * start + 0.06 * settle(t, 3.4),
      }
    },
  },
  {
    id: "glance",
    label: "Glances about",
    mood: "happy",
    seconds: 2.6,
    at: (t, p) => ({
      gx: 4 * hold(t, 0, 0.16, 0.9, 1.06) - 4 * hold(t, 1.1, 1.26, 2, 2.2),
      gy: -1.5 * hold(t, 1.1, 1.26, 2, 2.2),
      turn:
        p.turn +
        6 * hold(t, 0.1, 0.7, 0.9, 1.5) -
        6 * hold(t, 1.2, 1.8, 2, 2.6),
    }),
  },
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

/** One moment of a Pixel at ease. */
export type AtEase = {
  frame: Frame
  mood: string
  /** 1 = eyes closed. */
  shut: number
  /** How far the view steps back, from 0 to 1, to make room for it. */
  room: number
}

/** The move that a Pixel does on its `n`th turn. It gets round to them all. */
export function moveFor(seed: number, n: number): Move {
  const mix = scramble(Math.round(seed * 10) + 7)
  // A step that shares no factor with the length visits each move once.
  const steps = [1, 3, 5, 7, 9, 11, 13].filter((s) => MOVES.length % s || s < 2)
  const step = steps[(mix >>> 8) % steps.length]
  return MOVES[(mix + n * step) % MOVES.length]
}

/** Seconds the arms are behind the body. */
const TRAIL = 0.09
/** Seconds to close the eyes for a change of expression, and to open them. */
const BLINK = 0.1

/** `t` seconds into a move done from the position it has for good. */
export function moving(move: Move, seed: number, t: number): AtEase {
  const rest = atEase(seed)
  // Every other one faces the other way, and so do its moves.
  const side = scramble(scramble(Math.round(seed * 10))) % 2 ? flip : same
  const pose = side(rest)
  const doing = (at: number) => ({
    ...pose,
    ...move.at(clamp(at, 0, move.seconds), pose),
  })
  const now = doing(t)
  const then = doing(t - TRAIL)
  // Arms drop as the body leaves the ground, and float as it comes down.
  const float =
    clamp(2 * (then.jump - now.jump), -10, 14) +
    clamp(80 * (now.squash - then.squash), -7, 7)
  const left = move.seconds - t
  // One blink as it starts and one as it ends, with the change of face behind.
  const shut = Math.max(
    0,
    1 - Math.abs(t - BLINK) / BLINK,
    1 - Math.abs(left - BLINK) / BLINK
  )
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
    mood: t < BLINK || left < BLINK ? "happy" : move.mood,
    shut,
    room: hold(t, 0, 0.4, move.seconds - 0.4, move.seconds),
  }
}
const same = (f: Frame) => f
