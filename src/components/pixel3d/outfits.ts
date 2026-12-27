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
  /** How much higher a hat sits than usual, with hair or a cap under it. */
  lift?: number
}
export type Garment = {
  geometry: THREE.BufferGeometry
  /** Unset for cloth in a deeper shade of the head's own colour. */
  color?: string
  /** Small details have no outline, which would swallow them. */
  outlined: boolean
  /** Comes off when the face has sunglasses of its own. */
  eyewear: boolean
}
export type Outfit = {
  garments: Garment[]
  /** Height of the highest point, so the picture can make room for it. */
  top: number
  /** Has cups over the ears, where a raised arm would go. */
  cups?: boolean
  /** Goes over the top of the head. */
  hat?: boolean
  /** The top of a hat, where a horn or a leaf can stand instead. */
  peak?: THREE.Vector3
  /** Goes over the eyes. */
  glasses?: boolean
  /** Comes down to the brows. */
  band?: boolean
  /** Sits right under the mouth. */
  collar?: boolean
  /** Has sleeves, in cloth of the head's own colour. */
  sleeves?: boolean
}

const GOLD = "#f5c451"
const CREAM = "#fff3c4"
const WHITE = "#f8fafc"
const BLACK = "#1d1d26"
const SHEEN = "#5d5f74"
const NAVY = "#3a4a72"
const PURPLE = "#7d5fdc"
const PINK = "#f489b8"

/** Where things go on the face, in the 2D artwork. */
const EYES = { x: 14, y: 54 }
const HAT = 27
const EARS = 48
const NECK = 87

/** Sews pieces together, one colour at a time. */
class Tailor {
  private readonly cloth = new Map<string, THREE.BufferGeometry[]>()
  cups = false
  hat = false
  peak?: THREE.Vector3
  sleeves = false
  band = false
  collar = false
  /** Whether what is being added goes over the eyes. */
  eyewear = false

  add(geometry: THREE.BufferGeometry, color?: string, outlined = true) {
    const key = `${color ?? ""}|${outlined ? 1 : 0}|${this.eyewear ? 1 : 0}`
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
      const [color, outlined, eyewear] = key.split("|")
      const geometry = mergeGeometries(pieces)
      for (const piece of pieces) piece.dispose()
      geometry.computeBoundingBox()
      top = Math.max(top, geometry.boundingBox!.max.y)
      return {
        geometry,
        color: color || undefined,
        outlined: outlined === "1",
        eyewear: eyewear === "1",
      }
    })
    return {
      garments,
      top,
      cups: this.cups,
      hat: this.hat,
      peak: this.peak,
      glasses: garments.some((g) => g.eyewear),
      band: this.band,
      collar: this.collar,
      sleeves: this.sleeves,
    }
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

/** No hat is narrower than this, even on a head that is. */
const SMALLEST = 29

/**
 * How high a hat sits: `from` down the 2D artwork, or a little lower on a head
 * that is still narrow there, so it isn't tiny.
 */
function seatOf(fit: HeadFit, from: number) {
  let seat = fit.ground - from + (fit.lift ?? 0)
  for (let i = 0; i < 12 && fit.at(seat).r < 27; i++) seat -= 0.5
  return seat
}

/** Where a hat goes: its middle, its opening and how tall the head is in it. */
function opening(tailor: Tailor, fit: HeadFit, from: number) {
  tailor.hat = true
  const seat = seatOf(fit, from)
  const { x, r } = fit.at(seat)
  return { seat, x, r: Math.max(r, SMALLEST), high: fit.crown - seat }
}

