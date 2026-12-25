import * as THREE from "three"
import { hold, wave } from "./frames"
import type { PixelModel } from "./model"
import {
  airborne,
  ball,
  box,
  cutout,
  grip,
  inkSheet,
  plump,
  press,
  put,
  type SceneMaker,
  shade,
  STEADY,
  strut,
  taper,
  TINT,
  v3,
} from "./stage"

/**
 * The two things Pixel works on: a phone in its paws and a small laptop on the
 * floor. Both sit below the face. What the work is about floats beside
 * Pixel as one large icon, since a screen can't be read at 40px.
 */
const { clamp, lerp, smoothstep } = THREE.MathUtils

/** The same number for the same step, so any moment can be redrawn. */
const pick = (n: number) => {
  const v = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return v - Math.floor(v)
}

// ── Icons ────────────────────────────────────────────────────────────────
interface Badge {
  body: THREE.Object3D
  /** How much of the drawing is done, 0 to 1, for icons that fill in. */
  fill?: (k: number) => void
  /** Follows a tap: 0 at rest, 1 pressed. */
  tap?: (k: number) => void
}
type Icon = (m: PixelModel) => Badge

/** The same drawing on the front and the back of something. */
function printed(
  body: THREE.Object3D,
  w: number,
  h: number,
  depth: number,
  paint: (ctx: CanvasRenderingContext2D, k: number) => void
): Badge {
  const group = new THREE.Group()
  group.add(body)
  const sheets = [1, -1].map((side) => {
    const ink = inkSheet(w, h)
    put(ink.mesh, 0, 0, side * (depth / 2 + 0.15))
    if (side < 0) ink.mesh.rotation.y = Math.PI
    group.add(ink.mesh)
    return ink
  })
  let shown = -1
  const fill = (k: number) => {
    const step = Math.round(k * 48) / 48
    if (step === shown) return
    shown = step
    for (const ink of sheets) ink.draw((ctx) => paint(ctx, step))
  }
  fill(1)
  return { body: group, fill }
}

const letterIcon: Icon = (m) =>
  printed(m.softPart(box(44, 31, 7, 3.2), TINT.paper), 42, 29, 7, (ctx) => {
    ctx.strokeStyle = TINT.ink
    ctx.lineWidth = 2.6
    ctx.beginPath()
    ctx.moveTo(-17, 10.5)
    ctx.lineTo(0, -3)
    ctx.lineTo(17, 10.5)
    ctx.stroke()
    ctx.fillStyle = TINT.red
    ctx.beginPath()
    ctx.arc(0, -3, 5, 0, 7)
    ctx.fill()
  })

const textIcon: Icon = (m) => {
  const s = new THREE.Shape()
  const [w, h, r] = [20, 13, 8]
  s.moveTo(-w + r, -h)
  // The tail points back down at the phone.
  s.lineTo(-9, -h)
  s.lineTo(-14, -h - 9)
  s.lineTo(1, -h)
  s.lineTo(w - r, -h)
  s.quadraticCurveTo(w, -h, w, -h + r)
  s.lineTo(w, h - r)
  s.quadraticCurveTo(w, h, w - r, h)
  s.lineTo(-w + r, h)
  s.quadraticCurveTo(-w, h, -w, h - r)
  s.lineTo(-w, -h + r)
  s.quadraticCurveTo(-w, -h, -w + r, -h)
  return printed(m.softPart(cutout(s, 8, 2), TINT.green), 40, 28, 8, (ctx) => {
    ctx.strokeStyle = TINT.paper
    ctx.lineWidth = 4.4
    for (const [y, to] of [
      [4.5, 12],
      [-4.5, 3],
    ]) {
      ctx.beginPath()
      ctx.moveTo(-12, y)
      ctx.lineTo(to, y)
      ctx.stroke()
    }
  })
}

