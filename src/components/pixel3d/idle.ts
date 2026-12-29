import * as THREE from "three"
import { type Frame, frame, hold } from "./frames"
import { ACHOO, puff } from "./sneeze"
import type { SceneMaker } from "./stage"
import type { Twist } from "./faces"
import { GUM, gum, gumMouth, gumOver, gumShut } from "./gum"

/**
 * What Pixel does with itself when there is nothing to do.
 *
 * A list of Pixels should feel alive without anybody thinking that one of them
 * wants something. Only a sign asks for you, so at ease a Pixel:
 *
 * - keeps its paws down, and never waves, jumps or spins;
 * - keeps to itself, and looks at what it is doing rather than at us;
 * - takes its time: a movement winds up, happens and settles where it began.
 *
 * In between it stands in one position, which costs nothing, and blinks.
 */
export type Move = {
  id: string
  label: string
  /** The face that goes with it. */
  mood: string | ((t: number) => string)
  /** What the face does that its mood does not, if anything. */
  twist?: (t: number) => Twist | undefined
  /** How far the eyes are closed, besides the blinks. */
  shut?: (t: number) => number
  /** Paints what lands on the face, with `keep` of it left. */
  over?: (ctx: CanvasRenderingContext2D, t: number, keep: number) => void
  seconds: number
  /** Starts and ends at the pose it is done from. */
  at?: (t: number, pose: Frame) => Partial<Frame>
  /** Something to play with, which says how the body goes too. */
  scene?: SceneMaker
  /** Goes a certain way, so it is never mirrored. */
  aimed?: boolean
}

const { clamp, lerp } = THREE.MathUtils

/** Arms hanging loosely at the sides. */
const LOOSE = { la: -42, ra: -42, lf: 0.15, rf: 0.15, lb: -38, rb: -38 }

/** How Pixel stands when there is nothing to do. */
export const STANCES: Partial<Frame>[] = [
  { ...LOOSE, turn: 5 },
  { ...LOOSE, shift: 4, lean: -3, fl: 1.5, turn: -6 },
]

/** When it catches itself nodding off, and when that is over. */
const CAUGHT = 4.5
const NOD = 9.2

/** When each hiccup comes, and when it holds its breath to stop them. */
const HICS = [0.9, 2.9, 8]
const HOLDS = 4.8

/** Closed at each of these moments, for a change of face to hide behind. */
const cues = (t: number, ...at: number[]) =>
  Math.max(0, ...at.map((c) => 1 - Math.abs(t - c) / 0.08))
/** A face from each moment on. */
const acting =
  (...faces: [from: number, mood: string][]) =>
  (t: number) =>
    faces.findLast(([from]) => t >= from)?.[1] ?? "happy"

