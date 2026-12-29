import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { faceFor, type Mouth } from "./faces"
import { hold } from "./frames"
import {
  airborne,
  ball,
  cutout,
  put,
  rod,
  type SceneMaker,
  STEADY,
  TINT,
  touch,
  v3,
} from "./stage"
import type { PixelModel } from "./model"

/**
 * Pixel gets out a saxophone, puts its shades on and plays to itself. The bell
 * and the paws stay low, and the notes are small and drift off by themselves.
 */

const { degToRad, lerp, smoothstep } = THREE.MathUtils

const BRASS = "#f2b544"
const SHINE = "#ffd577"
const DARK = "#c47f1f"
const INSIDE = "#a8691c"
const DEEP = "#6b3d10"
const REED_BLACK = "#1d1b26"

/** When the shades are on. */
const SHADES = [0.9, 9.7]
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

/** The shades jump up at the squeak, and come down again at this moment. */
const DOWN = AGAIN - 0.35

export const saxMood = (t: number) =>
  t < SHADES[0] || t > SHADES[1]
    ? "happy"
    : t > SQUEAK && t < DOWN
      ? "shocked"
      : "cool"
/** Closed for a moment whenever the face changes. */
export const saxShut = (t: number) =>
  Math.max(
    ...SHADES.map((at) => 1 - Math.abs(t - at) / 0.08),
    hold(t, SQUEAK - 0.06, SQUEAK - 0.01, SQUEAK + 0.07, SQUEAK + 0.13),
    hold(t, DOWN - 0.17, DOWN - 0.12, DOWN + 0.01, DOWN + 0.07)
  )
export const saxMouth = (t: number): Mouth | undefined => {
  if (t < SHADES[0] || t > SHADES[1]) return undefined
  if (t < SQUEAK || t > AGAIN - 0.2) return "pursed"
  return t < SQUEAK + 0.75 ? undefined : "flat"
}

/** The shades while they are up on the forehead. */
export function saxOver(
  ctx: CanvasRenderingContext2D,
  t: number,
  keep: number
) {
  if (t <= SQUEAK || t >= DOWN || keep <= 0) return
  const up =
    smoothstep(t, SQUEAK, SQUEAK + 0.09) +
    0.25 * hold(t, SQUEAK + 0.04, SQUEAK + 0.12, SQUEAK + 0.12, SQUEAK + 0.3) -
    smoothstep(t, DOWN - 0.12, DOWN)
  ctx.globalAlpha = 1
  ctx.translate(60, 52 - 22 * up)
  ctx.scale(keep, keep)
  ctx.translate(-60, -52)
  for (const { d, fill, edge, sw } of faceFor("cool").fxFace) {
    const shape = new Path2D(d)
    ctx.fillStyle = fill
    ctx.fill(shape)
    if (edge === "none") continue
    ctx.strokeStyle = edge
    ctx.lineWidth = Number(sw)
    ctx.stroke(shape)
  }
}

const curve = (...points: [number, number, number][]) =>
  new THREE.CatmullRomCurve3(points.map((p) => v3(...p)))

/** A black mouthpiece, a thin neck, and a wide body that bends up to a bell. */
const REED = curve([0, -0.8, -2], [3.4, 0.9, 3.2], [7.4, 3, 7.6])
const NECK = curve([5.4, 2, 6], [8.8, 3.8, 9.6], [11.4, 3, 12], [12, -0.5, 13])
const BODY = curve(
  [11.8, 1.5, 13],
  [13, -5, 13],
  [14.6, -12, 13],
  [18.4, -19, 13],
  [26, -21.6, 13],
  [33.6, -18, 13],
  [37, -10, 13.4],
  [38.6, -1, 14.6],
  [40.6, 7.5, 17]
)
const thick = (u: number) =>
  lerp(4, 6.8, smoothstep(u, 0, 0.6)) +
  7 * Math.max(0, (u - 0.72) / 0.28) ** 2.4

/** From 0 to 1, for a rounded end that is `size` of the length. */
const closed = (u: number, size: number) =>
  Math.sqrt(1 - (1 - Math.min(1, Math.min(u, 1.02 - u) / size)) ** 2)

