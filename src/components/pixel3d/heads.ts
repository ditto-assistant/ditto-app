import * as THREE from "three"
import { COMPANION_HEAD_SHAPES } from "@/components/chat/pixelEngine"
import type { PixelShape } from "@/components/shell/pixelAvatarCustomization"

/**
 * What a head has besides its body: antennae, ears, horns and so on. The body
 * is one outline spun round, so anything that sticks out is added here.
 *
 * Points are in the 2D artwork's units, measured from the middle: x to the
 * right, y down from the top of the design box, z towards the viewer.
 */
export interface HeadExtra {
  geo: THREE.BufferGeometry
  /** Always a shade of the Pixel's own colour, never a second one. */
  color: "skin" | "light" | "deep"
  /** Off for a mark on a surface, which needs no line round it. */
  line?: boolean
  /** On top of the head, where any hat or hood goes instead. */
  crown?: boolean
  /** On the back, where only a hood covers it. */
  back?: boolean
  /** Grows where a hat goes, so it moves aside for one. */
  aside?: Aside
}
type Point = [x: number, y: number, z?: number]
/**
 * How an ear or a horn makes room for a hat: what was at `from` goes to `to`,
 * turned outwards by `turn` degrees. Given for the right side of the head.
 */
export type Aside = { side: -1 | 1; from: Point; to: Point; turn: number }

const aside = (side: -1 | 1, from: Point, to: Point, turn: number): Aside => ({
  side,
  from,
  to,
  turn,
})

/** Where an aside puts something, measured from the top of the design box. */
export function asideMatrix({ side, from, to, turn }: Aside) {
  const put = (p: Point) => at([side * p[0], p[1], p[2]])
  const back = put(from).negate()
  return new THREE.Matrix4()
    .setPosition(put(to))
    .multiply(new THREE.Matrix4().makeRotationZ((-side * turn * Math.PI) / 180))
    .multiply(new THREE.Matrix4().setPosition(back))
}

const at = ([x, y, z = 0]: Point) => new THREE.Vector3(x, -y, z)
const UP = new THREE.Vector3(0, 1, 0)
const SIDES = [-1, 1] as const

/** A ball, or an egg when given three radii, tilted by `roll` degrees. */
function ball(p: Point, r: number | [number, number, number], roll = 0) {
  const g = new THREE.SphereGeometry(1, 32, 24)
  if (typeof r === "number") g.scale(r, r, r)
  else g.scale(...r)
  g.rotateZ((-roll * Math.PI) / 180)
  const { x, y, z } = at(p)
  return g.translate(x, y, z)
}

/** A round bar along a curve, `from` thick at the start and `to` at the tip. */
function bar(points: Point[], from: number, to: number) {
  const curve = new THREE.CatmullRomCurve3(points.map(at))
  const LONG = 28
  const ROUND = 18
  const frames = curve.computeFrenetFrames(LONG)
  const pos: number[] = []
  const idx: number[] = []
  const v = new THREE.Vector3()
  const add = (p: THREE.Vector3, i: number, r: number) => {
    for (let j = 0; j < ROUND; j++) {
      const a = (j / ROUND) * 2 * Math.PI
      v.copy(p)
        .addScaledVector(frames.normals[i], Math.cos(a) * r)
        .addScaledVector(frames.binormals[i], Math.sin(a) * r)
      pos.push(v.x, v.y, v.z)
    }
  }
  for (let i = 0; i <= LONG; i++)
    add(curve.getPointAt(i / LONG), i, from + ((to - from) * i) / LONG)
  // A rounded tip.
  const tip = curve.getPointAt(1)
  const CAP = 6
  for (let i = 1; i <= CAP; i++) {
    const a = (i / CAP) * (Math.PI / 2)
    add(
      tip.clone().addScaledVector(frames.tangents[LONG], Math.sin(a) * to),
      LONG,
      Math.max(0.01, Math.cos(a) * to)
    )
  }
  const rings = LONG + CAP + 1
  for (let i = 0; i < rings - 1; i++)
    for (let j = 0; j < ROUND; j++) {
      const a = i * ROUND + j
      const b = i * ROUND + ((j + 1) % ROUND)
      idx.push(a, b, a + ROUND, b, b + ROUND, a + ROUND)
    }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** A shape turned on a lathe: [radius, height] from the bottom up. */
function turned(rows: [number, number][], base: Point, tip: Point) {
  const from = at(base)
  const curve = new THREE.SplineCurve(
    rows.map(([r, h]) => new THREE.Vector2(r, h))
  )
  const points = curve.getPoints(40)
  for (const p of points) p.x = Math.max(0, p.x)
  return new THREE.LatheGeometry(points, 40)
    .applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        UP,
        at(tip).sub(from).normalize()
      )
    )
    .translate(from.x, from.y, from.z)
}

type Head = { shape: PixelShape; extras: () => HeadExtra[] }

