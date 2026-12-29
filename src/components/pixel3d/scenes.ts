import * as THREE from "three"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import { faceFor } from "./faces"
import { type Frame, hold, wave } from "./frames"
import { PixelModel } from "./model"
import {
  airborne,
  ball,
  between,
  box,
  cutout,
  grip,
  plump,
  press,
  put,
  rod,
  type SceneMaker,
  shade,
  STEADY,
  strut,
  TINT,
  touch,
  v3,
} from "./stage"

const { smoothstep, lerp, clamp } = THREE.MathUtils
const lathe = (points: [number, number][]) =>
  new THREE.LatheGeometry(
    new THREE.SplineCurve(
      points.map(([x, y]) => new THREE.Vector2(x, y))
    ).getPoints(40),
    36
  )
/** A mark that stands out from both sides of a flat thing. */
const bothSides = (
  add: (front: number) => THREE.Object3D[],
  depth: number
): THREE.Object3D[] => [...add(depth), ...add(-depth)]

// ── Workflow ─────────────────────────────────────────────────────────────
/** Far enough back that a block's outline never crosses the hand on it. */
const BEHIND_BLOCK = 22
const STACK = { loop: 10.4, each: 1.55 }
export const blocks: SceneMaker = (m) => {
  const group = new THREE.Group()
  const SIZE = 12
  /** Room for an outline between two blocks. */
  const GAP = 5
  const from = [v3(47, 0, 48), v3(32, 0, 54), v3(17, 0, 57)]
  const to = v3(58, 0, 33)
  const cubes = [TINT.coral, TINT.green, TINT.gold].map((color) => {
    const cube = m.joinParts(
      m.softPart(box(SIZE, SIZE, SIZE, 3.4), color),
      BEHIND_BLOCK
    )
    group.add(cube)
    return cube
  })
  const under = shade(to.x, to.z, 11, 10)
  group.add(under)
  const shades = from.map((f) => {
    const s = shade(f.x, f.z, 10, 9)
    group.add(s)
    return s
  })
  const base = SIZE / 2 + 1.5
  return {
    group,
    view: { turn: -16, tilt: 13, focus: [8, 48, 14], units: STEADY },
    at(t) {
      const loop = t % STACK.loop
      // Up it goes, a look at it, then the same moves back again.
      const p =
        loop < 6.2 ? Math.min(loop, 4.65) : 4.65 * (1 - (loop - 6.2) / 4.2)
      const i = Math.min(2, Math.floor(p / STACK.each))
      const q = p / STACK.each - i
      const wobble = Math.sin(loop * 11) * hold(loop, 4.7, 4.8, 4.9, 5.7) * 0.8
      const rest = (n: number) =>
        v3(to.x + wobble * n, base + n * (SIZE + GAP), to.z)
      const start = (n: number) => from[n].clone().setY(base)
      cubes.forEach((cube, n) => {
        const go = n < i ? 1 : n > i ? 0 : smoothstep(q, 0.32, 0.8)
        cube.position.copy(start(n)).lerp(rest(n), go)
        // Round the front and under the chin, then up onto the tower.
        cube.position.y = lerp(base, rest(n).y, smoothstep(go, 0.46, 0.82))
        cube.position.y += 5 * Math.sin(Math.PI * go)
        cube.position.z += 6 * Math.sin(Math.PI * go)
        shades[n].visible = go < 0.2
      })
      under.visible = i > 0 || q > 0.6
      const top = (at: THREE.Vector3) =>
        press(at.clone().setY(at.y + SIZE / 2 + 0.6), [0.1, -0.6, 0.72])
      const idle = touch(v3(34, 20, 54), [0.1, -0.6, 0.75])
      const before = i ? top(rest(i - 1)) : idle
      const here = top(cubes[i].position)
      const reachFor = smoothstep(q, 0, 0.3)
      const r =
        q < 0.3
          ? between(before, top(start(i)), reachFor, 8)
          : between(here, top(rest(i)), 0)
      const after = loop > 4.65 && loop < 6.2
      const relax = after ? hold(loop, 4.7, 5, 5.8, 6.2) : 0
      const x = r.at.x
      return {
        body: {
          turn: clamp(x * 0.35, -10, 18),
          nod: 1,
          lean: clamp(x * 0.06, -2, 3) - 4 * relax,
          squash: -0.02 * relax,
        },
        gaze: [clamp(x * 0.1, -3, 4), lerp(-4, 1, relax)],
        r: {
          ...(relax
            ? between(r, touch(v3(56, 40, 30), [0.2, 0.6, 0.6]), relax)
            : r),
          // The shoulder comes round to whatever is being moved.
          from: clamp(r.at.y - 4, 20, 40),
          root: clamp(38 + 0.6 * x, 46, 74),
        },
        l: touch(v3(-52, 14, 40), [0, -0.8, 0.5], { w: 0.0001 }),
      }
    },
  }
}

