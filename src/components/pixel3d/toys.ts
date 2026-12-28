import * as THREE from "three"
import { hold } from "./frames"
import type { PixelModel } from "./model"
import {
  airborne,
  ball,
  cutout,
  put,
  type Scene,
  type SceneMaker,
  STEADY,
  TINT,
  touch,
  v3,
} from "./stage"

/**
 * Things for Pixel to have to itself when there is nothing to do.
 *
 * None of them may look as if it wants somebody. They stay low, in front of
 * the body and away from the sides of the head, where signs go up. Nothing is
 * quick, and Pixel looks at what it has, not at us.
 */

const { lerp, smoothstep } = THREE.MathUtils

const PLAIN: Scene["view"] = {
  turn: 0,
  tilt: 0,
  focus: [0, 54, 0],
  units: STEADY,
}

/** How far the front stands out at a height. */
const frontOf = (m: PixelModel, y: number) => m.beside(1, y, 0, 0, 1)

// ── Bubble gum ───────────────────────────────────────────────────────────
/**
 * Two slow breaths make a small bubble, and then it goes back in. It has no
 * outline, which in front of the mouth would look like one.
 */
export const gum: SceneMaker = (m) => {
  const group = new THREE.Group()
  const bubble = m.propPart(ball(10), TINT.coral, false)
  bubble.add(put(m.propPart(ball(1.8), TINT.paper, false), -3.6, 4.4, 7.4))
  group.add(airborne(bubble))
  return {
    group,
    view: PLAIN,
    at(t) {
      const y = 30
      const size =
        0.55 * smoothstep(t, 0.7, 1.7) +
        0.45 * smoothstep(t, 2.2, 3.1) -
        smoothstep(t, 4, 4.9)
      const blow = hold(t, 0.7, 1.1, 1.4, 1.8) + hold(t, 2.2, 2.6, 2.8, 3.2)
      const breathe =
        hold(t, 0.1, 0.6, 0.65, 0.9) + hold(t, 1.7, 2.1, 2.15, 2.4)
      bubble.visible = size > 0.04
      const s = Math.max(0.04, size) * (1 + 0.03 * Math.sin(t * 5))
      bubble.scale.setScalar(s)
      put(bubble, 0, y, frontOf(m, y + 10 * s) + 3 + 10 * s)
      return {
        body: {
          turn: 0,
          nod: -2.5 * breathe + 2 * blow,
          squash: -0.03 * breathe + 0.025 * blow,
        },
        gaze: [0, -1.5 * hold(t, 1, 1.6, 4, 4.6)],
      }
    },
  }
}

// ── Spinning top ─────────────────────────────────────────────────────────
/** A top spins by its feet, slows down and tips over. */
export const top: SceneMaker = (m) => {
  const group = new THREE.Group()
  const toy = new THREE.Group()
  const tip = new THREE.Group()
  const shape = (points: [number, number][]) =>
    new THREE.LatheGeometry(
      points.map(([x, y]) => new THREE.Vector2(x, y)),
      36
    )
  tip.add(
    m.softPart(
      shape([
        [0.01, 0],
        [1.6, 0.8],
        [10, 8.6],
        [11, 10.6],
        [10, 12.6],
        [0.01, 14],
      ]),
      TINT.red
    ),
    put(
      m.softPart(new THREE.CylinderGeometry(1.8, 2.2, 7, 16), TINT.shell),
      0,
      16.5,
      0
    )
  )
  // Dots round the edge, so that its turning shows.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2
    const dot = m.propPart(ball(2.3), TINT.paper, false)
    tip.add(put(dot, 9.6 * Math.cos(a), 10.6, 9.6 * Math.sin(a)))
  }
  toy.add(m.joinParts(tip, 8))
  group.add(toy)
  return {
    group,
    view: PLAIN,
    at(t) {
      const spent = smoothstep(t, 3.4, 5.1)
      const roam = t * 1.1
      const wide = frontOf(m, 14)
      const x = 27 + 5 * Math.sin(roam) * (1 - spent)
      put(toy, x, 0.6, wide + 16 + 3 * Math.cos(roam) * (1 - spent))
      // Turns ever slower, and leans round more and more until it lies down.
      const angle = 13 * (t - 0.42 * Math.max(0, t - 3.4) ** 1.35)
      const lean =
        0.07 + 0.3 * smoothstep(t, 3.2, 4.6) + 0.75 * smoothstep(t, 4.5, 5.1)
      const way = 3.4 * Math.min(t, 4.9)
      toy.rotation.set(lean * Math.cos(way), 0, lean * Math.sin(way))
      tip.rotation.y = angle
      const see = hold(t, 0.1, 0.8, 5.4, 6)
      const sorry = hold(t, 5, 5.3, 5.5, 5.9)
      return {
        body: {
          turn: 12 * see,
          nod: 5 * see + 2 * sorry,
          lean: (3 + 0.7 * Math.sin(roam)) * see,
          squash: 0.02 * see + 0.025 * sorry,
        },
        gaze: [(3 + Math.sin(roam)) * see, -3 * see],
      }
    },
  }
}