const HEADS: Head[] = [
  {
    shape: "alien",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => [
        {
          geo: bar(
            [
              [s * 17, 22],
              [s * 21, 11],
              [s * 29, 4],
            ],
            2.7,
            2.3
          ),
          color: "skin",
          crown: true,
        },
        { geo: ball([s * 30, 3], 5.6), color: "light", crown: true },
      ]),
  },
  {
    shape: "robot",
    extras: () => [
      {
        geo: bar(
          [
            [0, 22],
            [0, 14],
            [0, 8],
          ],
          2.6,
          2.6
        ),
        color: "deep",
        crown: true,
      },
      { geo: ball([0, 5], 5.6), color: "light", crown: true },
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: turned(
            [
              [0, 0],
              [7.8, 0.2],
              [8.2, 2.4],
              [7.4, 4.6],
              [4.6, 5.8],
              [0, 6],
            ],
            [s * 38.5, 32, -7],
            [s * 60, 32, -11]
          ),
          color: "light",
        })
      ),
    ],
  },
  {
    shape: "bunny",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => [
        {
          geo: ball([s * 19, 18, -2], [8.6, 20, 6], s * 13),
          color: "skin",
          aside: aside(s, [15, 34], [34, 33, -3], 60),
        },
        {
          geo: ball([s * 19.3, 17, 2.6], [4.4, 13, 2.2], s * 13),
          color: "light",
          line: false,
          aside: aside(s, [15, 34], [34, 33, -3], 60),
        },
      ]),
  },
  {
    shape: "bear",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => [
        {
          geo: ball([s * 32, 18, -2], [13, 13, 8]),
          color: "skin",
          aside: aside(s, [32, 18], [38, 20, -4], 0),
        },
        {
          geo: ball([s * 32.6, 17.4, 3.6], [7.4, 7.4, 3.4]),
          color: "deep",
          line: false,
          aside: aside(s, [32, 18], [38, 20, -4], 0),
        },
      ]),
  },
  {
    shape: "dragon",
    extras: () => [
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: bar(
            [
              [s * 23, 27],
              [s * 32, 13],
              [s * 29, 0],
            ],
            7.2,
            1.6
          ),
          color: "light",
          aside: aside(s, [23, 27], [35, 27, -3], 24),
        })
      ),
      // Little fins where ears would be.
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: turned(
            [
              [0, -4],
              [8.5, 0],
              [6, 8],
              [2.4, 14.6],
              [0, 15.6],
            ],
            [s * 34, 31, -4],
            [s * 50, 17, -8]
          ),
          color: "deep",
        })
      ),
      // A crest over the top and down the back.
      ...[
        [2, 17],
        [-32, 16],
        [-62, 13],
        [-90, 10],
      ].map(([deg, tall]): HeadExtra => {
        const a = (deg * Math.PI) / 180
        const y = (r: number) => 57 - r * Math.cos(a)
        const z = (r: number) => r * Math.sin(a)
        return {
          geo: turned(
            [
              [0, -3],
              [7.5, 0],
              [4.6, tall * 0.55],
              [1.8, tall * 0.94],
              [0, tall],
            ],
            [0, y(40), z(41)],
            [0, y(60), z(61)]
          ),
          color: "deep",
          crown: deg > -40,
          back: deg < -40,
        }
      }),
    ],
  },
  {
    shape: "mushroom",
    extras: () => [
      {
        geo: turned(
          [
            [0, 0],
            [32, 0.5],
            [39, 1],
            [41.5, 5],
            [40, 12],
            [34, 22],
            [18, 28.5],
            [0, 30.5],
          ],
          [0, 30],
          [0, 0]
        ),
        color: "deep",
        crown: true,
      },
      ...(
        [
          [0, 9, 28.5, 7.5],
          [-24, 14, 27, 5.6],
          [24.5, 17, 28, 6],
          [-38, 19, 10, 4.8],
          [38, 17, 2, 4.4],
          [0, 9, -28.5, 7.5],
          [-26, 14, -25, 5.6],
          [26, 14, -25, 5.6],
        ] as const
      ).map(
        ([x, y, z, r]): HeadExtra => ({
          geo: ball([x, y, z], [r, r * 0.86, r * 0.6]),
          color: "light",
          line: false,
          crown: true,
        })
      ),
    ],
  },
  {
    shape: "sprout",
    extras: () => [
      {
        geo: bar(
          [
            [0, 24],
            [0.6, 16],
            [0, 9],
          ],
          2.8,
          2.3
        ),
        color: "deep",
        crown: true,
      },
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: ball([s * 11.5, s < 0 ? 5.5 : 3.5, 1], [12, 5.6, 3.4], s * -24),
          color: "light",
          crown: true,
        })
      ),
    ],
  },
  {
    shape: "axolotl",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] =>
        (
          [
            [27, 25, 37, 4],
            [33, 28, 48, 9],
            [37, 34, 53, 19],
          ] as const
        ).map(
          ([x, y, tx, ty]): HeadExtra => ({
            geo: bar(
              [
                [s * x, y, -3],
                [s * ((x + tx) / 2 + 1), (y + ty) / 2 + 1.5, -4],
                [s * tx, ty, -5],
              ],
              5.4,
              3.4
            ),
            color: "light",
            aside: aside(s, [30, 28], [35, 30], 6),
          })
        )
      ),
  },
  {
    shape: "unicorn",
    extras: () => [
      {
        geo: turned(
          [
            [0, -4],
            [8.6, -3],
            [8.2, 1],
            [6.6, 4],
            [6.8, 6],
            [5, 10],
            [5.2, 12],
            [3.4, 16],
            [3.4, 18],
            [1.4, 24],
            [0, 25],
          ],
          [0, 24, 14],
          [0, -10, 24]
        ),
        color: "light",
        crown: true,
      },
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: turned(
            [
              [0, -6],
              [8, -2],
              [8, 4],
              [4.6, 13],
              [1.8, 17],
              [0, 17.8],
            ],
            [s * 27, 25, -3],
            [s * 35, 4, -3]
          ),
          color: "skin",
          aside: aside(s, [27, 25], [36, 30, -3], 26),
        })
      ),
    ],
  },
  {
    shape: "deer",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => [
        {
          geo: bar(
            [
              [s * 14, 28],
              [s * 19, 16],
              [s * 30, 9],
              [s * 33, 1],
            ],
            3.4,
            2.4
          ),
          color: "deep",
          aside: aside(s, [14, 28], [32, 27, -3], 44),
        },
        {
          geo: bar(
            [
              [s * 19, 15],
              [s * 17, 8],
              [s * 18, 3],
            ],
            2.8,
            2.2
          ),
          color: "deep",
          aside: aside(s, [14, 28], [32, 27, -3], 44),
        },
        { geo: ball([s * 37, 28, -3], [12, 6.2, 4.4], s * -14), color: "skin" },
      ]),
  },
  {
    shape: "sheep",
    extras: () => [
      ...(
        [
          [0, 19, 13, 13],
          [-16, 23, 12, 11],
          [16, 23, 12, 11],
          [-9, 16, -4, 13],
          [10, 16, -4, 13],
          [-27, 28, -2, 11],
          [27, 28, -2, 11],
          [-18, 24, -18, 13],
          [18, 24, -18, 13],
          [0, 22, -22, 14],
        ] as const
      ).map(
        ([x, y, z, r]): HeadExtra => ({
          geo: ball([x, y, z], r),
          color: "light",
          crown: true,
        })
      ),
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: ball([s * 40, 30, -7], [11, 5.8, 4.6], s * 6),
          color: "skin",
        })
      ),
    ],
  },
  {
    shape: "pineapple",
    extras: () =>
      [
        [0, 0, 27],
        [12, -9, 24],
        [-12, -9, 24],
        [23, 2, 19],
        [-23, 2, 19],
        [11, 11, 18],
        [-11, 11, 18],
        [0, -16, 20],
      ].map(
        ([x, z, tall]): HeadExtra => ({
          geo: turned(
            [
              [0, -5],
              [6, 0],
              [7, tall * 0.35],
              [4.4, tall * 0.75],
              [1.6, tall * 0.96],
              [0, tall],
            ],
            [x * 0.42, 27, z * 0.6],
            [x * 1.5, 27 - tall, z * 1.6]
          ),
          color: "deep",
          crown: true,
        })
      ),
  },
]