// ── Handing over ─────────────────────────────────────────────────────────
const GIVE = 5
const FRIEND = 118
export const handover: SceneMaker = (m) => {
  const group = new THREE.Group()
  const friend = new PixelModel(512)
  // Another agent, in its own colour.
  friend.setLook(COMPANION_HEAD_SHAPES.round.outer, "#a994f5")
  put(friend.root, FRIEND, 0, 0)
  group.add(friend.root)
  const cube = m.joinParts(
    m.softPart(box(15, 15, 15, 3), TINT.gold),
    BEHIND_BLOCK
  )
  const patches = [shade(35, 49, 11, 10), shade(FRIEND - 35, 49, 11, 10)]
  group.add(cube, ...patches)
  const mine = v3(35, 10, 49)
  const middle = v3(FRIEND / 2, 31, 41)
  const theirs = v3(FRIEND - 35, 10, 49)
  return {
    group,
    others: [friend],
    view: { turn: 0, tilt: 10, focus: [FRIEND / 2 + 2, 46, 10], units: 238 },
    at(t, dt) {
      const p = t % GIVE
      const up = smoothstep(p, 0.7, 1.7)
      const down = smoothstep(p, 2.5, 3.4)
      cube.position.copy(mine).lerp(middle, up).lerp(theirs, down)
      cube.scale.setScalar(
        Math.max(0.001, smoothstep(p, 0, 0.35) * (1 - smoothstep(p, 4.5, 4.85)))
      )
      patches[0].visible = p > 0.1 && up < 0.5
      patches[1].visible = down > 0.5 && p < 4.8
      // Pushed from behind, so the arm never swings through it.
      const left = v3(-3, 0, -8).add(cube.position)
      const right = v3(8, 0, -1).add(cube.position)
      const give = 1 - smoothstep(p, 2.2, 2.7)
      const take = hold(p, 1.3, 1.9, 3.4, 3.9)
      const thanks = hold(p, 3.6, 3.9, 4.5, 4.9)
      const face = faceFor(p > 1.7 && p < 4.4 ? "peek" : "happy")
      friend.setFace(face, 1)
      const them = right.clone()
      them.x -= FRIEND
      friend.pose(
        {
          l: { a: -55, f: 0.1 },
          r: { a: -55, f: 0.1 },
          fl: 0,
          fr: 0,
          body: {
            jump: 0,
            squash: 0.03 * hold(p, 3.6, 3.8, 3.9, 4.2),
            lean: -3 * take,
            look: 0,
          },
        },
        {
          yaw: -30,
          nod: 4 + 5 * down * (1 - thanks) + 7 * hold(p, 3.6, 3.9, 4, 4.3),
          roll: 0,
          dt,
          time: 0,
          touch: { l: [touch(them, [-0.75, -0.1, 0.6], { w: take })], r: [] },
        }
      )
      return {
        body: {
          turn: 30,
          nod: lerp(7, 1, up),
          lean: 3 * up * give,
          // Waves with the far arm, which has nobody next to it.
          la: lerp(-55, 45 + 14 * Math.sin(t * 11), thanks),
          lf: 0.12,
        },
        r: touch(left, [0.3, -0.1, 0.9], {
          w: give * smoothstep(p, 0.15, 0.6),
          from: 26,
          root: 46,
        }),
      }
    },
  }
}

// ── Signs ────────────────────────────────────────────────────────────────
/**
 * One sign on a stick for each thing Pixel has to tell you, held the same way
 * every time. The shape and the colour say which: a yellow square asks, a red
 * triangle is stuck, a green circle is done.
 */