const pageIcon: Icon = (m) =>
  printed(m.softPart(box(33, 40, 7, 3.2), TINT.paper), 31, 38, 7, (ctx, k) => {
    ctx.lineWidth = 3.8
    ;[TINT.red, TINT.ink, TINT.ink, TINT.ink].forEach((color, i) => {
      // The heading is always there, so it's a page from the first moment.
      const done = i ? clamp(k * 3 - (i - 1), 0, 1) : 1
      if (!done) return
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.moveTo(-9.5, 12 - i * 8)
      ctx.lineTo(lerp(-9.5, [5, 9.5, 9.5, 1][i], done), 12 - i * 8)
      ctx.stroke()
    })
  })

const pictureIcon: Icon = (m) =>
  printed(m.softPart(box(43, 36, 7, 3.2), TINT.paper), 41, 34, 7, (ctx, k) => {
    ctx.beginPath()
    ctx.roundRect(-16.5, -13, 33, 26, 3)
    ctx.clip()
    const scene = (sky: string, sun: string, hill: string) => {
      ctx.fillStyle = sky
      ctx.fillRect(-20, -20, 40, 40)
      ctx.fillStyle = sun
      ctx.beginPath()
      ctx.arc(7, 5, 5, 0, 7)
      ctx.fill()
      ctx.fillStyle = hill
      ctx.beginPath()
      ctx.ellipse(-6, -14, 15, 14, 0, 0, 7)
      ctx.ellipse(13, -15, 12, 10, 0, 0, 7)
      ctx.fill()
    }
    // A grey sketch of the same picture, then the colour sweeps across it.
    scene("#dfe4f3", "#ffffff", "#9aa5c9")
    ctx.beginPath()
    ctx.rect(-17, -14, 34 * k, 28)
    ctx.clip()
    scene(TINT.sky, TINT.gold, TINT.green)
  })

const codeIcon: Icon = (m) => {
  const group = new THREE.Group()
  group.add(m.softPart(box(44, 34, 8, 6), TINT.indigo))
  const ends = [-1, 1].map((s) => {
    const end = new THREE.Group()
    group.add(end)
    return { s, end }
  })
  for (const z of [4.6, -4.6]) {
    const line = (a: [number, number], b: [number, number]) =>
      strut(m, v3(...a, z), v3(...b, z), 2.2, TINT.paper, false)
    for (const { s, end } of ends)
      end.add(
        line([s * 8.5, 7.5], [s * 15, 0]),
        line([s * 15, 0], [s * 8.5, -7.5])
      )
    group.add(line([2.6, 9], [-2.6, -9]))
  }
  return {
    body: group,
    // The brackets nudge apart with every key.
    tap(k) {
      for (const { s, end } of ends) end.position.x = 2.2 * k * s
    },
  }
}

const cursorIcon: Icon = (m) => {
  const s = new THREE.Shape()
  const points: [number, number][] = [
    [-11, 19],
    [-11, -11],
    [-4, -4.6],
    [1, -16],
    [7.4, -13.2],
    [2.4, -2.2],
    [12, -1.8],
  ]
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)))
  s.closePath()
  const arrow = m.softPart(cutout(s, 10, 2.6), TINT.paper)
  arrow.scale.setScalar(1.12)
  return {
    body: arrow,
    tap(k) {
      arrow.scale.setScalar(1.12 * (1 - 0.2 * k))
    },
  }
}

/** A browser window: a coloured bar with its buttons, and a globe on the page. */
const browserIcon: Icon = (m) =>
  printed(m.softPart(box(46, 39, 7, 3.6), TINT.paper), 44, 37, 7, (ctx, k) => {
    ctx.beginPath()
    ctx.roundRect(-22, -18, 44, 36, 2.6)
    ctx.clip()
    ctx.fillStyle = TINT.indigo
    ctx.fillRect(-23, 9, 46, 10)
    ;[TINT.red, TINT.gold, TINT.green].forEach((color, i) => {
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(-16.5 + i * 6.4, 13.6, 2.3, 0, 7)
      ctx.fill()
    })
    ctx.translate(0, -4.6)
    ctx.fillStyle = TINT.sky
    ctx.strokeStyle = TINT.ink
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(0, 0, 10.4, 0, 7)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-10, 0)
    ctx.lineTo(10, 0)
    ctx.stroke()
    // The lines run round the globe, so it turns while Pixel searches.
    for (const turn of [k, k + 1]) {
      const x = 10.4 * Math.cos((Math.PI * turn) / 2)
      ctx.beginPath()
      ctx.ellipse(
        0,
        0,
        Math.abs(x),
        10.4,
        0,
        x > 0 ? -Math.PI / 2 : Math.PI / 2,
        x > 0 ? Math.PI / 2 : Math.PI * 1.5
      )
      ctx.stroke()
    }
  })

