import * as THREE from "three"
import type { Mouth } from "./faces"
import { hold } from "./frames"
import type { Touch } from "./model"
import {
  airborne,
  ball,
  between,
  put,
  type SceneMaker,
  STEADY,
  TINT,
  touch,
  v3,
} from "./stage"

/**
 * Pixel blows a bubble that gets too big and pops all over its face. It stands
 * there for a moment, blinks through the gum, wipes it off with one paw and
 * then the other, finds a bit it missed, and eats that.
 *
 * It is a joke that Pixel has to itself. The paws stay on the face and below
 * the top of the head, so that nobody takes it for a hand going up.
 */

const { lerp, smoothstep } = THREE.MathUtils

const PINK = "#ffb3cd"
const ROSE = "#d9759c"
const GLOSS = "#ffe3ec"
/** How high the lips are. */
const LIPS = 30.5
/** The biggest that the bubble gets. */
const FULL = 19

// When each thing happens, in seconds.
const BLOW = 1.5
const POP = 4.6
/** One paw wipes its own half of the face, and then the other does. */
const WIPES = [
  { side: -1, from: 6.1, to: 7 },
  { side: 1, from: 7.1, to: 8 },
] as const
/** It notices the bit that is left, picks it off and eats it. */
const NOTICE = 8.3
const PICK = 9.1
const EAT = 9.6
/** Seconds that all of it takes. */
export const GUM = 11.2

type Dot = readonly [x: number, y: number]
/** Where a paw rubs, from the middle of the face to its own side. */
const RUB: Dot[] = [
  [-3, 39],
  [20, 40],
  [28, 52],
  [2, 61],
  [4, 69],
  [25, 74],
]
/** The bit it misses, over an eye. */
const MISSED: Dot = [-15, 35.5]

const alongRub = (k: number): Dot => {
  const at = Math.min(0.9999, Math.max(0, k)) * (RUB.length - 1)
  const i = Math.floor(at)
  const [a, b] = [RUB[i], RUB[i + 1]]
  const f = smoothstep(at - i, 0, 1)
  return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)]
}
const wiped = (t: number, { from, to }: (typeof WIPES)[number]) =>
  THREE.MathUtils.clamp((t - from) / (to - from), 0, 1)

/** Chews, blows with its lips together, is not amused, and chews on. */
export const gumMouth = (t: number): Mouth | undefined => {
  if (t < 0.2 || t > GUM - 0.7) return undefined
  if (t > EAT + 0.25 || t < BLOW - 0.15)
    return Math.floor(t / 0.36) % 2 ? "chewLeft" : "chewRight"
  return t < POP || t > EAT - 0.15 ? "pursed" : "flat"
}

/** Eyes shut as it pops. Then two slow blinks, and one for each paw. */
export const gumShut = (t: number) =>
  Math.max(
    hold(t, POP - 0.04, POP, POP + 0.42, POP + 0.52),
    hold(t, POP + 0.9, POP + 0.98, POP + 1.02, POP + 1.12),
    hold(t, POP + 1.2, POP + 1.28, POP + 1.32, POP + 1.42),
    ...WIPES.map(({ from, to }) =>
      hold(t, from, from + 0.1, to - 0.3, to - 0.1)
    )
  )

/** Where Pixel looks: at the bubble, and then up at what it missed. */
const looks = (t: number): [x: number, y: number] => {
  const up = hold(t, NOTICE, NOTICE + 0.2, PICK + 0.1, EAT - 0.1)
  const down = hold(t, BLOW - 0.3, BLOW + 0.2, POP - 0.1, POP)
  return [-3 * up, 4.5 * up - 2 * down]
}

/** The splat on the face: [x from the middle, y, size]. */
const SPLAT = [
  [0, 58, 21],
  [-17, 52, 15],
  [17, 54, 15],
  [-9, 41, 10],
  [10, 40, 11],
  [-27, 61, 8],
  [28, 46, 7],
  [25, 66, 9],
  [-16, 72, 9],
  [5, 77, 9],
]
/** Bits that flew further. */
const SPOTS = [
  [-34, 47, 3],
  [36, 57, 3.2],
  [20, 32, 2.6],
  [-28, 74, 2.4],
]
/** Where it runs down a little: [x, y, size, how far]. */
const DRIPS = [
  [-19, 77, 4, 7],
  [9, 83, 4, 6],
  [27, 72, 3.4, 8],
]

let layer: CanvasRenderingContext2D | undefined