const signHeld =
  (
    /** Half the width and height of the shape. */
    [w, h]: [number, number],
    build: (m: PixelModel) => THREE.Object3D[],
    move: (t: number) => {
      x?: number
      y?: number
      tilt?: number
      body: Partial<Frame>
    }
  ): SceneMaker =>
  (m) => {
    const group = new THREE.Group()
    const sign = new THREE.Group()
    // High enough on its stick to stand clear of any head.
    const face = put(new THREE.Group(), 0, 62, 0)
    face.add(...build(m))
    face.scale.setScalar(1.05)
    const stick = put(m.softPart(rod(3.7, 65), TINT.shell), 0, 13.5, 0)
    // The shape's outline goes behind the stick, and both stay in front of Pixel.
    sign.add(m.joinParts(stick, 4), m.joinParts(face, 13))
    group.add(sign)
    /** Where it is held to suit the head, its ears and what it wears. */
    const hold = () => {
      // Higher where an ear is in the way.
      const tight = m.beside(1, 108, 16, 16, 3) > 49
      const up = tight ? 7 : 0
      // Slim bodies hold it closer, so the arm needn't reach.
      const x = 59 - clamp(1.6 * (45 - m.beside(1, 50, 0, 0, 1)), 0, 5)
      // Leans out as far as it takes for the shape to stand clear, measured
      // where the sign sinks to.
      const out = clamp(m.beside(1, 100 + up, w, h, 9) - x, 3, 21)
      return { tight, up, x, out }
    }
    return {
      group,
      get view(): ReturnType<SceneMaker>["view"] {
        // A touch further back, so a wave never leaves the picture, and over
        // toward the sign when it leans out.
        const { x, out } = hold()
        const wide = x + out - 62
        return {
          turn: 0,
          tilt: 5,
          focus: [19 + 0.55 * wide, 71, 0],
          units: STEADY + 12 + 0.8 * Math.max(0, wide),
        }
      },
      at(t) {
        const { x = 0, y = 0, tilt = 0, body } = move(t)
        const { tight, up, x: beside, out } = hold()
        // Further forward when it sinks beside an ear.
        put(sign, beside + x, 46 + up + y, 29 + (tight ? Math.max(0, -y) : 0))
        sign.rotation.set(0.04, 0, -Math.asin(out / 62) + tilt)
        const jump = body.jump ?? 0
        sign.position.y += jump
        return {
          body: { turn: 4, ...body },
          r: grip(sign.position, [0.55, 0.45, 0.6], { from: 34, root: 74 }),
        }
      },
    }
  }

/**
 * The free arm talks along with the sign: it lifts to `up` degrees with a
 * little wave, then lowers again. `k` is how far it is raised.
 */
const gesture = (t: number, k: number, up = 46): Partial<Frame> => ({
  la: lerp(-55, up + 9 * wave(t, 0.8), k),
  lf: 0.12 - 0.06 * k,
})

export const askSign = signHeld(
  [20, 18],
  (m) => {
    const hook = new THREE.CatmullRomCurve3(
      [
        [-7, 6],
        [-4.6, 10.8],
        [1, 12.4],
        [6.8, 8.8],
        [5.6, 3],
        [0.6, -0.4],
        [0, -3.4],
      ].map(([x, y]) => v3(x, y, 0))
    )
    const mark = (z: number) => {
      const g = put(new THREE.Group(), 0, 0, z)
      if (z < 0) g.rotation.y = Math.PI
      const dot = (x: number, y: number, r: number) =>
        put(m.propPart(ball(r), TINT.ink, false), x, y, 0)
      g.add(
        m.propPart(new THREE.TubeGeometry(hook, 40, 3.5, 14), TINT.ink, false),
        dot(-7, 6, 3.5),
        dot(0, -3.4, 3.5),
        dot(0, -12.4, 4)
      )
      g.scale.setScalar(1.15)
      return [g]
    }
    return [m.softPart(plump(46, 43, 20, 4), TINT.sunny), ...bothSides(mark, 9)]
  },
  (t) => {
    const p = t % 7
    const shake = Math.sin(p * 9) * hold(p, 0.2, 0.5, 1.5, 2.1)
    // "What do you think?", asked twice, then a pause for an answer.
    const ask = hold(p, 0.3, 0.8, 1.6, 2.1) + hold(p, 2.7, 3.2, 3.9, 4.4)
    return {
      x: shake,
      y: 1.5 * Math.abs(shake),
      tilt: 0.09 * shake,
      body: {
        squash: -0.04 + 0.02 * Math.abs(shake),
        lean: -3 + 2 * shake - 1.5 * ask,
        nod: 5,
        ...gesture(t, ask),
      },
    }
  }
)