const byPath = new Map(
  HEADS.map((h) => [COMPANION_HEAD_SHAPES[h.shape].outer, h])
)
const built = new Map<string, HeadExtra[]>()
/** Built once and shared by every Pixel with the same head. */
export function extrasFor(path: string): HeadExtra[] {
  let extras = built.get(path)
  if (!extras) built.set(path, (extras = byPath.get(path)?.extras() ?? []))
  return extras
}

/** The same for the plain pointed ears, which are part of the outline. */
export const earAside = (side: -1 | 1) =>
  asideMatrix(aside(side, [22, 26], [35, 31, -3], 26))

const reaches = new Map<string, Map<number, [number, number]>>()
/**
 * How far ears, horns and the like stick out to the left and right of the
 * middle, `row` units down from the top of the design box.
 */
export function reachOf(
  path: string,
  row: number,
  hat = false
): [number, number] {
  const name = `${path}|${hat}`
  let rows = reaches.get(name)
  if (!rows) {
    reaches.set(name, (rows = new Map()))
    const v = new THREE.Vector3()
    for (const { geo, aside, crown } of extrasFor(path)) {
      if (hat && crown) continue
      const moved = hat && aside && asideMatrix(aside)
      const at = geo.getAttribute("position")
      for (let i = 0; i < at.count; i++) {
        v.fromBufferAttribute(at, i)
        if (moved) v.applyMatrix4(moved)
        const key = Math.round(-v.y / 2)
        const far = rows.get(key) ?? [0, 0]
        far[0] = Math.max(far[0], -v.x)
        far[1] = Math.max(far[1], v.x)
        rows.set(key, far)
      }
    }
  }
  return rows.get(Math.round(row / 2)) ?? [0, 0]
}