export const MOVES: Move[] = [
  {
    id: "sigh",
    label: "Takes a deep breath",
    mood: "cozy",
    seconds: 4.4,
    at: (t, p) => {
      const full = hold(t, 0.2, 1.7, 2, 3.6)
      const low = hold(t, 2.8, 3.5, 3.6, 4.4)
      return {
        nod: p.nod - 4 * full + 2 * low,
        la: p.la + 11 * full,
        ra: p.ra + 11 * full,
        squash: -0.055 * full + 0.03 * low,
      }
    },
  },
  {
    id: "shift",
    label: "Shifts its weight",
    mood: "happy",
    seconds: 5.4,
    // Leans over onto one foot, stays a while and comes back.
    at: (t, p) => {
      const over = hold(t, 0.3, 1.5, 3.7, 5)
      const away = p.shift > 0 ? -1 : 1
      return {
        shift: p.shift + 6 * away * over,
        lean: p.lean + 5 * away * over,
        turn: p.turn + 5 * away * over,
        gx: 3 * away * hold(t, 0.1, 0.5, 3.4, 3.9),
        gy: -1.5 * over,
        squash:
          0.03 * (hold(t, 0.4, 1, 1.1, 1.8) + hold(t, 3.8, 4.4, 4.5, 5.2)),
        la: p.la + 10 * over,
        ra: p.ra + 10 * over,
      }
    },
  },
  {
    id: "nod",
    label: "Nods off, and jolts awake",
    mood: (t) =>
      t < CAUGHT ? "sleepy" : t < CAUGHT + 1.1 ? "shocked" : "happy",
    // It whistles, as if nothing had happened.
    twist: (t) => (t > CAUGHT + 1.1 && t < NOD - 0.6 ? "pursed" : undefined),
    shut: (t) =>
      Math.max(
        1 - Math.abs(t - CAUGHT) / 0.06,
        1 - Math.abs(t - CAUGHT - 1.1) / 0.1
      ),
    seconds: NOD,
    // Droops and catches itself. Then it tips over further and further, on one
    // foot, until it wakes with a start and checks that nobody saw.
    at: (t, p) => {
      const c = CAUGHT
      const droop = hold(t, 0.3, 1.5, 1.6, 1.9)
      const tip = hold(t, 2.1, 3.9, c, c + 0.3)
      const teeter = Math.sin((t - 3.6) * 9) * hold(t, 3.6, 3.9, c - 0.1, c)
      const start = hold(t, c, c + 0.18, c + 0.8, c + 1.3)
      const shake =
        Math.sin(t * 40) * hold(t, c + 0.2, c + 0.25, c + 0.4, c + 0.7)
      const left = hold(t, c + 1.3, c + 1.5, c + 1.9, c + 2.1)
      const right = hold(t, c + 2, c + 2.2, c + 2.6, c + 2.8)
      const whistle = hold(t, c + 2.8, c + 3.1, NOD - 0.7, NOD - 0.3)
      const sway = Math.sin((t - c - 2.8) * 5)
      const sleepy = droop + tip
      return {
        lean:
          lerp(p.lean, 0, Math.min(1, sleepy + start)) +
          6 * droop +
          13 * tip +
          1.3 * teeter +
          0.5 * shake +
          2.5 * sway * whistle,
        // Its bottom slides out the other way, which keeps it in the picture.
        shift:
          lerp(p.shift, 0, Math.min(1, sleepy)) -
          4 * droop -
          6 * tip +
          1.5 * sway * whistle,
        nod: p.nod + 9 * droop + 10 * tip - 6 * start - 3 * whistle,
        turn: lerp(p.turn, 0, start + left + right) - 18 * left + 18 * right,
        gx: -6 * left + 6 * right + 4 * whistle,
        gy: -2 * sleepy + 5 * whistle,
        fl: p.fl * (1 - tip) + (7 + teeter) * tip,
        la: p.la - 14 * sleepy + 14 * start,
        ra: p.ra - 14 * sleepy + 14 * start,
        squash: 0.05 * droop + 0.05 * tip - 0.075 * start,
      }
    },
  },
  {
    id: "hiccups",
    label: "Gets the hiccups",
    mood: acting(
      [0, "happy"],
      [HICS[0], "shocked"],
      [HICS[0] + 0.55, "curious"],
      [HICS[1], "shocked"],
      [HICS[1] + 0.55, "oops"],
      [HOLDS, "flat"],
      [HOLDS + 1.9, "cozy"],
      [HICS[2], "shocked"],
      [HICS[2] + 0.8, "flat"],
      [HICS[2] + 2.1, "happy"]
    ),
    shut: (t) =>
      cues(
        t,
        ...HICS.flatMap((h, i) => [h, h + (i < 2 ? 0.55 : 0.8)]),
        HOLDS,
        HOLDS + 1.9,
        HICS[2] + 2.1
      ),
    twist: (t) => (t > HOLDS && t < HOLDS + 1.9 ? "puffed" : undefined),
    seconds: HICS[2] + 2.9,
    // Two of them, and it wonders where they come from. It holds its breath,
    // is ever so pleased with itself, and then comes the biggest one.
    at: (t, p) => {
      const pops = HICS.map((h) =>
        hold(t, h - 0.02, h + 0.1, h + 0.12, h + 0.4)
      )
      const pop = 0.7 * pops[0] + 0.8 * pops[1] + 1.15 * pops[2]
      const belly = hold(t, HICS[0] + 0.7, HICS[0] + 1, HICS[1] - 0.4, HICS[1])
      const puzzled = hold(t, HICS[1] + 0.6, HICS[1] + 0.9, HOLDS - 0.4, HOLDS)
      const held = hold(t, HOLDS, HOLDS + 0.5, HOLDS + 1.7, HOLDS + 2.1)
      const phew = hold(t, HOLDS + 1.9, HOLDS + 2.4, HICS[2] - 0.2, HICS[2])
      const done = hold(
        t,
        HICS[2] + 0.8,
        HICS[2] + 1.1,
        HICS[2] + 1.9,
        HICS[2] + 2.3
      )
      const shake = held * Math.sin(t * 38)
      return {
        nod: p.nod - 6 * pop + 9 * belly - 3 * held + 4 * phew + 3 * done,
        lean: p.lean + 5 * puzzled + 0.6 * shake,
        turn: lerp(p.turn, 0, Math.min(1, pop + belly + held + done)),
        gx: 4 * puzzled,
        gy: -5 * belly + 5 * puzzled - 1.5 * done,
        fl: p.fl + 4 * pop,
        fr: p.fr + 4 * pop,
        la: p.la + 16 * pop + 9 * held - 6 * phew,
        ra: p.ra + 16 * pop + 9 * held - 6 * phew,
        squash: -0.09 * pop + 0.1 * held + 0.035 * phew + 0.03 * done,
      }
    },
  },
  {
    id: "sneeze",
    label: "Sneezes so hard that it sits down",
    mood: acting(
      [0, "happy"],
      [0.6, "oops"],
      [ACHOO - 0.75, "chatty"],
      [ACHOO + 0.5, "shocked"],
      [ACHOO + 2.6, "bashful"],
      [ACHOO + 3.9, "happy"]
    ),
    shut: (t) =>
      Math.max(
        cues(t, 0.6, ACHOO + 2.6, ACHOO + 3.9),
        hold(t, 1.5, 1.6, 1.7, 1.85),
        hold(t, ACHOO - 0.85, ACHOO - 0.76, ACHOO + 0.52, ACHOO + 0.6),
        hold(t, ACHOO + 1.02, ACHOO + 1.09, ACHOO + 1.11, ACHOO + 1.18)
      ),
    twist: (t) => (t > ACHOO + 1.1 && t < ACHOO + 2.6 ? "dizzy" : undefined),
    seconds: ACHOO + 4.9,
    scene: puff,
    // Ah. Ah! It stops, as if that was it. Then it goes off, lands on its
    // bottom, wonders what happened, and gets back up.
    at: (t, p) => {
      const a = ACHOO
      const ah =
        0.5 * hold(t, 0.7, 1.4, 1.5, 1.9) +
        hold(t, a - 1.1, a - 0.3, a - 0.16, a + 0.12)
      const choo = hold(t, a - 0.12, a + 0.12, a + 0.18, a + 0.5)
      const down = hold(t, a + 0.06, a + 0.34, a + 3.1, a + 3.8)
      const land = hold(t, a + 0.28, a + 0.38, a + 0.42, a + 0.7)
      const dazed =
        Math.sin((t - a) * 5) * hold(t, a + 0.9, a + 1.3, a + 2.2, a + 2.6)
      return {
        nod: p.nod - 11 * ah + 13 * choo - 3 * down,
        lean: lerp(p.lean, 0, Math.min(1, ah + down)) + 5 * dazed,
        shift: lerp(p.shift, 0, Math.min(1, ah + down)),
        turn: lerp(p.turn, 0, Math.min(1, ah + down)),
        gy: 3 * ah,
        sit: down,
        la: p.la + 14 * ah + 18 * choo + 6 * down,
        ra: p.ra + 14 * ah + 18 * choo + 6 * down,
        squash: -0.06 * ah + 0.07 * choo + 0.06 * land + 0.07 * down,
      }
    },
  },
  {
    id: "gum",
    label: "Blows a bubble that pops on its face",
    mood: "happy",
    seconds: GUM,
    twist: gumMouth,
    shut: gumShut,
    over: gumOver,
    scene: gum,
  },
]