/** An open folder with a page inside that peeks out and slides back. */
const folderIcon: Icon = (m) => {
  const group = new THREE.Group()
  const back = new THREE.Shape()
  ;[
    [-21, -15],
    [21, -15],
    [21, 11],
    [1, 11],
    [-3.5, 16],
    [-21, 16],
  ].forEach(([x, y], i) => (i ? back.lineTo(x, y) : back.moveTo(x, y)))
  back.closePath()
  const page = printed(
    m.softPart(box(33, 26, 2.6, 1.2), TINT.paper),
    31,
    24,
    2.6,
    (ctx) => {
      ctx.lineWidth = 2.6
      ;[TINT.red, TINT.ink].forEach((color, i) => {
        ctx.strokeStyle = color
        ctx.beginPath()
        ctx.moveTo(-10, 7.5 - i * 5.5)
        ctx.lineTo(i ? 10 : 4, 7.5 - i * 5.5)
        ctx.stroke()
      })
    }
  )
  const front = put(m.softPart(box(47, 25, 4.4, 2.1), TINT.gold), 0, -5.5, 5)
  front.rotation.x = 0.14
  group.scale.setScalar(0.9)
  group.add(
    put(m.softPart(cutout(back, 4.4, 1.6), "#eda75f"), 0, 0, -3.4),
    page.body,
    front
  )
  return {
    body: group,
    fill(k) {
      page.body.position.y = 8 + 4.5 * Math.sin(k * 2 * Math.PI)
    },
  }
}

/**
 * Floats an icon beside Pixel. It never leaves, so one glance at any moment says
 * what the work is. `jump` lifts it when something is sent.
 */
function hover(
  icon: THREE.Object3D,
  t: number,
  at: THREE.Vector3,
  jump = 0,
  spin = 0
) {
  put(icon, at.x, at.y + 1.6 * Math.sin(t * 2.4) + 5 * jump, at.z)
  icon.scale.setScalar(1 + 0.1 * jump)
  icon.rotation.set(
    0,
    0.2 * Math.sin(t * 1.7) + spin,
    (-0.08 - 0.1 * jump) * Math.sign(at.x)
  )
}

// ── Phone ────────────────────────────────────────────────────────────────
const SEND = {
  loop: 4.6,
  typing: 2.61,
  press: 2.95,
  flip: [4.1, 4.55],
} as const

/** Far enough back that the phone's outline never cuts into the body. */
const BEHIND_PHONE = 24

/** Held up beside the face in one paw, the screen turned in toward the eyes. */
const HELD = { x: 55, y: 47, z: 28, turn: 0.5, roll: -0.12 }