/** Cloth that follows the body between two heights, `gap` away from it. */
function wrap(
  fit: HeadFit,
  low: number,
  high: number,
  gap: number | ((y: number) => number),
  /** Keeps the cloth behind this, which leaves the front open. */
  front: number | ((y: number) => number) = Infinity
) {
  const ROWS = 30
  const AROUND = 72
  const place: number[] = []
  const index: number[] = []
  const add = (x: number, y: number, z: number) =>
    place.push(x, y, Math.min(z, typeof front === "number" ? front : front(y)))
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
    const off = typeof gap === "number" ? gap : gap(y)
    for (let j = 0; j < AROUND; j++) {
      const a = (j / AROUND) * 2 * Math.PI
      const out = r + off / n
      add(x + out * Math.sin(a), y - (off * slope) / n, out * Math.cos(a))
    }
  }
  const ends = [low, high].map((y) => fit.at(Math.min(y, fit.crown - 0.4)).x)
  let last = ROWS * AROUND
  // Over a pointed head the cloth ends in a round tip, not a flat one.
  const [tipY, tipR] = [place[last * 3 + 1], place[last * 3 + 2]]
  const steep = Math.abs(fit.at(high - 0.3).r - fit.at(high - 0.8).r) / 0.5
  const tall = tipR * (Math.hypot(1, steep) - steep)
  if (high > fit.crown - 1)
    for (let i = 1; i <= 7; i++) {
      const b = (i / 7.2) * (Math.PI / 2)
      for (let j = 0; j < AROUND; j++) {
        const a = (j / AROUND) * 2 * Math.PI
        const out = tipR * Math.cos(b)
        add(
          ends[1] + out * Math.sin(a),
          tipY + tall * Math.sin(b),
          out * Math.cos(a)
        )
      }
      last += AROUND
    }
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

/** Where glasses sit at eye height, `gap` in front of the face. */
function atEyes(fit: HeadFit) {
  const y = fit.ground - EYES.y
  const { x: middle, r } = fit.at(y)
  const surface = (x: number, gap: number) =>
    Math.sqrt(Math.max(0, (r + gap) ** 2 - (x - middle) ** 2))
  const turn = (x: number) =>
    THREE.MathUtils.radToDeg(Math.asin((x - middle) / (r + 3)))
  /** The arm of the glasses, from the rim back along the side of the head. */
  const temple = (side: number, from: number, down: number, gap: number) => {
    const phi = THREE.MathUtils.radToDeg(
      Math.asin(Math.min(1, (side * (side * from - middle)) / (r + 2)))
    )
    return [0, 0.35, 0.7, 1].map((k) =>
      skin(fit, down, side * (phi + (76 - phi) * k), gap)
    )
  }
  return { y, surface, turn, temple }
}

/** Round glasses: a rim for each eye, a bridge, and arms along the sides. */
function glasses(tailor: Tailor, fit: HeadFit) {
  tailor.eyewear = true
  const { y, surface, turn, temple } = atEyes(fit)
  for (const side of [-1, 1]) {
    const x = side * EYES.x
    tailor.detail(
      place(
        new THREE.TorusGeometry(11.6, 1.7, 12, 48),
        [x, y, surface(x, 3)],
        [0, turn(x), 0]
      ),
      GOLD
    )
    wire(tailor, temple(side, 26, EYES.y - 2, 1.2), 1.4, GOLD)
  }
  wire(
    tailor,
    [-2.6, 0, 2.6].map((x) => v3(x, y + (x ? 1 : 2.4), surface(x, 3.4))),
    1.4,
    GOLD
  )
  tailor.eyewear = false
}

/** A rounded shape through these corners, with points close enough to bend. */
function rounded(corners: [x: number, y: number, r: number][]) {
  const path = new THREE.Path()
  corners.forEach(([x, y, r], i) => {
    const at = new THREE.Vector2(x, y)
    const toward = (n: number) => {
      const [nx, ny] = corners[(i + n + corners.length) % corners.length]
      const way = new THREE.Vector2(nx, ny).sub(at)
      return way.setLength(r).add(at)
    }
    const from = toward(-1)
    const to = toward(1)
    if (i) path.lineTo(from.x, from.y)
    else path.moveTo(from.x, from.y)
    path.quadraticCurveTo(x, y, to.x, to.y)
  })
  path.closePath()
  return path.getSpacedPoints(88).slice(0, -1)
}