/** Paints the gum on the face as it is at `t`. */
export function gumOver(
  ctx: CanvasRenderingContext2D,
  t: number,
  keep: number
) {
  if (t < POP || t >= EAT || keep <= 0) return
  const { width } = ctx.canvas
  layer ??= document.createElement("canvas").getContext("2d")!
  if (layer.canvas.width !== width)
    layer.canvas.width = layer.canvas.height = width
  const g = layer
  g.setTransform(1, 0, 0, 1, 0, 0)
  g.clearRect(0, 0, width, width)
  g.setTransform(ctx.getTransform())
  // It stays where it landed while the eyes go up.
  const [gx, gy] = looks(t)
  g.translate(60 - gx, gy)
  g.lineCap = g.lineJoin = "round"

  // It bursts out, springs back a little and stays.
  const burst =
    keep *
    (lerp(0.35, 1.1, smoothstep(t, POP, POP + 0.09)) -
      0.1 * smoothstep(t, POP + 0.09, POP + 0.25))
  const sag = smoothstep(t, POP + 0.2, WIPES[0].from + 0.4)
  const [left, right] = WIPES.map((w) => wiped(t, w))
  const over = (x: number) => (x < 0 ? left : right)
  const dot = (x: number, y: number, r: number) => {
    g.beginPath()
    g.arc(x * burst, 58 + (y - 58) * burst, Math.max(0, r), 0, 7)
    g.fill()
  }
  const gum = (edge: number) => {
    for (const [x, y, r] of SPLAT) dot(x, y, r * burst + edge)
    for (const [x, y, r] of SPOTS) {
      const k = keep * (1 - smoothstep(over(x), 0.4, 0.8))
      if (k > 0) dot(x, y, r * k + edge * k)
    }
    for (const [x, y, r, far] of DRIPS) {
      g.lineWidth = 2 * (r * burst + edge)
      g.beginPath()
      const top = 58 + (y - 8 - 58) * burst
      g.moveTo(x * burst, top)
      g.lineTo(x * burst, top + (8 + far * sag) * keep * Math.min(1, burst))
      g.stroke()
    }
  }
  if (right < 1) {
    g.fillStyle = g.strokeStyle = ROSE
    gum(1.5)
    rub(g, 25)
    g.fillStyle = g.strokeStyle = PINK
    gum(0)
    // Wiping leaves the same edge that it has elsewhere.
    g.globalCompositeOperation = "source-atop"
    g.strokeStyle = ROSE
    rub(g, 28, "source-atop")
    g.strokeStyle = GLOSS
    g.lineWidth = 3 * keep
    g.beginPath()
    g.moveTo(-24 * burst, 49)
    g.quadraticCurveTo(-22 * burst, 42, -15 * burst, 38)
    g.moveTo(14 * burst, 34)
    g.lineTo(15 * burst, 34)
    g.stroke()
    rub(g, 25)
  }
  g.globalCompositeOperation = "source-over"
  // The bit that is missed belongs to the splat until that has gone.
  const [mx, my] = MISSED
  const bit = keep * smoothstep(left, 0, 0.1) * (t < PICK ? 1 : 0)
  if (bit > 0) {
    g.fillStyle = ROSE
    blob(g, mx, my, 5.9 * bit)
    g.fillStyle = PINK
    blob(g, mx, my, 4.4 * bit)
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.drawImage(layer.canvas, 0, 0)

  /** Everywhere that the paws have been. */
  function rub(
    g: CanvasRenderingContext2D,
    wide: number,
    how: GlobalCompositeOperation = "destination-out"
  ) {
    const was = g.globalCompositeOperation
    g.globalCompositeOperation = how
    for (const { side, k } of [
      { side: -1, k: left },
      { side: 1, k: right },
    ]) {
      if (k <= 0) continue
      // The last of it goes with the paw.
      g.save()
      g.beginPath()
      // Each takes its own half, up to an uneven line down the middle.
      const past = 5 + (wide - 25) / 2
      g.moveTo(side * 60, 0)
      for (let y = 0; y <= 120; y += 2)
        g.lineTo(
          -side * (past + 3 * Math.sin(y * 0.21) + 1.5 * Math.sin(y * 0.47)),
          y
        )
      g.lineTo(side * 60, 120)
      g.clip()
      g.lineWidth = wide + 26 * smoothstep(k, 0.55, 1)
      g.beginPath()
      for (let i = 0; i <= 30; i++) {
        const [x, y] = alongRub((k * i) / 30)
        g.lineTo(side * x, y)
      }
      g.stroke()
      g.restore()
      if (k === 1 && how === "destination-out")
        g.clearRect(side < 0 ? -60 : 0, 0, 60, 120)
    }
    g.globalCompositeOperation = was
  }
}
const blob = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.beginPath()
  g.ellipse(x, y, r * 1.15, r, 0.3, 0, 7)
  g.fill()
}

/** Points on the face are measured down from the top, and scenes go up. */
const TOP = 105

/**
 * The bubble, the paws, and the gum that they come away with. A deeper pink
 * goes round it, as a dark line across the face would look like a mouth.
 */