/** A round pipe along `way`. Inside out, it is a line around the same pipe. */
function pipe(
  way: THREE.Curve<THREE.Vector3>,
  thickness: (u: number) => number,
  insideOut = false
) {
  const [along, round] = [64, 24]
  const geo = new THREE.TubeGeometry(way, along, 1, round)
  const at = geo.getAttribute("position")
  for (let i = 0; i <= along; i++) {
    const c = way.getPointAt(i / along)
    const r = thickness(i / along)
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
  if (insideOut) geo.index!.array.reverse()
  geo.computeVertexNormals()
  return geo
}

/** Makes one mesh of all the parts that look the same, which draws faster. */
function fewer(o: THREE.Group) {
  const same = new Map<THREE.Material, THREE.BufferGeometry[]>()
  const solid = new Set<THREE.Material>()
  o.updateMatrixWorld(true)
  o.traverse((part) => {
    if (!(part instanceof THREE.Mesh)) return
    const geo = part.geometry.clone().applyMatrix4(part.matrixWorld)
    for (const name of Object.keys(geo.attributes))
      if (name !== "position" && name !== "normal") geo.deleteAttribute(name)
    if (part.castShadow) solid.add(part.material)
    same.set(part.material, [...(same.get(part.material) ?? []), geo])
  })
  o.clear()
  for (const [material, geos] of same) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), material)
    mesh.castShadow = mesh.receiveShadow = solid.has(material)
    o.add(mesh)
  }
  return o
}