export const stuckSign = signHeld(
  [23, 20],
  (m) => {
    const s = new THREE.Shape()
    s.moveTo(-3.2, 21)
    s.quadraticCurveTo(0, 25, 3.2, 21)
    s.lineTo(21, -10)
    s.quadraticCurveTo(23, -15, 17.5, -15)
    s.lineTo(-17.5, -15)
    s.quadraticCurveTo(-23, -15, -21, -10)
    s.closePath()
    const mark = (z: number) => [
      strut(m, v3(0, 10.5, z), v3(0, -0.5, z), 3.5, TINT.paper, false),
      put(m.propPart(ball(3.8), TINT.paper, false), 0, -9.6, z),
    ]
    const plate = new THREE.Group()
    plate.scale.setScalar(1.04)
    plate.add(m.softPart(cutout(s, 13, 3), TINT.red), ...bothSides(mark, 5.6))
    return [plate]
  },
  (t) => {
    // The sign sinks as Pixel does, with one small tired sway.
    const slump = smoothstep(t, 0, 0.9)
    const sway = Math.sin(t * 2.4) * hold(t % 6, 1, 1.6, 3, 4)
    // A helpless shrug, then a smaller, slower one.
    const shrug = hold(t, 0.5, 1, 1.6, 2.2) + 0.75 * hold(t, 2.7, 3.3, 3.7, 4.4)
    return {
      x: 1,
      y: -3 - 4 * slump,
      tilt: -0.04 * slump + 0.04 * sway,
      body: {
        nod: 6 * slump,
        squash: 0.06 * slump - 0.03 * shrug,
        lean: 2 + sway,
        ...gesture(t, shrug, 44),
      },
    }
  }
)

export const doneSign = signHeld(
  [18, 16],
  (m) => {
    const tick = new THREE.Shape()
    const pts: [number, number][] = [
      [-9.5, 1],
      [-6.5, 4],
      [-2.6, 0.2],
      [6.7, 9.2],
      [9.7, 6.2],
      [-2.6, -6],
    ]
    pts.forEach(([x, y], i) => (i ? tick.lineTo(x, y) : tick.moveTo(x, y)))
    tick.closePath()
    const mark = (z: number) => {
      const g = m.propPart(cutout(tick, 5, 1.3), TINT.paper, false)
      g.scale.set(1.15, 1.15, 1)
      put(g, 0, -1.5, z)
      if (z < 0) g.rotation.y = Math.PI
      return [g]
    }
    const coin = lathe([
      [0.01, -5],
      [17, -5],
      [21, -3.4],
      [22, 0],
      [21, 3.4],
      [17, 5],
      [0.01, 5],
    ])
    coin.rotateX(Math.PI / 2)
    const disc = new THREE.Group()
    disc.scale.setScalar(1.1)
    disc.add(m.softPart(coin, TINT.green), ...bothSides(mark, 5.5))
    return [disc]
  },
  (t) => {
    // One hop with the sign held high, then a small happy wave of it.
    const p = clamp((t - 0.15) / 0.55, 0, 1)
    const land = hold(t, 0.65, 0.75, 0.78, 1.05)
    const wag = Math.sin(t * 5) * hold(t, 0.9, 1.3, 2.2, 3)
    // Up with the hop, down on landing, then one more cheer.
    const cheer = hold(t, 0.15, 0.4, 1, 1.4) + hold(t, 1.8, 2.3, 3.1, 3.7)
    return {
      y: 3 * smoothstep(t, 0, 0.35) - 5 * land,
      tilt: 0.08 * wag,
      body: {
        jump: 10 * 4 * p * (1 - p),
        squash: 0.08 * land,
        nod: -4,
        lean: -2 + 1.5 * wag,
        ...gesture(t, cheer, 58),
      },
    }
  }
)

