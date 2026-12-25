/**
 * How Pixel holds its arms and moves between moods, plus a few helpers for
 * measuring its head shape and mixing its colours. Everything is worked out
 * here as plain numbers; model.ts turns them into the 3D figure.
 */

// ── Head outline measurement ─────────────────────────────────────────────
export type Outline = {
  x: number
  y: number
  w: number
  h: number
  edges: (y: number) => [number, number]
  inside: (x: number, y: number) => boolean
}
const outlines = new Map<string, Outline>()

export function outline(d: string): Outline {
  const hit = outlines.get(d)
  if (hit) return hit
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("width", "0")
  svg.setAttribute("height", "0")
  svg.setAttribute("aria-hidden", "true")
  svg.style.position = "absolute"
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path")
  p.setAttribute("d", d)
  svg.appendChild(p)
  document.body.appendChild(svg)
  const b = p.getBBox()
  const inside = (x: number, y: number) => p.isPointInFill({ x, y })
  const edgeCache = new Map<number, [number, number]>()
  const o: Outline = {
    x: b.x,
    y: b.y,
    w: b.width,
    h: b.height,
    inside,
    edges(y) {
      const key = Math.round(y * 2)
      const c = edgeCache.get(key)
      if (c) return c
      let l = b.x + b.width / 2
      let r = l
      for (let x = b.x; x <= b.x + b.width; x += 0.5) {
        if (inside(x, y)) {
          l = x
          break
        }
      }
      for (let x = b.x + b.width; x >= b.x; x -= 0.5) {
        if (inside(x, y)) {
          r = x
          break
        }
      }
      const e: [number, number] = [l, r]
      edgeCache.set(key, e)
      return e
    },
  }
  outlines.set(d, o)
  return o
}

// ── Colour helpers ───────────────────────────────────────────────────────
function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "")
  const n = Number.parseInt(
    h.length === 3 ? h.replace(/./g, "$&$&") : h.slice(0, 6),
    16
  )
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function hex(c: number[]): string {
  return `#${c
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`
}
/** amount > 0 lightens toward white, < 0 darkens toward black. */
export function tone(color: string, amount: number): string {
  const c = rgb(color)
  return hex(
    c.map((v) => (amount >= 0 ? v + (255 - v) * amount : v * (1 + amount)))
  )
}

// ── Poses & motions ──────────────────────────────────────────────────────
export type ArmPose = "rest" | "up" | "droop" | "chin" | "hidden"

const UP = new Set(["excited", "celebrate", "shocked", "alarm", "workout"])
const DROOP = new Set([
  "sad",
  "sleepy",
  "flat",
  "crying",
  "rest",
  "pleading",
  "nervous",
])
const CHIN = new Set(["thinking", "curious", "sideeye"])

export function armPoseFor(mood: string, bookOn: boolean): ArmPose {
  if (bookOn) return "hidden" // the focused mood already shows hands on its book
  if (UP.has(mood)) return "up"
  if (DROOP.has(mood)) return "droop"
  if (CHIN.has(mood)) return "chin"
  return "rest"
}

/**
 * a = elevation in degrees (up is +), f = how far it reaches forward (0–1),
 * b = how far the elbow folds the forearm up from there, in degrees.
 */
type Arm = { a: number; f: number; b?: number }
export type RigState = {
  l: Arm
  r: Arm
  /** Leg lift in model units (the leg tucks up toward the body). */
  fl: number
  fr: number
  body: BodyMove
}

/** Whole-body movement, pivoting on the ground between the feet. */
type BodyMove = {
  /** Height off the ground. */
  jump: number
  /** Above 0 is flatter and wider, below 0 is taller and thinner. */
  squash: number
  /** Tilt in degrees. */
  lean: number
  /** Extra head turn in degrees. */
  look: number
  /** Moves the body sideways over feet that stay where they are. */
  shift?: number
}
const STILL: BodyMove = { jump: 0, squash: 0, lean: 0, look: 0 }