const phone =
  (kind: "page" | "mail" | "picture", ...icons: Icon[]): SceneMaker =>
  (m) => {
    const group = new THREE.Group()
    const body = put(new THREE.Group(), HELD.x, HELD.y, HELD.z)
    body.rotation.order = "YXZ"
    body.rotation.set(0.14, HELD.turn, HELD.roll)
    const screen = inkSheet(16, 28)
    screen.mesh.rotation.y = Math.PI
    const bump = m.propPart(plump(9, 9, 2.6, 4), TINT.haze, false)
    body.add(
      m.softPart(box(20, 33, 4.6, 2.2), TINT.indigo),
      put(screen.mesh, 0, 0, -2.45),
      put(bump, -4, 10, 2.6)
    )
    for (const [x, y] of [
      [-5.9, 11.8],
      [-2.2, 8.2],
    ])
      body.add(put(m.propPart(ball(1.5), TINT.ink, false), x, y, 3.6))
    // Icons sit inside a holder that keeps their own size out of the motion.
    const made = icons.map((icon) => {
      const g = new THREE.Group()
      const badge = icon(m)
      g.add(m.joinParts(airborne(badge.body), 8))
      group.add(g)
      return { g, badge }
    })
    group.add(m.joinParts(body, BEHIND_PHONE))
    const kit = { id: "phone", icons: made.map(({ g }) => g) }
    body.updateMatrix()
    const on = (x: number, y: number, z = -2.6) =>
      v3(x, y, z).applyMatrix4(body.matrix)
    return {
      group,
      kit,
      view: { turn: -8, tilt: 6, focus: [-5, 64, 10], units: STEADY },
      at(t) {
        const p = t % SEND.loop
        const n = Math.floor(t / SEND.loop) % made.length
        const typing = p < SEND.typing
        const every = 0.29
        const beat = Math.floor(p / every)
        const q = p / every - beat
        const press = hold(p, 2.75, SEND.press, 3.05, 3.25)
        // One tap for each letter, then a longer press to send.
        const tap = typing ? Math.sin(Math.PI * clamp(q, 0, 1)) ** 2 : press
        const side = beat % 2 ? 1 : -1
        // Wide bodies hold it further out, clear of their side.
        body.position.x = clamp(m.beside(1, HELD.y, 5, 16, 4), HELD.x, 58)
        // The phone rocks in the paw with every tap, one side then the other.
        body.position.y = HELD.y - 0.9 * tap
        body.rotation.z = HELD.roll + (typing ? 0.05 * side : 0.03) * tap
        body.updateMatrix()

        const sent = p > SEND.press + 0.05
        screen.draw((ctx) => {
          ctx.fillStyle = "#f3f5ff"
          ctx.beginPath()
          ctx.roundRect(-8, -14, 16, 28, 1.8)
          ctx.fill()
          const typed = sent ? 0 : Math.min(6, beat + (q > 0.5 ? 1 : 0))
          ctx.lineWidth = 1.7
          for (let i = 0; i < typed; i++) {
            const row = Math.floor(i / 2)
            const x = -6 + (i % 2) * 6
            ctx.strokeStyle =
              kind === "picture"
                ? [TINT.sky, TINT.green, TINT.gold][row]
                : TINT.ink
            ctx.lineWidth = kind === "picture" ? 3.4 : 1.7
            ctx.beginPath()
            ctx.moveTo(x, 10 - row * 3.6)
            ctx.lineTo(x + 4.4, 10 - row * 3.6)
            ctx.stroke()
          }
          ctx.fillStyle = sent ? TINT.green : TINT.red
          ctx.beginPath()
          ctx.roundRect(1.5, -3.8, 5.5, 3.6, 1.8)
          ctx.fill()
          ctx.fillStyle = "#cfd6f2"
          for (let r = 0; r < 3; r++)
            for (let c = 0; c < 4; c++)
              ctx.fillRect(-7 + c * 3.6, -7.4 - r * 2.7, 3, 2)
        })
        const proud = hold(p, 3.05, 3.4, 4, 4.5)
        const flick = hold(p, 3.05, 3.2, 3.3, 3.6)
        // Turns over to the next one, which takes its place while edge-on.
        const flip = smoothstep(p, SEND.flip[0], SEND.flip[1])
        const next = flip >= 0.5
        const shown = next ? (n + 1) % made.length : n
        const done = next ? 0 : clamp(p / SEND.typing, 0, 1)
        // Up beside the top of the head, a bit smaller where ears are in the way.
        const high = 112 + m.room
        let x = m.beside(-1, high, 22, 19, 8)
        const size = x < -64 - m.room / 2 ? 0.85 : 1
        if (size < 1)
          x = Math.max(-62 - m.room / 2, m.beside(-1, high, 19, 16, 6))
        made.forEach(({ g, badge }, i) => {
          g.visible = i === shown
          badge.fill?.(done)
          hover(
            g,
            t,
            v3(Math.min(-46, x), high, 24),
            hold(p, 3, 3.25, 3.35, 3.8),
            Math.PI * (next ? flip - 1 : flip)
          )
          g.scale.multiplyScalar(size)
        })
        return {
          body: {
            // The free arm keeps time with the taps and cheers when it is sent.
            la: lerp(-60 + 3 * wave(p, 1.16) * (typing ? 1 : 0), 6, proud),
            lf: lerp(0.12, 0.05, proud),
            lb: 70 * proud,
            turn: lerp(13, 3, proud),
            nod: lerp(3, -2, proud) + (typing ? 0.8 * tap : 0),
            lean: lerp(2, -1, proud),
            squash: 0.05 * hold(p, 2.75, 2.95, 3, 3.2) - 0.045 * flick,
          },
          gaze: [lerp(4, -3.5, proud), lerp(-1, 4, proud)],
          r: grip(on(-0.5, -14, 6.5), [0.5, 0.42, 0.7], { from: 32, root: 66 }),
        }
      },
    }
  }

