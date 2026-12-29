import * as THREE from "three"
import type { Mouth } from "./faces"
import { hold } from "./frames"
import {
  airborne,
  ball,
  cutout,
  put,
  type SceneMaker,
  STEADY,
  TINT,
  touch,
  v3,
} from "./stage"

/**
 * Pixel gets out a saxophone, puts its shades on and plays to itself. The bell
 * and the paws stay low, and the notes are small and drift off by themselves.
 */

const { degToRad, lerp, smoothstep } = THREE.MathUtils

const BRASS = "#f2b544"
const INSIDE = "#a8691c"

/** When the shades are on. */
export const SHADES = [0.9, 9.7]
/** It plays, holds a long note that ends in a squeak, and plays on. */
const PLAY = 1.4
const LONG = 3.9
const SQUEAK = 5.5
const AGAIN = 7.9
const STOP = 9.3
/** Seconds for one beat. */
const BEAT = 0.52
/** Seconds that all of it takes. */
export const SAX = 10.7

export const saxMouth = (t: number): Mouth | undefined =>
  t < SHADES[0] || t > SHADES[1]
    ? undefined
    : t > SQUEAK && t < AGAIN - 0.2
      ? "flat"
      : "pursed"

/** From the lips, over the neck, down the body, round the bow and up. */
const PIPE = new THREE.CatmullRomCurve3(
  [
    [1, 0, 0],
    [7, 3.5, 3],
    [13, 1, 5],
    [16, -8, 6],
    [18.5, -16, 6],
    [23, -22.5, 6],
    [30, -22.5, 6],
    [35, -15, 6],
    [37, -5, 7],
  ].map(([x, y, z]) => v3(x, y, z))
)
/** How thick the pipe is on the way, which ends in a wide bell. */
const thick = (u: number) =>
  lerp(1.5, 4.6, smoothstep(u, 0.05, 0.75)) +
  5.2 * Math.max(0, (u - 0.78) / 0.22) ** 2

function pipe() {
  const [along, round] = [72, 20]
  const geo = new THREE.TubeGeometry(PIPE, along, 1, round)
  const at = geo.getAttribute("position")
  for (let i = 0; i <= along; i++) {
    const c = PIPE.getPointAt(i / along)
    const r = thick(i / along)
    for (let j = 0; j <= round; j++) {
      const n = i * (round + 1) + j
      at.setXYZ(
        n,
        c.x + (at.getX(n) - c.x) * r,
        c.y + (at.getY(n) - c.y) * r,
        c.z + (at.getZ(n) - c.z) * r
      )
    }
  }
  geo.computeVertexNormals()
  return geo
}

/** A quaver, about 11 high. */
function quaver() {
  const s = new THREE.Shape()
  s.absellipse(0, 0, 3.6, 2.9, 0, 2 * Math.PI, false, 0.4)
  const stem = new THREE.Shape()
  stem.moveTo(2, 0)
  stem.lineTo(2, 12)
  stem.quadraticCurveTo(4, 9.5, 7.5, 8.5)
  stem.lineTo(7, 5)
  stem.quadraticCurveTo(5, 6, 3.8, 7)
  stem.lineTo(3.8, 0)
  return [cutout(s, 2.4, 0.6), cutout(stem, 1.8, 0.4)]
}

/** When each note leaves the bell, and which way it drifts. */
const NOTES = [
  [1.7, 6],
  [2.7, 0],
  [4.2, 5],
  [8.2, 2],
]

/** Seconds that a note is in the air. */
const FLOAT = 1.9

