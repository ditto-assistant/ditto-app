import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { ball, box, cutout, plump, put, rod, v3 } from "./stage"

/**
 * What agents wear: the 3D version of each role prop in PixelAvatar.
 *
 * Everything is fitted to the head it goes on, so one set of clothes suits
 * every head shape. Heights are given the way the 2D artwork has them, from the
 * top down, because the face is in the same place on every head.
 */
export type HeadFit = {
  /** Height of the crown above the ground, between any ears. */
  crown: number
  /** The middle and the radius of the body at a height above the ground. */
  at: (height: number) => { x: number; r: number }
  /** Where the ground is in the 2D artwork. */
  ground: number
}
export type Garment = {
  geometry: THREE.BufferGeometry
  /** Unset for cloth in a deeper shade of the head's own colour. */
  color?: string
  /** Small details have no outline, which would swallow them. */
  outlined: boolean
}
export type Outfit = {
  garments: Garment[]
  /** Height of the highest point, so the picture can make room for it. */
  top: number
  /** Has cups over the ears, where a raised arm would go. */
  cups?: boolean
  /** Goes on over the ears, which would poke out through it. */
  overEars?: boolean
}

const GOLD = "#f5c451"
const CREAM = "#fff3c4"
const WHITE = "#f8fafc"
const NAVY = "#3a4a72"
const PURPLE = "#7d5fdc"
const PINK = "#f489b8"
const RED = "#f26b5b"

/** Where things go on the face, in the 2D artwork. */
const EYES = { x: 14, y: 54 }
const HAT = 27
const EARS = 48
const NECK = 87

/** Sews pieces together, one colour at a time. */
class Tailor {
  private readonly cloth = new Map<string, THREE.BufferGeometry[]>()
  cups = false
  overEars = false

  add(geometry: THREE.BufferGeometry, color?: string, outlined = true) {
    const key = `${color ?? ""}|${outlined ? 1 : 0}`
    const plain = geometry.index ? geometry.toNonIndexed() : geometry
    if (plain !== geometry) geometry.dispose()
    plain.deleteAttribute("uv")
    const list = this.cloth.get(key)
    if (list) list.push(plain)
    else this.cloth.set(key, [plain])
    return this
  }

  detail(geometry: THREE.BufferGeometry, color?: string) {
    return this.add(geometry, color, false)
  }

  done(): Outfit {
    let top = 0
    const garments = [...this.cloth].map(([key, pieces]) => {
      const [color, outlined] = key.split("|")
      const geometry = mergeGeometries(pieces)
      for (const piece of pieces) piece.dispose()
      geometry.computeBoundingBox()
      top = Math.max(top, geometry.boundingBox!.max.y)
      return { geometry, color: color || undefined, outlined: outlined === "1" }
    })
    return { garments, top, cups: this.cups, overEars: this.overEars }
  }
}

/** Moves a piece to where it belongs, turned by degrees. */
function place(
  geometry: THREE.BufferGeometry,
  [x, y, z]: [number, number, number],
  [rx, ry, rz]: [number, number, number] = [0, 0, 0]
) {
  const o = put(new THREE.Object3D(), x, y, z)
  o.rotation.set(
    ...([rx, ry, rz].map(THREE.MathUtils.degToRad) as [number, number, number])
  )
  o.updateMatrix()
  return geometry.applyMatrix4(o.matrix)
}

const cord = (points: THREE.Vector3[], r: number) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 40, r, 10)

/** A cord with rounded ends. */
function wire(
  tailor: Tailor,
  points: THREE.Vector3[],
  r: number,
  color: string
) {
  tailor.detail(cord(points, r), color)
  for (const end of [points[0], points[points.length - 1]])
    tailor.detail(place(ball(r), [end.x, end.y, end.z]), color)
}

const lathe = (points: [r: number, y: number][]) =>
  new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    56
  )

/** A cap over the crown, fuller than any head that goes in it. */
function dome(fit: HeadFit, from: number, gap: number) {
  const seat = fit.ground - from
  const { x, r } = fit.at(seat)
  const tall = fit.crown - seat + gap
  const points: [number, number][] = [[0, 0]]
  for (let i = 0; i <= 18; i++) {
    const a = ((i / 18) * Math.PI) / 2
    points.push([
      Math.max(0, (r + gap) * Math.cos(a) ** 0.8),
      tall * Math.sin(a),
    ])
  }
  return { geometry: place(lathe(points), [x, seat, 0]), seat, x, r, tall }
}