const POSES: Record<Exclude<ArmPose, "hidden">, { l: Arm; r: Arm }> = {
  rest: { l: { a: -55, f: 0.12 }, r: { a: -55, f: 0.12 } },
  up: { l: { a: 48, f: 0.05 }, r: { a: 48, f: 0.05 } },
  droop: { l: { a: -72, f: 0.05 }, r: { a: -72, f: 0.05 } },
  // Past -90° the arm folds inward, bringing the hand under the mouth.
  chin: { l: { a: -50, f: 0.12 }, r: { a: -160, f: 0.7 } },
}

type Offsets = Partial<
  BodyMove & {
    la: number
    lf: number
    ra: number
    rf: number
    fl: number
    fr: number
  }
>

const ease = (p: number, edge = 0.18) => Math.min(1, p / edge, (1 - p) / edge)
const hump = (p: number) => Math.sin(Math.PI * p)
/** Anticipation: a small dip the other way before the main move. */
const windUp = (p: number, until = 0.14) =>
  p < until ? Math.sin((Math.PI * p) / until) : 0

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const span = (p: number, a: number, b: number) =>
  Math.max(0, Math.min(1, (p - a) / (b - a)))
const pulse = (p: number, a: number, b: number) => hump(span(p, a, b))

/** Crouch, stretch through the air, squash on landing, then settle. */
function jumpArc(p: number, height: number): Offsets {
  const air = span(p, 0.2, 0.66)
  const land = span(p, 0.66, 1)
  const up = 4 * air * (1 - air)
  return {
    jump: height * up,
    squash:
      0.13 * pulse(p, 0, 0.24) -
      0.08 * hump(air) +
      0.2 * Math.sin(land * 3 * Math.PI) * (1 - land) ** 2,
    fl: 4 * up,
    fr: 4 * up,
  }
}

/**
 * Small things Pixel does when nothing is happening: glance around, shift its
 * weight, have a stretch. Long rests in between, so it never gets busy.
 */
function idleHabit(t: number, canLook: boolean): Offsets {
  const c = t % 19
  if (c < 8) {
    if (!canLook) return {}
    // Ease into the glance, hold it, ease back.
    const left = smooth(2, 2.5, c) - smooth(3.6, 4.1, c)
    const right = smooth(5, 5.5, c) - smooth(6.4, 6.9, c)
    return { look: 15 * right - 17 * left, lean: right - 1.2 * left }
  }
  if (c < 12) {
    const s = Math.sin(span(c, 9, 11.8) * 2 * Math.PI)
    return {
      lean: 3 * s,
      fl: 3 * Math.max(0, s),
      fr: 3 * Math.max(0, -s),
    }
  }
  const up = smooth(14, 14.6, c) - smooth(15.4, 15.9, c)
  const drop = pulse(c, 15.5, 16.3)
  return { la: 95 * up, ra: 95 * up, squash: 0.05 * drop - 0.05 * up }
}

const MOTIONS: Record<string, { dur: number; at: (p: number) => Offsets }> = {
  wave: {
    dur: 1400,
    at: (p) => {
      const e = ease(p)
      return {
        ra: (92 + 16 * Math.sin(p * 6 * Math.PI)) * e - 18 * windUp(p),
        rf: -0.1 * e,
      }
    },
  },
  cheer: {
    dur: 1500,
    at: (p) => {
      const e = ease(p, 0.15)
      const a = (96 + 12 * Math.sin(p * 4 * Math.PI)) * e - 22 * windUp(p)
      return { ...jumpArc((p * 2) % 1, 13), la: a, ra: a }
    },
  },
  waddle: {
    dur: 1600,
    at: (p) => {
      const e = ease(p, 0.1)
      const s = Math.sin(p * 4 * Math.PI)
      return {
        lf: 0.35 * s * e,
        rf: -0.35 * s * e,
        la: 10 * e,
        ra: 10 * e,
        fl: Math.max(0, s) * 5 * e,
        fr: Math.max(0, -s) * 5 * e,
      }
    },
  },
  hop: {
    dur: 900,
    at: (p) => {
      const j = jumpArc(p, 20)
      const air = pulse(p, 0.2, 0.66)
      const pre = 22 * pulse(p, 0, 0.24)
      return { ...j, la: 85 * air - pre, ra: 85 * air - pre }
    },
  },
  shake: {
    dur: 520,
    at: (p) => {
      const j = 18 * Math.sin(p * 4 * Math.PI) * hump(p)
      return { la: j, ra: -j }
    },
  },
  nod: {
    dur: 520,
    at: (p) => {
      const j = -10 * Math.sin(p * 2 * Math.PI) * hump(p)
      return { la: j, ra: j }
    },
  },
}