export const sax: SceneMaker = (m) => {
  const group = new THREE.Group()
  /** Moves with the body, from the floor up. */
  const body = new THREE.Group()
  /** Turns about the lips. */
  const horn = new THREE.Group()
  horn.add(m.softPart(pipe(), BRASS))
  const end = PIPE.getPointAt(1)
  const way = PIPE.getTangentAt(1)
  const mouth = m.propPart(new THREE.CircleGeometry(8.4, 28), INSIDE, false)
  mouth.position.copy(end).addScaledVector(way, 0.1)
  mouth.quaternion.setFromUnitVectors(v3(0, 0, 1), way)
  const rim = m.propPart(
    new THREE.TorusGeometry(9.4, 1.1, 10, 32),
    BRASS,
    false
  )
  rim.position.copy(end)
  rim.quaternion.copy(mouth.quaternion)
  horn.add(mouth, rim)
  for (const u of [0.36, 0.44, 0.52]) {
    const key = PIPE.getPointAt(u)
    const pearl = m.propPart(ball(1.7), TINT.paper, false)
    horn.add(put(pearl, key.x, key.y, key.z + thick(u) + 0.2))
  }
  body.add(airborne(m.joinParts(horn, 6)))
  group.add(body)
  const quaverIn = (color: string) => {
    const note = new THREE.Group()
    for (const part of quaver()) note.add(m.propPart(part, color, false))
    group.add(airborne(note))
    return note
  }

  const notes = NOTES.map((_, i) => quaverIn(i % 2 ? TINT.coral : TINT.indigo))
  const dud = quaverIn(TINT.lilac)

  return {
    group,
    view: { turn: 0, tilt: 0, focus: [0, 54, 0], units: STEADY },
    at(t) {
      const on =
        hold(t, PLAY - 0.2, PLAY + 0.2, LONG, LONG + 0.4) +
        hold(t, AGAIN - 0.2, AGAIN + 0.2, STOP - 0.2, STOP + 0.2)
      const long = hold(t, LONG, LONG + 0.5, SQUEAK - 0.04, SQUEAK + 0.24)
      const squeak = hold(t, SQUEAK, SQUEAK + 0.1, SQUEAK + 0.14, SQUEAK + 0.5)
      const left = hold(
        t,
        SQUEAK + 0.8,
        SQUEAK + 1,
        SQUEAK + 1.35,
        SQUEAK + 1.55
      )
      const right = hold(
        t,
        SQUEAK + 1.45,
        SQUEAK + 1.65,
        SQUEAK + 2,
        SQUEAK + 2.25
      )
      const beat = ((t - PLAY) / BEAT) * Math.PI
      const sway = Math.sin(beat / 2) * on
      const bob = Math.abs(Math.sin(beat / 2 + Math.PI / 4)) * on
      const turn = 17 * (right - left)
      const lean = 4.5 * sway - 5 * long
      const nod = 2.5 * bob - 9 * long + 8 * squeak
      const squash =
        0.03 * bob -
        0.04 * long +
        0.05 * squeak +
        0.006 * long * Math.sin(t * 34)

      // The horn goes where the head goes.
      const lips = 31
      body.rotation.set(degToRad(nod), degToRad(turn), degToRad(-lean), "ZXY")
      body.scale.set(1 + 0.9 * squash, 1 - squash, 1 + 0.9 * squash)
      put(horn, 0, lips, m.skinAt(0, lips) + 1)
      horn.rotation.set(0, 0, 0.05 * sway + 0.22 * long - 0.05 * squeak)
      horn.scale.setScalar(0.94)
      body.updateMatrix()
      horn.updateMatrix()
      const spot = (u: number) =>
        PIPE.getPointAt(u).applyMatrix4(horn.matrix).applyMatrix4(body.matrix)
      const tap = (shift: number) =>
        0.9 * on * Math.max(0, Math.sin(2 * beat + shift))

      for (const [i, note] of notes.entries()) {
        const [from, drift] = NOTES[i]
        const age = (t - from) / FLOAT
        const size = smoothstep(age, 0, 0.18) * (1 - smoothstep(age, 0.7, 1))
        note.visible = size > 0.03
        note.scale.setScalar(Math.max(0.03, size))
        const bell = spot(1)
        put(
          note,
          bell.x + drift * age + 2.5 * Math.sin(age * 7),
          bell.y + 6 + 40 * age,
          bell.z + 2
        )
        note.rotation.z = 0.2 * Math.sin(age * 7)
      }

      const age = (t - SQUEAK) / 0.75
      const size =
        smoothstep(age, 0, 0.2) * (1 - smoothstep(t, AGAIN - 0.7, AGAIN - 0.4))
      const from = spot(1)
      const fallen = Math.min(1, Math.max(0, age))
      dud.visible = size > 0.03
      dud.scale.setScalar(Math.max(0.03, size))
      // Up a little, and then down on its back in front of the feet.
      put(
        dud,
        lerp(from.x, 40, fallen),
        lerp(from.y + 6, 13, fallen) + 34 * fallen * (1 - fallen),
        from.z + 6 + 6 * fallen
      )
      dud.rotation.z = -1.75 * smoothstep(fallen, 0.1, 1)

      const [high, low] = [spot(0.36), spot(0.55)]
      return {
        body: {
          turn,
          shift: 0,
          lean,
          nod,
          squash,
          fr: 4 * bob * +(sway > 0),
        },
        gaze: [0, 0],
        l: touch(high.add(v3(-4, tap(0), 3)), [0.75, 0.15, 0.6], {
          from: 22,
          root: 42,
        }),
        r: touch(low.add(v3(4, tap(2), 1)), [-0.8, 0.1, 0.5], {
          from: 18,
          root: 52,
        }),
      }
    },
  }
}
