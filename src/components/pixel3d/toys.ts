import * as THREE from "three"
import type { Mouth } from "./faces"
import { hold } from "./frames"
import { airborne, ball, put, type SceneMaker, STEADY, TINT } from "./stage"

/**
 * What Pixel has to itself when there is nothing to do. It may not look as if
 * it wants somebody, so it stays low, in front of the body and away from the
 * sides of the head, where signs go up. Nothing is quick.
 */

const { lerp, smoothstep } = THREE.MathUtils

const PINK = "#ffb3cd"
const ROSE = "#d9759c"
/** How high the lips are. */
const LIPS = 30.5
/** When the bubble starts, when it goes, and when the gum is back in. */
const BLOW = 1.7
const POP = 5
const BACK = 5.75
/** Seconds that all of it takes. */
export const GUM = 7.4

/** Chews, blows with its lips together, and chews on. */
export const gumMouth = (t: number): Mouth | undefined => {
  if (t < 0.2 || t > GUM - 0.2) return undefined
  if (t > BLOW - 0.15 && t < BACK) return "pursed"
  return Math.floor(t / 0.36) % 2 ? "chewLeft" : "chewRight"
}

/**
 * Three slow breaths make a bubble that hangs from the lips. It goes with a
 * soft pop, sticks to the lips for a moment and is chewed again. A deeper pink
 * goes round it, as a dark line across the face would look like a mouth.
 */
export const gum: SceneMaker = (m) => {
  const group = new THREE.Group()
  const bubble = m.propPart(ball(12), PINK, false)
  const edge = new THREE.Mesh(
    ball(12.9),
    new THREE.MeshBasicMaterial({ color: ROSE, side: THREE.BackSide })
  )
  edge.userData.own = true
  bubble.add(
    edge,
    put(m.propPart(ball(2.3), TINT.paper, false), -4.6, 5, 8.6),
    put(m.propPart(ball(1.1), TINT.paper, false), -7, 1.2, 8.7)
  )
  // What is left on the lips: a flat scrap with an uneven edge.
  const film = new THREE.Group()
  const scrap = new THREE.Shape()
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * 2 * Math.PI
    const far =
      5.4 +
      0.7 * Math.sin(2 * a + 0.9) +
      0.6 * Math.sin(3 * a + 2.1) +
      0.3 * Math.sin(7 * a)
    scrap.lineTo(far * Math.cos(a), 0.66 * far * Math.sin(a))
  }
  const flat = (color: string, scale: number, z: number) => {
    const o = new THREE.Mesh(
      new THREE.ShapeGeometry(scrap),
      new THREE.MeshBasicMaterial({ color })
    )
    o.userData.own = true
    o.scale.setScalar(scale)
    return put(o, 0, 0, z)
  }
  film.add(flat(ROSE, 1.16, 0), flat(PINK, 1, 0.3))
  group.add(airborne(bubble), airborne(film))
  return {
    group,
    view: { turn: 0, tilt: 0, focus: [0, 54, 0], units: STEADY },
    at(t) {
      const puff = (n: number) => {
        const from = BLOW + n * 0.85
        return smoothstep(t, from, from + 0.6)
      }
      const size = 0.38 * puff(0) + 0.32 * puff(1) + 0.3 * puff(2)
      const blow = [0, 1, 2].reduce((sum, n) => {
        const from = BLOW + n * 0.85
        return sum + hold(t, from - 0.1, from + 0.2, from + 0.35, from + 0.7)
      }, 0)
      // It gives a little under its own weight.
      const wobble = 0.035 * Math.sin(t * 7) * size
      bubble.visible = size > 0.03 && t < POP
      const s =
        Math.max(0.03, size) * (1 + 0.06 * smoothstep(t, POP - 0.12, POP))
      bubble.scale.set(s * (1 - wobble), s * (1 + wobble), s)
      // The mouth goes down with the eyes, and the gum with it.
      const down = 2 * hold(t, BLOW - 0.3, BLOW + 0.2, POP + 0.2, BACK)
      const lips = LIPS - down
      const r = 12 * s
      const y = lips - 0.4 * r
      put(bubble, 0, y, m.beside(1, y, 0, 0, 1) + 0.75 * r)

      const gone = smoothstep(t, POP + 0.3, BACK)
      film.visible = t >= POP && gone < 0.97
      const spread = lerp(1.25, 1, smoothstep(t, POP, POP + 0.14)) * (1 - gone)
      film.scale.set(spread, spread * lerp(1, 0.6, gone), 1)
      put(film, 0, lips, m.beside(1, lips, 0, 0, 1) + 2.4)

      const chew =
        hold(t, 0.2, 0.4, BLOW - 0.4, BLOW - 0.1) +
        hold(t, BACK, BACK + 0.2, GUM - 0.5, GUM - 0.2)
      const start = hold(t, POP, POP + 0.12, POP + 0.16, POP + 0.6)
      return {
        body: {
          turn: 0,
          lean: 0,
          shift: 0,
          nod: 1.5 * blow - 2 * start,
          squash:
            0.022 * blow -
            0.025 * start +
            0.012 * chew * Math.sin((t * 2 * Math.PI) / 0.36),
        },
        gaze: [0, -down],
      }
    },
  }
}