export const gum: SceneMaker = (m) => {
  const group = new THREE.Group()
  const lump = (r: number) => {
    const o = m.propPart(ball(r), PINK, false)
    const edge = new THREE.Mesh(
      ball(r * 1.07),
      new THREE.MeshBasicMaterial({ color: ROSE, side: THREE.BackSide })
    )
    edge.userData.own = true
    o.add(edge)
    group.add(airborne(o))
    return o
  }
  const bubble = lump(12)
  bubble.add(
    put(m.propPart(ball(2.3), TINT.paper, false), -4.6, 5, 8.6),
    put(m.propPart(ball(1.1), TINT.paper, false), -7, 1.2, 8.7)
  )
  const stuck = { "-1": lump(5), "1": lump(5) }

  /** A paw flat on the face, at a point measured like the face is. */
  const onFace = (side: -1 | 1, [x, y]: Dot, w: number): Touch => {
    const up = TOP - y
    return touch(
      // It comes round the side of the head and goes back that way.
      v3(x + side * 24 * (1 - w), up, m.skinAt(x, up) + 7 + 10 * (1 - w)),
      [-side * 0.62, 0.62, 0.1],
      {
        w,
        from: 26,
        root: 58,
      }
    )
  }
  return {
    group,
    view: { turn: 0, tilt: 0, focus: [0, 54, 0], units: STEADY },
    at(t) {
      const puffs = [0, 1, 2].map((n) => BLOW + n * 0.95)
      const [a, b, c] = puffs.map((from) => smoothstep(t, from, from + 0.7))
      const size = (0.36 * a + 0.5 * b + 0.72 * c) * (FULL / 12 / 1.58)
      const blow = puffs.reduce(
        (sum, from) =>
          sum + hold(t, from - 0.15, from + 0.2, from + 0.4, from + 0.8),
        0
      )
      // It quivers more and more.
      const wobble = 0.03 * Math.sin(t * 9) * size
      bubble.visible = size > 0.03 && t < POP
      const s = Math.max(0.03, size)
      bubble.scale.set(s * (1 - wobble), s * (1 + wobble), s)
      const [gx, gy] = looks(t)
      const lips = LIPS + Math.min(0, gy)
      const r = 12 * s
      const y = lips - 0.25 * r
      put(bubble, 0, y, m.beside(1, y, 0, 0, 1) + 0.75 * r)

      const paw = (side: -1 | 1) => {
        const wipe = WIPES[side < 0 ? 0 : 1]
        const k = wiped(t, wipe)
        const [x, down] = alongRub(k)
        const on = hold(t, wipe.from - 0.35, wipe.from, wipe.to, wipe.to + 0.35)
        let to = onFace(side, [side * x, down], on)
        let gum =
          0.9 * k * hold(t, wipe.from, wipe.from, wipe.to, wipe.to + 0.3)
        if (side < 0 && t > NOTICE) {
          // Up to the bit it missed, and into the mouth with it.
          to = between(
            onFace(side, MISSED, 1),
            onFace(side, [-5, TOP - LIPS], 1),
            smoothstep(t, PICK + 0.1, EAT)
          )
          to.w = hold(t, PICK - 0.45, PICK, EAT + 0.1, EAT + 0.55)
          gum = t < PICK ? 0 : 0.9 * (1 - smoothstep(t, EAT, EAT + 0.12))
        }
        const o = stuck[side < 0 ? "-1" : "1"]
        o.visible = gum > 0.05
        o.scale.setScalar(Math.max(0.05, gum))
        put(o, to.at.x, to.at.y + 2, to.at.z + 2)
        return to.w ? to : undefined
      }
      const [l, rr] = [paw(-1), paw(1)]
      const start = hold(t, POP, POP + 0.08, POP + 0.12, POP + 0.5)
      const chew = Math.max(
        hold(t, 0.2, 0.4, BLOW - 0.4, BLOW - 0.1),
        hold(t, EAT + 0.2, EAT + 0.4, GUM - 0.9, GUM - 0.6)
      )
      const rubs = WIPES.map(({ from, to }) =>
        hold(t, from - 0.2, from + 0.1, to - 0.1, to + 0.2)
      )
      const up = hold(t, NOTICE, NOTICE + 0.25, PICK + 0.1, EAT)
      return {
        body: {
          turn: 0,
          lean: 3 * (rubs[0] - rubs[1]) - 2 * up,
          shift: 0,
          nod: 1.5 * blow - 5 * start - 4 * up + 2 * (rubs[0] + rubs[1]),
          squash:
            0.02 * blow -
            0.05 * start +
            0.012 * chew * Math.sin((t * 2 * Math.PI) / 0.36),
        },
        gaze: [gx, gy],
        l,
        r: rr,
      }
    },
  }
}