/** Cloth that follows the body between two heights, `gap` away from it. */
function wrap(
  fit: HeadFit,
  low: number,
  high: number,
  gap: number,
  /** Keeps the cloth behind this, which leaves the front open. */
  front = Infinity
) {
  const ROWS = 30
  const AROUND = 72
  const place: number[] = []
  const index: number[] = []
  const add = (x: number, y: number, z: number) =>
    place.push(x, y, Math.min(z, front))
  for (let i = 0; i <= ROWS; i++) {
    // Closer together toward the ends, where the body turns fastest.
    const y = low + ((high - low) * (1 - Math.cos((Math.PI * i) / ROWS))) / 2
    const { x, r } = fit.at(Math.min(y, fit.crown - 0.4))
    // The way the surface faces, so the cloth is as thick on top as beside.
    const step = 0.5
    const slope =
      (fit.at(Math.min(y + step, fit.crown - 0.2)).r - fit.at(y - step).r) /
      (2 * step)
    const n = Math.hypot(1, slope)
    for (let j = 0; j < AROUND; j++) {
      const a = (j / AROUND) * 2 * Math.PI
      const out = r + gap / n
      add(x + out * Math.sin(a), y - (gap * slope) / n, out * Math.cos(a))
    }
  }
  const ends = [low, high].map((y) => fit.at(Math.min(y, fit.crown - 0.4)).x)
  const last = ROWS * AROUND
  const bottom = place.length / 3
  add(ends[0], place[1], 0)
  add(ends[1], place[last * 3 + 1], 0)
  for (let j = 0; j < AROUND; j++) {
    const k = (j + 1) % AROUND
    index.push(bottom, k, j, bottom + 1, last + j, last + k)
    for (let a = 0; a < last; a += AROUND) {
      const b = a + AROUND
      index.push(a + j, a + k, b + j, b + j, a + k, b + k)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(place, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** A point on the front of the body, `phi` degrees round toward +x. */
function skin(fit: HeadFit, from: number, phi: number, gap: number) {
  const y = fit.ground - from
  const { x, r } = fit.at(y)
  const a = THREE.MathUtils.degToRad(phi)
  return v3(x + (r + gap) * Math.sin(a), y, (r + gap) * Math.cos(a))
}

/** Round glasses: a rim for each eye, a bridge, and arms along the sides. */
function glasses(tailor: Tailor, fit: HeadFit) {
  const y = fit.ground - EYES.y
  const { x: middle, r } = fit.at(y)
  const R = 11.6
  const surface = (x: number, gap: number) =>
    Math.sqrt(Math.max(0, (r + gap) ** 2 - (x - middle) ** 2))
  for (const side of [-1, 1]) {
    const x = side * EYES.x
    const turn = THREE.MathUtils.radToDeg(Math.asin((x - middle) / (r + 3)))
    tailor.detail(
      place(
        new THREE.TorusGeometry(R, 1.7, 12, 48),
        [x, y, surface(x, 3)],
        [0, turn, 0]
      ),
      GOLD
    )
    const edge = 26
    const phi = THREE.MathUtils.radToDeg(
      Math.asin(Math.min(1, (side * (side * edge - middle)) / (r + 2)))
    )
    wire(
      tailor,
      [0, 0.35, 0.7, 1].map((k) =>
        skin(fit, EYES.y - 2, side * (phi + (76 - phi) * k), 1.2)
      ),
      1.4,
      GOLD
    )
  }
  wire(
    tailor,
    [-2.6, 0, 2.6].map((x) => v3(x, y + (x ? 1 : 2.4), surface(x, 3.4))),
    1.4,
    GOLD
  )
}

/** The band and the two cups of headphones. */
function headphones(
  tailor: Tailor,
  fit: HeadFit,
  { color, band, cup }: { color: string; band: number; cup: [number, number] }
) {
  tailor.cups = true
  const y = fit.ground - EARS
  const { x, r } = fit.at(y)
  const wide = r + 2.5
  const tall = fit.crown - y + band + 1.5
  const points = Array.from({ length: 25 }, (_, i) => {
    const a = (i / 24) * Math.PI
    const high = Math.sin(a) ** 0.86
    // Follows a head that leans or comes to a point, so the band isn't left
    // floating beside it.
    const body = fit.at(y + (fit.crown - 0.4 - y) * high)
    const round = wide * Math.abs(Math.cos(a))
    const out = round - Math.max(0, round - body.r - band - 2) * 0.7
    return v3(
      x + (body.x - x) * 0.7 - Math.sign(Math.cos(a)) * out,
      y + tall * high,
      // Leaning back a little, away from the brows.
      -4 * Math.sin(a)
    )
  })
  tailor.add(cord(points, band), color)
  for (const side of [-1, 1])
    tailor.add(
      place(plump(cup[0], cup[1], cup[1]), [x + side * wide, y, 0]),
      color
    )
  return { x, y, wide }
}

const MAKERS: Record<string, (tailor: Tailor, fit: HeadFit) => void> = {
  headset(tailor, fit) {
    const { x, y, wide } = headphones(tailor, fit, {
      color: GOLD,
      band: 2.6,
      cup: [9, 21],
    })
    const tip = skin(fit, 76, -34, 5)
    wire(
      tailor,
      [
        v3(x - wide + 1, y - 5, 9),
        skin(fit, 60, -56, 5),
        skin(fit, 70, -46, 5),
        tip,
      ],
      1.6,
      GOLD
    )
    tailor.detail(place(ball(3.6), [tip.x, tip.y, tip.z]), CREAM)
  },
  cansmax(tailor, fit) {
    headphones(tailor, fit, { color: WHITE, band: 3.4, cup: [11, 26] })
  },
  readers(tailor, fit) {
    glasses(tailor, fit)
    // A pencil tucked in beside the crown.
    const at = skin(fit, 32, 58, 2)
    const pencil = (geometry: THREE.BufferGeometry, along: number) =>
      place(place(geometry, [0, along, 0]), [at.x, at.y, at.z], [0, 0, -30])
    tailor.add(pencil(rod(3, 15), 0), GOLD)
    tailor.add(pencil(ball(3.4), 10.5), PINK)
    tailor.add(pencil(new THREE.ConeGeometry(3, 7, 20), -13), CREAM)
  },
  scholar(tailor, fit) {
    const cap = dome(fit, HAT - 3, 2.5)
    tailor.add(cap.geometry, NAVY)
    const y = cap.seat + cap.tall + 1
    // Tipped toward us, so the board reads as a diamond.
    const board = (geometry: THREE.BufferGeometry) =>
      place(geometry, [cap.x, y, 0], [15, 0, 0])
    tailor.add(board(place(box(50, 4, 50, 1.4), [0, 0, 0], [0, 45, 0])), NAVY)
    tailor.detail(board(place(ball(2.6), [0, 2.6, 0])), GOLD)
    const corner = board(place(ball(1.4), [27, 2.8, 5]))
    corner.computeBoundingSphere()
    const { center } = corner.boundingSphere!
    tailor.detail(corner, GOLD)
    wire(
      tailor,
      [
        v3(cap.x, y + 2.6, 0.7),
        center.clone(),
        center.clone().add(v3(5, -5, 2)),
        center.clone().add(v3(5.5, -15, 2)),
      ],
      1.3,
      GOLD
    )
    tailor.detail(
      place(rod(2.6, 4), [center.x + 5.5, center.y - 17, center.z + 2]),
      GOLD
    )
    glasses(tailor, fit)
  },
  beret(tailor, fit) {
    const cap = dome(fit, HAT - 4, 2)
    tailor.add(cap.geometry, PURPLE)
    const top = cap.seat + cap.tall
    const wide = cap.r * 2 + 18
    const tilt: [number, number, number] = [6, 0, -9]
    tailor.add(
      place(plump(wide, 19, wide * 0.92, 2.3), [cap.x + 4, top - 5, -2], tilt),
      PURPLE
    )
    tailor.add(place(rod(1.8, 5), [cap.x + 5.5, top + 6, -2], tilt), PURPLE)
  },
  hardhat(tailor, fit) {
    const cap = dome(fit, HAT, 4)
    tailor.add(cap.geometry, GOLD)
    const { x, r, seat, tall } = cap
    // The brim is longer in front, over the eyes.
    const brim = plump((r + 9) * 2, 5, (r + 9) * 2, 2.6)
    const points = brim.getAttribute("position")
    for (let i = 0; i < points.count; i++) {
      const z = points.getZ(i)
      if (z > 0) points.setZ(i, z * 1.1)
    }
    brim.computeVertexNormals()
    tailor.add(place(brim, [x, seat + 1, 0]), GOLD)
    for (const [side, size] of [
      [-10, 0.93],
      [0, 1],
      [10, 0.93],
    ]) {
      const ridge = Array.from({ length: 17 }, (_, i) => {
        const a = (0.1 + (i / 16) * 0.8) * Math.PI
        return v3(
          x + side,
          seat + (tall + 0.6) * size * Math.sin(a),
          (r + 4.4) *
            size *
            Math.sign(Math.cos(a)) *
            Math.abs(Math.cos(a)) ** 0.8
        )
      })
      wire(tailor, ridge, 2, "#ffe08a")
    }
  },
  toque(tailor, fit) {
    tailor.overEars = true
    const seat = fit.ground - HAT + 2
    const { x, r } = fit.at(seat)
    const R = r + 2.5
    const rise = Math.max(13, fit.crown - seat + 1)
    tailor.add(
      place(
        lathe([
          [0, 0],
          [R - 1, 0],
          [R, 1.2],
          [R, rise - 1],
          [R - 1, rise],
          [0, rise],
        ]),
        [x, seat, 0]
      ),
      WHITE
    )
    // Gathered cloth, puffing out over the band.
    const puff = plump(R * 2 + 15, 24, R * 2 + 15, 2.4)
    const points = puff.getAttribute("position")
    for (let i = 0; i < points.count; i++) {
      const px = points.getX(i)
      const pz = points.getZ(i)
      const fold = 1 + 0.06 * Math.cos(9 * Math.atan2(px, pz))
      points.setX(i, px * fold)
      points.setZ(i, pz * fold)
    }
    puff.computeVertexNormals()
    tailor.add(place(puff, [x, seat + rise + 7, 0]), WHITE)
    scarf(tailor, fit)
  },
  bowtie(tailor, fit) {
    const at = skin(fit, NECK, 0, 3)
    const bow = new THREE.Shape()
    bow.moveTo(-2, 0)
    bow.lineTo(-14, 7)
    bow.quadraticCurveTo(-17, 0, -14, -7)
    bow.lineTo(0, -1.5)
    bow.lineTo(14, -7)
    bow.quadraticCurveTo(17, 0, 14, 7)
    bow.lineTo(0, 1.5)
    tailor.add(place(cutout(bow, 7, 1.8), [at.x, at.y, at.z]), PINK)
    tailor.add(place(plump(8, 9, 9), [at.x, at.y, at.z + 1]), "#ffd3e6")
  },
  tie(tailor, fit) {
    const y = fit.ground - NECK
    tailor.add(wrap(fit, y - 2.5, y + 3, 1.8), WHITE)
    const at = skin(fit, NECK, 0, 4)
    const blade = new THREE.Shape()
    blade.moveTo(-2.6, 0)
    blade.lineTo(2.6, 0)
    blade.lineTo(5.2, -9)
    blade.lineTo(0, -13)
    blade.lineTo(-5.2, -9)
    tailor.add(place(cutout(blade, 5, 1.4), [at.x, at.y - 1, at.z]), "#6d5ce7")
    tailor.add(place(plump(10, 8, 7), [at.x, at.y + 1, at.z + 1]), "#8b7cf0")
  },
  hoodie(tailor, fit) {
    const low = fit.ground - 84
    // The hood stands around the face, open from the crown to the chin.
    tailor.add(wrap(fit, low - 4, fit.crown - 0.4, 6, 12))
    tailor.add(wrap(fit, 8, low, 2.6))
    for (const side of [-1, 1]) {
      const top = skin(fit, 86, side * 15, 3.6)
      const end = skin(fit, 94, side * 17, 7)
      wire(tailor, [top, top.clone().lerp(end, 0.5), end], 1.5, WHITE)
      tailor.detail(place(ball(2.5), [end.x, end.y, end.z]), WHITE)
    }
  },
}

function scarf(tailor: Tailor, fit: HeadFit) {
  const y = fit.ground - NECK
  tailor.add(wrap(fit, y - 2, y + 3.5, 2.2), RED)
  const at = skin(fit, NECK, 0, 3)
  const corner = new THREE.Shape()
  corner.moveTo(-9, 2)
  corner.lineTo(9, 2)
  corner.lineTo(0, -10)
  tailor.add(place(cutout(corner, 5, 1.6), [at.x, at.y - 1, at.z]), RED)
}

/** Undefined for nothing to wear. */
export function makeOutfit(name: string, fit: HeadFit): Outfit | undefined {
  const make = MAKERS[name]
  if (!make) return undefined
  const tailor = new Tailor()
  make(tailor, fit)
  return tailor.done()
}