/** A blink, which every Pixel at ease does now and then. */
export const BLINKING: Move = {
  id: "blink",
  label: "Blinks",
  mood: "happy",
  seconds: 0.2,
}

/**
 * Looks over at a neighbour that starts on something: `x` and `y` say which
 * way, from -1 to 1, right and down.
 */
export const glanceAt = (x: number, y: number): Move => ({
  id: "glance",
  label: "Glances at a neighbour",
  mood: "happy",
  seconds: 2.8,
  aimed: true,
  // The eyes go first, and the body follows a little.
  at: (t, p) => {
    const eyes = hold(t, 0.1, 0.4, 1.7, 2.1)
    const body = hold(t, 0.3, 1, 1.8, 2.6)
    return {
      gx: 5 * x * eyes,
      gy: -4.5 * y * eyes,
      turn: lerp(p.turn, 16 * x, body * Math.abs(x)),
      nod: p.nod + 7 * y * body,
      lean: p.lean + 2 * x * body,
    }
  },
})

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
  twist?: Twist
  /** 1 = eyes closed. */
  shut: number
  over?: (ctx: CanvasRenderingContext2D, keep: number) => void
  /** What it plays with, how far in, and how much of it is out. */
  toy?: { scene: SceneMaker; t: number; k: number }
}

/** Seconds to get a toy out, and to put it away. */
const REACH = 0.5

const shared = (a: number, b: number): number => (b ? shared(b, a % b) : a)
/** Steps that share no factor with the length, so each visits every move. */
const STEPS = MOVES.map((_, i) => i + 1).filter(
  (step) => shared(step, MOVES.length) === 1
)

/** The move that a Pixel does on its `n`th turn. It gets round to them all. */
export function moveFor(seed: number, n: number): Move {
  const mix = scramble(Math.round(seed * 10) + 7)
  const step = STEPS[(mix >>> 8) % STEPS.length]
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
  const mirrored = !move.aimed && scramble(scramble(Math.round(seed * 10))) % 2
  const side = mirrored ? flip : same
  const pose = side(rest)
  const doing = (at: number) => ({
    ...pose,
    ...move.at?.(clamp(at, 0, move.seconds), pose),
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
    1 - Math.abs(left - BLINK) / BLINK,
    move.shut?.(t) ?? 0
  )
  const { mood, scene, over } = move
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
    mood:
      t < BLINK || left < BLINK
        ? "happy"
        : typeof mood === "string"
          ? mood
          : mood(t),
    twist: move.twist?.(t),
    over: over && ((ctx, keep) => over(ctx, t, keep)),
    shut,
    toy: scene && {
      scene,
      t,
      k: hold(t, 0, REACH, move.seconds - REACH, move.seconds),
    },
  }
}
const same = (f: Frame) => f