export const drafting = phone("page", pageIcon)
export const emailing = phone("mail", letterIcon)
export const texting = phone("mail", textIcon)
export const picturing = phone("picture", pictureIcon)

// ── Laptop ───────────────────────────────────────────────────────────────
type Job = "code" | "browse" | "search" | "read"
const BASE = { z: 55, w: 42, d: 26, y: 2.8 }
const PAD = { x: 5, z: 46.8 }
const TRAVEL = 1.3
const BEAT = 0.4

const laptop =
  (job: Job, icon: Icon): SceneMaker =>
  (m) => {
    /** One paw on the trackpad instead of both on the keys. */
    const onPad = job === "browse" || job === "read"
    const group = new THREE.Group()
    const deck = BASE.y + 2
    group.add(
      shade(0, BASE.z + 4, 25, 18),
      put(
        m.softPart(box(BASE.w, 4, BASE.d, 1.9), TINT.shell),
        0,
        BASE.y,
        BASE.z
      )
    )
    const keys: { cap: THREE.Object3D; x: number; z: number }[] = []
    for (let row = 0; row < 3; row++)
      for (let i = 0; i < 7; i++) {
        const geo = taper(box(4.4, 2.6, 4, 0.9), 0.14)
        const accent = row === 1 && i === 0
        const cap = m.propPart(geo, accent ? TINT.coral : TINT.haze, false)
        const x = (i - 3) * 5.3
        const z = BASE.z + 9 - row * 4.9
        group.add(put(cap, x, deck + 0.6, z))
        keys.push({ cap, x, z })
      }
    const pad = m.propPart(box(13, 0.8, 6.6, 0.38), TINT.haze, false)
    group.add(put(pad, 0, deck + 0.2, PAD.z - 0.6))
    // The lid leans back from a hinge along the far edge.
    const lid = put(new THREE.Group(), 0, deck, BASE.z + BASE.d / 2 - 0.5)
    lid.rotation.x = 0.5
    const screen = inkSheet(37, 23)
    screen.mesh.rotation.y = Math.PI
    lid.add(
      put(m.softPart(box(BASE.w, 28, 3.6, 1.7), TINT.shell), 0, 14, 0),
      put(screen.mesh, 0, 14.4, -1.95),
      put(m.propPart(plump(8, 8, 2, 2), TINT.coral, false), 0, 14.5, 1.9)
    )
    const badge = icon(m)
    const float = new THREE.Group()
    float.add(m.joinParts(airborne(badge.body), 8))
    group.add(lid, float)

    const rest = deck + 1.9
    /** A paw hopping from key to key on its own half. */
    const type = (t: number, shift: number, side: -1 | 1) => {
      const beat = t / BEAT + shift
      const n = Math.floor(beat)
      const p = beat - n
      const mine = keys.filter((k) => k.x * side > 8 && k.z < BASE.z + 7)
      const key = (i: number) =>
        mine[Math.floor(pick(i + (side < 0 ? 0 : 57)) * mine.length)]
      const [from, to] = [key(n), key(n + 1)]
      const go = smoothstep(p, 0.05, 0.5)
      const push = smoothstep(p, 0.5, 0.68) - smoothstep(p, 0.84, 1)
      return {
        push,
        at: v3(
          lerp(from.x, to.x, go),
          rest + 0.5 + 3 * Math.sin(Math.PI * go) - (TRAVEL + 0.5) * push,
          lerp(from.z, to.z, go)
        ),
      }
    }
    /** Where the cursor is, each way from -1 to 1, and whether it's clicking. */
    const aim = (t: number) => {
      if (job === "read") {
        // Strokes the pad to scroll, then goes back for more.
        const p = (t % 2) / 2
        const y = 1 - 2 * (smoothstep(p, 0.1, 0.5) - smoothstep(p, 0.7, 1))
        return { x: 0, y, click: 0 }
      }
      const every = 2.2
      const n = Math.floor(t / every)
      const p = (t % every) / every
      const go = smoothstep(p, 0.1, 0.5)
      const at = (i: number) => [pick(i) * 2 - 1, pick(i + 31) * 2 - 1]
      const [a, b] = [at(n), at(n + 1)]
      return {
        x: lerp(a[0], b[0], go),
        y: lerp(a[1], b[1], go),
        click: hold(p, 0.62, 0.68, 0.72, 0.8),
      }
    }

    const draw = (t: number) =>
      screen.draw((ctx) => {
        ctx.beginPath()
        ctx.roundRect(-18.5, -11.5, 37, 23, 1.6)
        ctx.clip()
        ctx.fillStyle = job === "code" ? "#1c2444" : "#eef2ff"
        ctx.fillRect(-19, -12, 38, 24)
        if (job === "code") {
          // One more piece for every key pressed.
          const typed = Math.floor((t / BEAT) * 2) % 30
          ctx.lineWidth = 1.7
          for (let i = 0; i <= typed; i++) {
            const row = Math.floor(i / 5)
            const x = -15.5 + (row % 3) * 2 + (i % 5) * 5.4
            const colors = [TINT.coral, "#8fe3c0", TINT.gold, "#b9c4ff"]
            ctx.strokeStyle = colors[Math.floor(pick(i) * 4)]
            ctx.beginPath()
            ctx.moveTo(x, 8.4 - row * 3.3)
            ctx.lineTo(x + 3.4, 8.4 - row * 3.3)
            ctx.stroke()
          }
          return
        }
        ctx.fillStyle = TINT.indigo
        ctx.fillRect(-19, 8, 38, 4)
        if (job === "search") {
          // Types into the search box, then the results come in.
          const p = t % 6
          const typed = clamp(p / 2, 0, 1)
          const bar = (y: number, to: number, color: string, wide = 1.7) => {
            ctx.strokeStyle = color
            ctx.lineWidth = wide
            ctx.beginPath()
            ctx.moveTo(-13, y)
            ctx.lineTo(to, y)
            ctx.stroke()
          }
          bar(3.6, 13, "#ffffff", 5)
          bar(3.6, lerp(-13, 5, typed), TINT.ink)
          for (let i = 0; i < 3; i++)
            if (p > 2.4 + i * 0.35)
              bar(-1.8 - i * 3.6, [10, 5, 8][i], i ? "#8f9bc8" : TINT.coral)
          return
        }
        if (job === "read") {
          // A long page that scrolls with every stroke.
          const at = Math.floor(t / 2) + smoothstep((t % 2) / 2, 0.1, 0.5)
          ctx.beginPath()
          ctx.rect(-19, -12, 38, 19)
          ctx.clip()
          ctx.lineWidth = 1.7
          for (let i = Math.floor(at * 2); i < at * 2 + 7; i++) {
            const y = 5 - (i - at * 2) * 3.4
            ctx.strokeStyle = i % 5 ? "#8f9bc8" : TINT.coral
            ctx.beginPath()
            ctx.moveTo(-14, y)
            ctx.lineTo(i % 5 ? 6 + 8 * pick(i) : 2, y)
            ctx.stroke()
          }
          return
        }
        ctx.fillStyle = TINT.gold
        ctx.fillRect(4, -5, 11, 10)
        ctx.strokeStyle = "#8f9bc8"
        ctx.lineWidth = 1.7
        for (let i = 0; i < 4; i++) {
          ctx.beginPath()
          ctx.moveTo(-15, 4.4 - i * 3.6)
          ctx.lineTo(i % 2 ? -4 : 0, 4.4 - i * 3.6)
          ctx.stroke()
        }
        const { x, y, click } = aim(t)
        ctx.translate(-x * 14, y * 7)
        ctx.scale(1 - 0.2 * click, 1 - 0.2 * click)
        ctx.fillStyle = TINT.ink
        ctx.beginPath()
        for (const [px, py] of [
          [0, 0],
          [0, -5],
          [1.4, -3.8],
          [3.7, -3.6],
        ])
          ctx.lineTo(px, py)
        ctx.closePath()
        ctx.fill()
      })

    return {
      group,
      kit: { id: "laptop", icons: [float] },
      view: { turn: -30, tilt: 9, focus: [-6, 52, 20], units: STEADY },
      at(t) {
        // Reading keeps the other paw still on the edge of the keys.
        const l =
          job === "read"
            ? { push: 0, at: v3(-13, rest + 0.3, BASE.z - 1) }
            : type(t, 0, -1)
        const { x, y, click } = aim(t)
        const r = !onPad
          ? type(t, 0.5, 1)
          : {
              push: click,
              at: v3(PAD.x + 1.5 * x, deck + 1 - 0.3 * click, PAD.z + 1.6 * y),
            }
        // Keys go down exactly as far as the paw on them pushes.
        for (const key of keys) {
          let low = rest
          for (const { at } of onPad ? [l] : [l, r])
            if (Math.hypot(at.x - key.x, at.z - key.z) < 2.6)
              low = Math.min(low, at.y)
          key.cap.position.y = deck + 0.6 - clamp(rest - low, 0, TRAVEL)
        }
        pad.position.y = deck + 0.2 - 0.3 * (onPad ? click : 0)
        draw(t)
        // Round bellies push it further out, so the arms have room.
        const room = clamp(m.beside(1, 28, 0, 0, 1) - 43, 0, 9)
        group.position.z = room
        for (const { at } of [l, r]) at.z += room
        const p = t % 6
        // Clear of any hat. The big cursor goes where the small one on the screen goes.
        const roam = job === "browse" ? 1 : 0
        const up = 86 + 0.4 * m.room
        const aside = -56 - m.room / 2
        hover(float, t, v3(aside + 3 * x * roam, up - 4 * y * roam, 48))
        badge.tap?.(onPad ? click : Math.max(l.push, r.push))
        if (job === "search" || job === "read") badge.fill?.((t / 3) % 1)
        const glance = hold(p, 0.35, 0.8, 1.3, 1.8)
        const dip = l.push + (onPad ? 0 : r.push)
        return {
          body: {
            sit: 1,
            nod: 4 + 0.8 * dip - 5 * glance,
            lean: onPad ? 1.2 * x : 1.2 * (l.push - r.push),
            turn: 1.5 * wave(t, 5) - 7 * glance,
            squash: 0.008 * dip,
          },
          gaze: [
            -4 * glance +
              (job === "browse"
                ? -1.6 * x
                : job === "read"
                  ? 2.4 * Math.sin(t * 3.4)
                  : 0) *
                (1 - glance),
            lerp(-4, 4, glance),
          ],
          l: press(l.at, [0.1, -0.55, 0.75], { from: 26, root: 34 }),
          r: press(r.at, [-0.1, -0.55, 0.75], { from: 26, root: 34 }),
        }
      },
    }
  }

export const coding = laptop("code", codeIcon)
export const browsing = laptop("browse", cursorIcon)
export const reading = laptop("read", folderIcon)
export const webSearch = laptop("search", browserIcon)