/** Chunky black frames, held together at the nose with tape. */
function tapedGlasses(tailor: Tailor, fit: HeadFit) {
  tailor.eyewear = true
  const { y, surface } = atEyes(fit)
  /** Lays a flat piece on the face, `gap` in front, following its curve. */
  const worn = (flat: THREE.BufferGeometry, gap: number) => {
    const at = flat.getAttribute("position")
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i)
      at.setXYZ(i, x, y + at.getY(i), at.getZ(i) + surface(x * 0.88, gap))
    }
    flat.computeVertexNormals()
    return flat
  }
  for (const side of [-1, 1]) {
    // Heavy along the brow and lighter below, with the outer corners swept up.
    const rim = new THREE.Shape(
      rounded([
        [side * 1.9, 11, 4],
        [side * 29.4, 12.4, 3.6],
        [side * 27.4, -12.4, 6.4],
        [side * 3.6, -12.4, 6.4],
      ])
    )
    rim.holes.push(
      new THREE.Path(
        rounded([
          [side * 4.2, 7.8, 3],
          [side * 26.2, 8.2, 3],
          [side * 25.1, -10.3, 5],
          [side * 5.6, -10.3, 5],
        ])
      )
    )
    tailor.detail(worn(cutout(rim, 4, 0.9), 3.4), BLACK)
    // Flat arms that leave from the swept corners and sink in at the back.
    const { x: middle, r } = fit.at(y)
    const from = Math.asin(Math.min(1, (28.4 - side * middle) / (r + 4)))
    const back = Array.from({ length: 9 }, (_, i) => {
      const k = i / 8
      const a = from + (1.85 - from) * k
      const out = r + 3 - 2.4 * k - 14 * Math.max(0, k - 0.75)
      return v3(middle + side * out * Math.sin(a), 0, out * Math.cos(a))
    })
    const arm = cord(back, 1.35)
    arm.scale(1, 1.75, 1)
    tailor.detail(arm.translate(0, y + 8.6, 0), BLACK)
  }
  // Light catching the plastic and the glass, from the same side as the rest.
  for (const x of [-28, 4.6])
    tailor.detail(
      worn(place(rod(0.7, 9), [x + 7, 10.4, 2.1], [0, 0, 90]), 3.4),
      SHEEN
    )
  for (const x of [-22.6, 8])
    for (const [dx, long, wide] of [
      [0, 5.4, 0.85],
      [2.6, 2.6, 0.7],
    ])
      tailor.detail(
        worn(place(rod(wide, long), [x + dx, 4.4, 0.6], [0, 0, -38]), 3.4),
        WHITE
      )
  tailor.detail(worn(place(box(8, 4, 3.2, 1.2), [0, 4.8, 0]), 3.6), BLACK)
  // Wound round the bridge and on to both rims, with a loose end.
  const tape = (w: number, h: number, up: number, tilt: number, d: number) =>
    tailor.detail(
      place(box(w, h, d, 1), [0, y + up, surface(0, 3.6)], [0, 0, tilt]),
      WHITE
    )
  tape(7.4, 4, 6.8, 5, 5.6)
  tape(7.8, 4, 3.8, -7, 6)
  tailor.eyewear = false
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
  // On a head with a point, the band goes round behind the point.
  let blunt = fit.crown
  while (fit.at(blunt).r < 17) blunt -= 0.5
  const pointed = fit.crown - blunt > 7
  const top = pointed ? blunt + 3 : fit.crown
  const tall = top - y + band + 1.5
  const points = Array.from({ length: 25 }, (_, i) => {
    const a = (i / 24) * Math.PI
    const high = Math.sin(a) ** 0.86
    // Follows a head that leans or comes to a point, so the band isn't left
    // floating beside it.
    const body = fit.at(y + (top - 0.4 - y) * high)
    const round = wide * Math.abs(Math.cos(a))
    const out =
      round - Math.max(0, round - body.r - band - 1.4) * (pointed ? 0.3 : 0.85)
    return v3(
      x + (body.x - x) * 0.85 - Math.sign(Math.cos(a)) * out,
      y + tall * high,
      // Leaning back a little, away from the brows.
      -(pointed ? 17 + band : 4) * Math.sin(a) ** (pointed ? 2 : 1)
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
    tapedGlasses(tailor, fit)
    pencil(tailor, fit)
  },
  scholar(tailor, fit) {
    const { x, seat, r, high } = opening(tailor, fit, HAT - 3)
    const R = r + 2
    const tall = Math.max(high + 2.5, 13)
    // Narrows toward the top, so the tipped board clears it all round.
    tailor.add(
      place(
        lathe([
          [0, 0],
          [R - 0.6, 0],
          [R, 1],
          [R - 0.2, tall * 0.42],
          [R * 0.88, tall * 0.7],
          [R * 0.62, tall * 0.93],
          [R * 0.4, tall + 1],
          [R * 0.3, tall + 3.4],
          [0, tall + 3.4],
        ]),
        [x, seat, 0]
      ),
      NAVY
    )
    const y = seat + tall + 5
    tailor.peak = v3(x, y + 1, 0)
    // Tipped toward us, so the board reads as a diamond.
    const board = (geometry: THREE.BufferGeometry) =>
      place(geometry, [x, y, 0], [11, 0, 0])
    tailor.add(board(place(box(52, 3.6, 52, 1.4), [0, 0, 0], [0, 45, 0])), NAVY)
    tailor.detail(board(place(ball(2.6), [0, 2.4, 0])), GOLD)
    const corner = board(place(ball(1.4), [28, 2.6, 5]))
    corner.computeBoundingSphere()
    const { center } = corner.boundingSphere!
    tailor.detail(corner, GOLD)
    wire(
      tailor,
      [
        v3(x, y + 2.4, 0.5),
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
    const { x, seat, r, high } = opening(tailor, fit, HAT - 4)
    const R = r + 2
    const wide = R + 8
    const tall = Math.max(high + 5, 17)
    // One soft piece, gathered in at the band.
    const cloth = lathe(
      new THREE.SplineCurve(
        [
          [R - 1.5, 0],
          [R, 1.4],
          [R + 1, 3.4],
          [wide - 1.5, 6],
          [wide, 9.4],
          [wide - 4, tall * 0.74],
          [wide * 0.62, tall * 0.95],
          [wide * 0.25, tall],
          [0.01, tall],
        ].map(([out, y]) => new THREE.Vector2(out, y))
      )
        .getPoints(48)
        .map((p): [number, number] => [Math.max(0, p.x), p.y])
    )
    // It slouches over one ear and stands up a little on the other side.
    const slouch = (px: number, py: number) => {
      const loose = THREE.MathUtils.smoothstep(py, 1.5, 8)
      const over = px / wide
      return loose * (over > 0 ? -6 * over ** 1.7 : 2.5 * over ** 2)
    }
    const points = cloth.getAttribute("position")
    for (let i = 0; i < points.count; i++) {
      const [px, py] = [points.getX(i), points.getY(i)]
      const loose = THREE.MathUtils.smoothstep(py, 1.5, 8)
      points.setXYZ(i, px + 4 * loose, py + slouch(px, py), points.getZ(i))
    }
    cloth.computeVertexNormals()
    tailor.add(place(cloth, [x, seat, 0]), PURPLE)
    tailor.peak = v3(x + 3, seat + tall - 1.5, 0)
    tailor.detail(
      place(rod(1.8, 4.6), [x + 4, seat + tall + 1.6, 0], [4, 0, -10]),
      PURPLE
    )
  },
  hardhat(tailor, fit) {
    tailor.band = true
    tailor.hat = true
    const seat = seatOf(fit, HAT - 3.5)
    const { x, r } = fit.at(seat)
    // Never tiny, and always tall enough to look like a shell and not a lid.
    const R = Math.max(r + 4, 32)
    const tall = Math.max(fit.crown - seat + 6, R * 0.72)
    const shell = hardShell(R, tall)
    const shape = Array.from({ length: 25 }, (_, i): [number, number] => {
      const out = R * Math.cos(((i / 24) * Math.PI) / 2) ** 0.6
      return [out, shell(out)]
    })
    tailor.add(place(lathe([[0, 0], ...shape]), [x, seat, 0]), GOLD)
    // One broad ridge over the middle and a slimmer one on each side.
    for (const [side, wide, high] of [
      [0, 5.6, 2.3],
      [-0.42 * R, 2.6, 1.3],
      [0.42 * R, 2.6, 1.3],
    ])
      tailor.detail(
        place(ridge(shell, R, side, wide, high), [x, seat, 0]),
        "#fbd063"
      )
    tailor.add(place(peak(R), [x, seat + 0.6, 0]), GOLD)
    tailor.peak = v3(x, seat + tall, 0)
  },
  toque(tailor, fit) {
    tailor.band = true
    tailor.collar = true
    const { x, seat, r, high } = opening(tailor, fit, HAT - 2)
    const R = r + 2.5
    // The head can go up into the puff, so the band stays a band.
    const rise = Math.max(10, high - 15)
    tailor.add(
      place(
        lathe([
          [0, 0],
          [R - 1, 0],
          [R, 1.2],
          [R, rise + 2],
          [0, rise + 2],
        ]),
        [x, seat, 0]
      ),
      WHITE
    )
    // Soft cloth, gathered at the band and billowing over it.
    const puff = lathe(
      new THREE.SplineCurve(
        [
          [R - 2, -1],
          [R + 3.5, 1.6],
          [R + 8, 7],
          [R + 9, 14],
          [R + 4.5, 21],
          [R - 7, 26.4],
          [R * 0.4, 28.6],
          [0.01, 29],
        ].map(([out, y]) => new THREE.Vector2(out, y))
      )
        .getPoints(56)
        .map((p): [number, number] => [Math.max(0, p.x), p.y])
    )
    const points = puff.getAttribute("position")
    for (let i = 0; i < points.count; i++) {
      const [px, py, pz] = [points.getX(i), points.getY(i), points.getZ(i)]
      const fold =
        1 +
        0.016 *
          THREE.MathUtils.smoothstep(py, 1, 13) *
          Math.cos(7 * Math.atan2(px, pz))
      points.setXYZ(i, px * fold, py, pz * fold)
    }
    puff.computeVertexNormals()
    tailor.add(place(puff, [x, seat + rise, 0]), WHITE)
    tailor.peak = v3(x, seat + rise + 28, 0)
    apron(tailor, fit)
  },
  bowtie(tailor, fit) {
    tailor.collar = true
    // Low enough to leave room for an open mouth.
    const at = skin(fit, NECK + 4, 0, 4)
    const bow = new THREE.Shape()
    bow.moveTo(-2, 0)
    bow.lineTo(-12.5, 6)
    bow.quadraticCurveTo(-15, 0, -12.5, -6)
    bow.lineTo(0, -1.5)
    bow.lineTo(12.5, -6)
    bow.quadraticCurveTo(15, 0, 12.5, 6)
    bow.lineTo(0, 1.5)
    tailor.add(place(cutout(bow, 7, 1.8), [at.x, at.y, at.z]), PINK)
    tailor.add(place(plump(7, 8, 9), [at.x, at.y, at.z + 1]), "#ffd3e6")
  },
  tie(tailor, fit) {
    tailor.collar = true
    collar(tailor, fit)
    const at = skin(fit, NECK, 0, 4.6)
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
    tailor.sleeves = true
    tailor.hat = true
    const low = fit.ground - 84
    // The hood stands around the face, open from the crown to the chin, and
    // closes in below the eyes so that the arms come out of cloth.
    const up = (y: number) => THREE.MathUtils.smoothstep(y, low, low + 34)
    const gap = (y: number) => 3 + 3 * up(y)
    const front = (y: number) => 31 - 19 * up(y)
    tailor.add(wrap(fit, low - 4, fit.crown - 0.4, gap, front))
    tailor.add(wrap(fit, 8, low, 2.6))
    // A thick rolled edge around the face.
    const edge: THREE.Vector3[] = []
    const ROWS = 40
    for (let i = 0; i <= ROWS; i++) {
      const y = low - 3 + ((fit.crown - 0.4 - low + 3) * i) / ROWS
      const { x, r } = fit.at(y)
      const out = r + gap(y)
      if (out > front(y))
        edge.push(v3(x + Math.sqrt(out ** 2 - front(y) ** 2), y, front(y)))
    }
    const left = edge.map(({ x, y, z }) => v3(2 * fit.at(y).x - x, y, z))
    tailor.detail(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([...edge, ...left.reverse()], true),
        150,
        2.6,
        12,
        true
      )
    )
    for (const side of [-1, 1]) {
      const top = skin(fit, 81, side * 17, 5)
      const mid = skin(fit, 89, side * 19, 8.5)
      const end = mid.clone().add(v3(side * 0.6, -8, -0.4))
      wire(tailor, [top, mid, end], 1.3, WHITE)
      // A knot near the end.
      tailor.detail(
        place(plump(4.4, 4, 4.4), [end.x, end.y + 1.6, end.z]),
        WHITE
      )
    }
  },
}

/** The height of a hard hat's shell, by how far out from its middle. */
const hardShell = (R: number, tall: number) => (out: number) =>
  tall * Math.sqrt(Math.max(0, 1 - Math.min(1, out / R) ** (2 / 0.6)))

/** A grid of points made into a surface. `round` rolls it up into a tube. */
function grid(rows: THREE.Vector3[][], round = false) {
  const across = rows[0].length
  const index: number[] = []
  for (let i = 0; i + 1 < rows.length; i++)
    for (let j = 0; j < (round ? across : across - 1); j++) {
      const [a, b] = [i * across + j, i * across + ((j + 1) % across)]
      if (round) index.push(a, a + across, b, b, a + across, b + across)
      else index.push(a, b, a + across, b, b + across, a + across)
    }
  const geometry = new THREE.BufferGeometry().setFromPoints(rows.flat())
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** A raised band that runs over a hard hat from front to back. */
function ridge(
  shell: (out: number) => number,
  R: number,
  side: number,
  wide: number,
  high: number
) {
  const LONG = 48
  const ACROSS = 12
  const at = (px: number, a: number) => {
    const reach = Math.sqrt(R * R - px * px)
    const z = reach * Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.6
    return v3(px, shell(Math.hypot(px, z)), z)
  }
  const rows = Array.from({ length: LONG + 1 }, (_, i) => {
    const t = i / LONG
    const a = (0.1 + 0.8 * t) * Math.PI
    // Narrows and sinks in at both ends.
    const end = Math.min(1, Math.min(t, 1 - t) * 9)
    const half = wide * (0.62 + 0.38 * Math.sqrt(end))
    return Array.from({ length: ACROSS + 1 }, (_, j) => {
      const u = (j / ACROSS) * 2 - 1
      const p = at(side + u * half, a)
      const along = at(side + u * half, a + 0.01).sub(
        at(side + u * half, a - 0.01)
      )
      const over = at(side + u * half + 0.05, a).sub(
        at(side + u * half - 0.05, a)
      )
      const out = along.cross(over).normalize()
      if (out.dot(p) < 0) out.negate()
      const lift = (high + 1) * Math.sqrt(end) * (1 - u ** 6) - 1
      return p.addScaledVector(out, lift)
    })
  })
  return grid(rows)
}

/** The rim of a hard hat: a thin lip all round and a short peak in front. */
function peak(R: number) {
  const rows = Array.from({ length: 97 }, (_, i) => {
    const a = (i / 96) * 2 * Math.PI
    const front = THREE.MathUtils.smoothstep(Math.cos(a), 0.2, 0.9)
    const wide = 2.2 + 15 * front
    return Array.from({ length: 16 }, (_, j) => {
      const b = (j / 16) * 2 * Math.PI
      const out = (Math.cos(b) + 1) / 2
      const far = R - 2 + (wide + 2) * out
      const thick = 2.4
      const y = thick * Math.sin(b) - 4.6 * front * out ** 2
      return v3(far * Math.sin(a), y, far * Math.cos(a))
    })
  })
  return grid(rows, true)
}

/** Cloth laid on the front of the body. `edge` gives its outline, going round. */
function panel(
  fit: HeadFit,
  /** How far round, in degrees, and how far down, in the 2D artwork. */
  edge: [phi: number, from: number][],
  gap: number,
  thick: number
) {
  const shape = new THREE.Shape(edge.map(([x, y]) => new THREE.Vector2(x, -y)))
  const flat = new THREE.ShapeGeometry(shape)
  const at = flat.getAttribute("position")
  const corners = Array.from({ length: at.count }, (_, i) => [
    at.getX(i),
    -at.getY(i),
  ])
  const faces = [...flat.index!.array]
  flat.dispose()
  // Cut finely enough to bend with the body.
  for (let pass = 0; pass < 3; pass++) {
    const halves = new Map<string, number>()
    const half = (a: number, b: number) => {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      let i = halves.get(key)
      if (i === undefined) {
        i = corners.length
        halves.set(key, i)
        corners.push([
          (corners[a][0] + corners[b][0]) / 2,
          (corners[a][1] + corners[b][1]) / 2,
        ])
      }
      return i
    }
    for (const [a, b, c] of triples(faces.splice(0))) {
      const [d, e, f] = [half(a, b), half(b, c), half(c, a)]
      faces.push(a, d, f, d, b, e, f, e, c, d, e, f)
    }
  }
  const count = corners.length
  const points = [gap + thick, gap].flatMap((out) =>
    corners.flatMap(([phi, from]) => skin(fit, from, phi, out).toArray())
  )
  const index = [...faces]
  const open = new Map<string, [number, number]>()
  for (const [a, b, c] of triples(faces)) {
    index.push(a + count, c + count, b + count)
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ])
      if (!open.delete(`${q}|${p}`)) open.set(`${p}|${q}`, [p, q])
  }
  // The rim has points of its own, so the front stays smooth up to its edge.
  const copy = (i: number) =>
    points.push(...points.slice(i * 3, i * 3 + 3)) / 3 - 1
  for (const [p, q] of open.values()) {
    const [a, b, c, d] = [p, q, p + count, q + count].map(copy)
    index.push(a, c, b, b, c, d)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

function* triples(list: number[]) {
  for (let i = 0; i < list.length; i += 3)
    yield [list[i], list[i + 1], list[i + 2]]
}

/** A pencil tucked in at the side of the head, lying along it. */
function pencil(tailor: Tailor, fit: HeadFit) {
  const [from, phi] = [34.5, 60]
  const at = skin(fit, from, phi, 0)
  const back = skin(fit, from, phi + 2, 0)
    .sub(at)
    .normalize()
  const up = skin(fit, from - 1, phi, 0)
    .sub(at)
    .normalize()
  const out = back.clone().cross(up).normalize()
  if (out.z < 0) out.negate()
  const along = back.add(up.multiplyScalar(0.5)).normalize()
  const turn = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), along)
  at.addScaledVector(out, 2.6)
  const add = (
    geometry: THREE.BufferGeometry,
    where: number,
    color: string
  ) => {
    geometry.translate(0, where, 0)
    geometry.applyQuaternion(turn)
    tailor.detail(geometry.translate(at.x, at.y, at.z), color)
  }
  const R = 2.7
  add(new THREE.CylinderGeometry(R, R, 17, 6), 1, GOLD)
  add(new THREE.CylinderGeometry(R + 0.3, R + 0.3, 3, 20), 11, "#c9d1dc")
  add(new THREE.CapsuleGeometry(R, 2, 8, 20), 13.4, PINK)
  add(new THREE.CylinderGeometry(R, 1.1, 5, 6), -10, CREAM)
  add(new THREE.ConeGeometry(1.1, 2.4, 12).rotateX(Math.PI), -13.6, "#2b2f3a")
}

/** The body with its underside filled in, for cloth that hangs straight down. */
function hanging(fit: HeadFit, from: number): HeadFit {
  const edge = fit.ground - from
  const { x, r } = fit.at(edge)
  return {
    ...fit,
    at: (y) => (y > edge ? fit.at(y) : { x, r: r - (edge - y) * 0.16 }),
  }
}

/** A cook's apron: a bib with round corners, tied round the back. */
function apron(tailor: Tailor, fit: HeadFit) {
  const y = fit.ground - NECK
  const cloth = hanging(fit, 84)
  // The strap stops behind the bib, whose edge it would show through.
  tailor.add(wrap(cloth, y - 0.5, y + 3, 1.2, cloth.at(y).r * 0.93), WHITE)
  const [wide, top, low, round] = [44, 81.5, 100, 7]
  const edge: [number, number][] = [
    [-wide + 6, top],
    [wide - 6, top],
  ]
  for (const side of [1, -1])
    for (let i = 0; i <= 6; i++) {
      const a = ((side > 0 ? i : 6 - i) / 6) * (Math.PI / 2)
      edge.push([
        side * (wide - round * 2 * (1 - Math.cos(a))),
        low - round * (1 - Math.sin(a)),
      ])
    }
  tailor.add(panel(cloth, edge, 1, 1.8), WHITE)
  // A pocket in the middle.
  const pocket: [number, number][] = [
    [-15, 87.5],
    [-14, 92],
    [-9, 94],
    [0, 94.2],
    [9, 94],
    [14, 92],
    [15, 87.5],
    [0, 87.5],
    [-15, 87.5],
  ]
  wire(
    tailor,
    pocket.map(([phi, from]) => skin(cloth, from, phi, 2.9)),
    0.55,
    "#8d97a8"
  )
}

/** A shirt collar, folded down into a point either side of the knot. */
function collar(tailor: Tailor, fit: HeadFit) {
  const y = fit.ground - NECK
  const cloth = hanging(fit, 83)
  // Only round the back, as the two points make up the front.
  tailor.add(wrap(cloth, y - 0.5, y + 3.5, 1.4, cloth.at(y).r * 0.4), WHITE)
  for (const side of [-1, 1])
    tailor.add(
      panel(
        cloth,
        (
          [
            [2, 82],
            [66, 82.8],
            [58, 86.5],
            [26, 93.5],
            [4, 87],
          ] as [number, number][]
        ).map(([phi, from]) => [side * phi, from]),
        1.2,
        2
      ),
      WHITE
    )
}

const HATS = new Set(["hardhat", "beret", "scholar", "toque"])

/** Undefined for nothing to wear. */
export function makeOutfit(
  name: string,
  fit: HeadFit,
  /** The head with what is on it, which is what a hat goes over. */
  padded = fit
): Outfit | undefined {
  const make = MAKERS[name]
  if (!make) return undefined
  const tailor = new Tailor()
  make(tailor, HATS.has(name) ? padded : fit)
  return tailor.done()
}