const restIfHidden = (p: ArmPose) => (p === "hidden" ? "rest" : p)

const settle = (pose: ArmPose): RigState => {
  const p = POSES[restIfHidden(pose)]
  return { l: { ...p.l }, r: { ...p.r }, fl: 0, fr: 0, body: STILL }
}

export type RigInput = {
  pose: ArmPose
  /** Seconds on the idle clock, for the slow arm sway. */
  bob: number
  /** Idle habits are allowed right now. */
  habits: boolean
  canLook: boolean
}

/** The moving part of the rig: springs, played motions and idle habits. */
export function createRigStepper(first: ArmPose) {
  // Arms ride an underdamped spring toward pose + sway + motion, so they
  // trail behind fast moves, overshoot a touch and settle.
  const init = settle(first)
  const springs = {
    la: { x: init.l.a, v: 0 },
    lf: { x: init.l.f, v: 0 },
    ra: { x: init.r.a, v: 0 },
    rf: { x: init.r.f, v: 0 },
  }
  const look = { x: 0, v: 0 }
  const STIFF = 320
  const DAMP = 19
  let motion: { name: string; t: number; rate: number } | undefined
  let idle = 0
  const calm = matchMedia("(prefers-reduced-motion: reduce)")
  return {
    play(name: string, rate: number) {
      if (MOTIONS[name]) motion = { name, t: 0, rate }
    },
    /** Advances by `dt` milliseconds. */
    step(dt: number, input: RigInput): RigState {
      // Gestures start from rest when the pose has a hand on the chin.
      const p0 = restIfHidden(input.pose)
      const target = POSES[motion && p0 === "chin" ? "rest" : p0]
      // Idle sway follows the bob: arms lag a beat behind the body.
      const sway = -5 * Math.sin(((input.bob - 0.35) / 4) * 2 * Math.PI)
      let off: Offsets = {}
      if (motion) {
        motion.t += dt * motion.rate
        const m = MOTIONS[motion.name]
        const p = motion.t / m.dur
        if (p >= 1) motion = undefined
        else off = m.at(p)
        idle = 0
      } else if (input.habits && input.pose === "rest") {
        idle += Math.min(dt, 50) / 1000
        off = idleHabit(idle, input.canLook)
      } else {
        idle = 0
      }
      // Reduced motion keeps the poses and drops the movement.
      if (calm.matches) off = {}
      const goal = {
        la: target.l.a + sway + (off.la ?? 0),
        lf: target.l.f + (off.lf ?? 0),
        ra: target.r.a + sway + (off.ra ?? 0),
        rf: target.r.f + (off.rf ?? 0),
      }
      const h = Math.min(dt, 50) / 1000
      for (const key of ["la", "lf", "ra", "rf"] as const) {
        const sp = springs[key]
        sp.v += (STIFF * (goal[key] - sp.x) - DAMP * sp.v) * h
        sp.x += sp.v * h
      }
      // Followed with a spring so a cut-off glance never snaps back.
      look.v += (140 * ((off.look ?? 0) - look.x) - 22 * look.v) * h
      look.x += look.v * h
      return {
        l: { a: springs.la.x, f: springs.lf.x },
        r: { a: springs.ra.x, f: springs.rf.x },
        fl: off.fl ?? 0,
        fr: off.fr ?? 0,
        body: {
          jump: off.jump ?? 0,
          squash: off.squash ?? 0,
          lean: off.lean ?? 0,
          look: look.x,
        },
      }
    },
  }
}

/** Outline colour: the face's ink, with a hint of the body colour. */
export const inkFor = (color: string) =>
  hex(rgb(color).map((v, i) => [25, 24, 39][i] * 0.85 + v * 0.06))