// ── Ball ─────────────────────────────────────────────────────────────────
/** Rolls a ball from one paw to the other and back. */
export const roll: SceneMaker = (m) => {
  const group = new THREE.Group()
  const R = 9.5
  const toy = new THREE.Group()
  toy.add(m.softPart(ball(R), TINT.sky))
  const band = m.propPart(
    new THREE.TorusGeometry(R - 0.6, 1.5, 10, 40),
    TINT.paper,
    false
  )
  toy.add(band)
  group.add(airborne(m.joinParts(toy, 3)))
  return {
    group,
    view: PLAIN,
    at(t) {
      const y = 18
      const swing = Math.sin((t - 0.6) * 1.9) * hold(t, 0.6, 1.2, 4.4, 5.2)
      const x = 11 * swing
      put(toy, x, y + 1.5 * swing * swing, frontOf(m, y) + R + 3)
      toy.rotation.set(0.5, 0.6, -x / R)
      const { z } = toy.position
      // The paw it rolls to takes it, and the other one lets it go a little.
      const holds = (side: -1 | 1) =>
        touch(
          v3(x + side * (R + 1.5 * Math.max(0, -side * swing)), y - 2, z - 1),
          [-side * 0.5, 0.1, 0.8],
          { from: 25, root: 48 }
        )
      return {
        body: {
          turn: 5 * swing,
          lean: 2 * swing,
          shift: 1.5 * swing,
          nod: 1.5 * hold(t, 0.1, 0.8, 5, 5.7),
        },
        gaze: [3.5 * swing, -0.5 * hold(t, 0.1, 0.8, 5, 5.7)],
        l: holds(-1),
        r: holds(1),
      }
    },
  }
}

// ── Cocoa ────────────────────────────────────────────────────────────────
/** No outline on the mug either: it would sit on the lip like a moustache. */
export const cocoa: SceneMaker = (m) => {
  const group = new THREE.Group()
  const mug = new THREE.Group()
  const cup = m.propPart(
    new THREE.LatheGeometry(
      [
        [0.01, -9.5],
        [7, -9.5],
        [9, -8],
        [9.6, 8.5],
        [8.6, 9.6],
        [7.6, 8.5],
        [7.2, 5.5],
        [0.01, 5.5],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      36
    ),
    TINT.indigo,
    false
  )
  const drink = put(
    m.propPart(new THREE.CylinderGeometry(7.4, 7.4, 1, 30), TINT.wood, false),
    0,
    6.2,
    0
  )
  const ear = put(
    m.propPart(new THREE.TorusGeometry(4.8, 1.7, 12, 24), TINT.indigo, false),
    11,
    0,
    0
  )
  const heart = new THREE.Shape()
  heart.moveTo(0, -4)
  heart.bezierCurveTo(-7, 1, -3.5, 5.5, 0, 2)
  heart.bezierCurveTo(3.5, 5.5, 7, 1, 0, -4)
  const mark = put(
    m.propPart(cutout(heart, 2, 0.5), TINT.paper, false),
    0,
    -0.5,
    9
  )
  mug.add(ear, cup, drink, mark)
  group.add(airborne(mug))
  return {
    group,
    view: PLAIN,
    at(t) {
      const sip = hold(t, 1.1, 1.9, 3.1, 3.9)
      const low = 18
      const y = lerp(low, 38, sip)
      const z = lerp(frontOf(m, low) + 14, frontOf(m, 42) + 15, sip)
      put(mug, 0, y, z)
      mug.rotation.set(-0.5 * sip, 0, 0)
      const gulp = sip * Math.max(0, Math.sin((t - 1.8) * 6))
      const ahh = hold(t, 3.9, 4.4, 4.9, 5.6)
      const holds = (side: -1 | 1) =>
        touch(v3(side * 8.5, y - 1, z + 3), [-side * 0.45, 0.2, 0.8], {
          from: lerp(24, 28, sip),
          root: 46,
        })
      return {
        body: {
          turn: 0,
          lean: 0,
          shift: 0,
          nod: 4 * hold(t, 0.1, 0.6, 0.9, 1.5) - 6 * sip - 3 * ahh,
          squash: -0.03 * sip + 0.02 * gulp + 0.05 * ahh,
        },
        gaze: [0, -3 * hold(t, 0.1, 0.6, 0.9, 1.5)],
        l: holds(-1),
        r: holds(1),
      }
    },
  }
}