/** All of the saxophone, with the lips at 0. */
function saxophone(m: PixelModel) {
  const horn = new THREE.Group()
  const add = (geo: THREE.BufferGeometry, color: string) => {
    const part = m.propPart(geo, color, false)
    horn.add(part)
    return part
  }
  const tubes: [THREE.Curve<THREE.Vector3>, (u: number) => number, string][] = [
    [
      REED,
      (u) => lerp(2.2, 4, smoothstep(u, 0, 0.7)) * closed(u, 0.12),
      REED_BLACK,
    ],
    [NECK, (u) => lerp(3, 3.6, u) * closed(u, 0.1), BRASS],
    [BODY, thick, BRASS],
  ]
  for (const [way, r, color] of tubes) {
    horn.add(m.softPart(pipe(way, r), color))
    if (color === BRASS)
      add(
        pipe(way, (u) => r(u) + 1.8 * Math.min(1, r(u) / 2), true),
        TINT.ink
      )
  }

  /** A flat disc or a ring that faces along the pipe. */
  const across = (part: THREE.Object3D, u: number) => {
    part.position.copy(BODY.getPointAt(u))
    part.quaternion.setFromUnitVectors(v3(0, 0, 1), BODY.getTangentAt(u))
    return part
  }
  const wide = thick(1)
  across(add(new THREE.CircleGeometry(wide, 36), DARK), 1).translateZ(0.1)
  across(add(new THREE.CircleGeometry(wide - 1, 36), INSIDE), 1).translateZ(0.2)
  across(add(new THREE.CircleGeometry(wide * 0.55, 30), DEEP), 1).translateZ(
    0.3
  )
  across(add(new THREE.TorusGeometry(wide, 1.1, 12, 40), SHINE), 1)
  // Bands where its pieces join.
  for (const u of [0.02, 0.68])
    across(add(new THREE.TorusGeometry(thick(u), 0.9, 10, 30), DARK), u)

  // Round key cups down the front, each with a pearl.
  for (const u of [0.08, 0.19]) {
    const at = BODY.getPointAt(u)
    const cup = add(rod(3.3, 1.4), DARK)
    cup.rotation.x = Math.PI / 2
    put(cup, at.x, at.y, at.z + thick(u) + 0.3)
    put(add(ball(2.3), TINT.paper), at.x, at.y, at.z + thick(u) + 2.7)
  }
  // One big pad on the bow.
  const at = BODY.getPointAt(0.78)
  const pad = add(rod(3.6, 1.6), DARK)
  pad.rotation.x = Math.PI / 2
  put(pad, at.x, at.y, at.z + thick(0.78) + 0.1)
  const top = add(rod(2.5, 1.8), SHINE)
  top.rotation.x = Math.PI / 2
  put(top, at.x, at.y, at.z + thick(0.78) + 0.5)
  return m.joinParts(fewer(horn), 80)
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

/** How far he turns to the side that the horn is on, in degrees. */
const SIDE = 15

/** Seconds that a note is in the air. */
const FLOAT = 1.9

export const sax: SceneMaker = (m) => {
  const group = new THREE.Group()
  /** Moves with the body, from the floor up. */
  const body = new THREE.Group()
  /** Turns about the lips. */
  const horn = airborne(saxophone(m))
  body.add(horn)
  group.add(body)
  const quaverIn = (color: string) => {
    const note = new THREE.Group()
    for (const part of quaver()) note.add(m.propPart(part, color, false))
    group.add(airborne(note))
    return note
  }

  const notes = NOTES.map((_, i) => quaverIn(i % 2 ? TINT.indigo : TINT.coral))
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
      const turn = SIDE + 4 * right - 24 * left
      // Room for the bell.
      const shift = -6.5 - 4 * right + 5 * left
      const lean = 3.5 * sway - 5 * long
      const nod = 2.5 * bob - 6 * long + 4 * squeak
      const squash =
        0.03 * bob -
        0.04 * long +
        0.05 * squeak +
        0.006 * long * Math.sin(t * 34)

      // The horn goes where the head goes.
      const lips = 31
      body.rotation.set(degToRad(nod), degToRad(turn), degToRad(-lean), "ZXY")
      body.position.x = shift
      body.scale.set(1 + 0.9 * squash, 1 - squash, 1 + 0.9 * squash)
      // It comes off the lips while he looks round.
      const off = hold(t, SQUEAK, SQUEAK + 0.25, AGAIN - 0.4, AGAIN - 0.1)
      put(horn, 5 * off, lips + 1, m.skinAt(0, lips) + 1 + 2 * off)
      horn.rotation.set(0, -0.42, 0.05 * sway + 0.22 * long - 0.05 * squeak)
      horn.scale.setScalar(0.88)
      body.updateMatrix()
      horn.updateMatrix()
      const spot = (u: number) =>
        BODY.getPointAt(u).applyMatrix4(horn.matrix).applyMatrix4(body.matrix)
      const tap = (shift: number) =>
        0.9 * on * Math.max(0, Math.sin(2 * beat + shift))

      for (const [i, note] of notes.entries()) {
        const [from, drift] = NOTES[i]
        const age = (t - from) / FLOAT
        const size = smoothstep(age, 0, 0.18) * (1 - smoothstep(age, 0.7, 1))
        note.visible = size > 0.03
        note.scale.setScalar(Math.max(0.03, 1.25 * size))
        const bell = spot(1)
        put(
          note,
          bell.x + 4 + drift * age + 2.5 * Math.sin(age * 7),
          bell.y + 6 + 40 * age,
          bell.z + 2
        )
        note.rotation.z = 0.2 * Math.sin(age * 7)
      }

      const age = (t - SQUEAK) / 0.75
      const size =
        smoothstep(age, 0, 0.2) *
        (1 - smoothstep(t, SQUEAK + 1.2, SQUEAK + 1.45))
      const from = spot(1)
      const fallen = Math.min(1, Math.max(0, age))
      dud.visible = size > 0.03
      dud.scale.setScalar(Math.max(0.03, 1.2 * size))
      // Up a little, and then down on its back in front of the feet.
      put(
        dud,
        lerp(from.x, 46, fallen),
        lerp(from.y + 6, 13, fallen) + 34 * fallen * (1 - fallen),
        lerp(from.z + 6, m.skinAt(0, lips) + 16, fallen)
      )
      dud.rotation.z = -1.75 * smoothstep(fallen, 0.1, 1)

      const [high, low] = [spot(0.35), spot(0.66)]
      return {
        body: {
          turn,
          shift,
          lean,
          nod,
          squash,
          fr: 4 * bob * +(sway > 0),
        },
        gaze: [6 * (right - left), 0],
        l: touch(high.add(v3(0, tap(0) + 8 * long, 8)), [0.7, 0.1, 0.5], {
          from: 20,
          root: -8,
        }),
        r: touch(low.add(v3(5, tap(2), 5)), [-0.75, 0.1, 0.6], {
          from: 20,
          root: 60,
        }),
      }
    },
  }
}