// ── Thinking ─────────────────────────────────────────────────────────────
/** The furthest out things can float and still be all in the picture. */
const FAR = 63
export const thought: SceneMaker = (m) => {
  const group = new THREE.Group()
  const cloud = put(new THREE.Group(), 40, 105, 8)
  for (const [x, y, z, r] of [
    [0, 0, 0, 15],
    [-14, -2, 1, 11.5],
    [14, -2, 1, 11.5],
    [-7, 8, 0, 11],
    [8, 8, 0, 11.5],
    [-7, -7, 1, 10],
    [8, -7, 1, 10],
  ])
    cloud.add(put(m.softPart(ball(r), TINT.paper), x, y, z))
  const dots = [-11, 0, 11].map((x) => {
    const dot = put(m.propPart(ball(3.7), TINT.ink, false), x, 0, 14.5)
    cloud.add(dot)
    return dot
  })
  const bubble = m.softPart(ball(5), TINT.paper)
  group.add(airborne(cloud), airborne(bubble))
  return {
    group,
    view: { turn: 0, tilt: 5, focus: [20, 69, 0], units: STEADY },
    at(t) {
      dots.forEach((d, i) => {
        d.position.y = 4 * Math.max(0, wave(t, 1.5, -i * 0.2)) ** 2
      })
      // Both float clear of the head, and of each other.
      const high = 118 + m.room
      const far = FAR + m.room / 2
      const clear = Math.max(50, m.beside(1, high, 26, 17, 7))
      // Any further out would leave the picture, so it hangs in front instead.
      const x = Math.min(far, clear)
      const z = clear > far ? 26 : 8
      put(cloud, x, high + 1.2 * Math.sin(t * 1.5), z)
      cloud.rotation.y = 0.1 * Math.sin(t * 0.8)
      // Scratches its head now and then: three small strokes, then a rest.
      const u = t % 4.5
      const rub = hold(u, 2.2, 2.5, 3.3, 3.6) * Math.sin((u - 2.2) * 15)
      const low = high - 30
      const near = Math.min(far, Math.max(x - 4, m.beside(1, low, 5, 5, 10)))
      put(bubble, near, low + Math.sin(t * 1.5 - 0.8), z)
      return {
        body: {
          // The paw rests on the side of the head, away from the cloud. The arm
          // stays out at the side, so it always reads as joined to the body.
          la: 10 + 5 * rub,
          lf: 0.05,
          lb: 100 + 6 * rub,
          ra: -60 + 5 * Math.sin(t * 0.9 - 0.6),
          turn: 10 + 2 * Math.sin(t * 0.9),
          lean: 2,
          nod: -3,
        },
      }
    },
  }
}

// ── Asleep ───────────────────────────────────────────────────────────────
/** The same for the letters, which come in a pair. */
const FAR_ASLEEP = 56
/** Asleep on its feet, leaning back with its face tipped up to the sky. */
export const dozing: SceneMaker = (m) => {
  const group = new THREE.Group()
  const letters = [1.4, 0.75].map((size) => {
    const o = new THREE.Group()
    const [a, b, c, d] = [
      v3(-9.5, 12, 0),
      v3(9.5, 12, 0),
      v3(-9.5, -12, 0),
      v3(9.5, -12, 0),
    ]
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, d],
    ])
      o.add(strut(m, from, to, 3.6, TINT.paper))
    group.add(airborne(o))
    return { o, size }
  })
  return {
    group,
    view: { turn: -8, tilt: 7, focus: [30, 64, 8], units: STEADY },
    at(t) {
      const breath = Math.sin(t * 1.35)
      // Both letters stay up the whole time and drift with the breathing.
      letters.forEach(({ o, size }, i) => {
        const drift = Math.sin(t * 1.35 - 0.7 - i * 0.9)
        const far = FAR_ASLEEP + m.room / 2
        const clear = Math.max(48, m.beside(1, 104 + m.room, 17, 20, 9))
        const x = Math.min(far, clear)
        const z = clear > far ? 26 : 14
        put(o, x + i * 30 + 2 * drift, (i ? 82 : 108) + m.room + 3 * drift, z)
        o.rotation.set(0, 0.25 * drift, -0.12)
        o.scale.setScalar(size * (1 + 0.06 * drift))
      })
      return {
        body: {
          la: -66,
          ra: -66,
          // Tips further back with each breath in, and settles breathing out.
          nod: -15 - 3 * breath,
          lean: -4 + 1.2 * Math.sin(t * 0.67),
          squash: 0.01 - 0.03 * breath,
        },
      }
    },
  }
}
