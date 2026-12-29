import * as THREE from "three"
import { airborne, ball, put, type SceneMaker, STEADY, TINT } from "./stage"

/** When it sneezes, in seconds. */
export const ACHOO = 3.3

/** Which way each bit of the puff goes, and how big it gets. */
const PUFF = [
  [-15, -5, 7],
  [14, -6, 7.5],
  [-3, -12, 8],
  [5, 1, 5.5],
  [-24, -11, 4],
  [24, -13, 4.5],
]

/** The puff of a sneeze. It shrinks as it goes, as nothing here fades. */
export const puff: SceneMaker = (m) => {
  const group = new THREE.Group()
  const bits = PUFF.map(([, , r]) => {
    const bit = m.propPart(ball(r), TINT.paper, false)
    group.add(airborne(bit))
    return bit
  })
  return {
    group,
    view: { turn: 0, tilt: 0, focus: [0, 54, 0], units: STEADY },
    at(t) {
      const { smoothstep } = THREE.MathUtils
      const age = t - ACHOO
      for (const [i, bit] of bits.entries()) {
        const [x, y] = PUFF[i]
        const out = 1 - (1 - Math.min(1, Math.max(0, age / 0.7))) ** 3
        const size = smoothstep(age, 0, 0.1) * (1 - smoothstep(age, 0.2, 0.75))
        bit.visible = size > 0.03
        bit.scale.setScalar(Math.max(0.03, size))
        const front = m.beside(1, 24, 0, 0, 1)
        put(bit, x * out, 21 + y * out, front + 8 + 12 * out)
      }
      return {}
    },
  }
}
