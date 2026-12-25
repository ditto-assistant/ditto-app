import * as THREE from "three"
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js"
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
  /** What it does when something is worn. It stays put where not given. */
  when?: Partial<Record<Wearing, Shift>>
}
/** A hat on top, a hood around the head, or headphones. */
export type Wearing = "hat" | "hood" | "cups"
/**
 * Goes away, stands on top of the hat instead of the head, or moves to a new
 * place, measured from the top of the design box.
 */
export type Shift = "hide" | "ride" | THREE.Matrix4
type Point = [x: number, y: number, z?: number]

const at = ([x, y, z = 0]: Point) => new THREE.Vector3(x, -y, z)
const UP = new THREE.Vector3(0, 1, 0)
const SIDES = [-1, 1] as const

/**
 * How an ear or a horn makes room for a hat: what was at `from` goes to `to`,
 * turned outwards by `turn` degrees. Given for the right side of the head.
 */
function aside(side: -1 | 1, from: Point, to: Point, turn: number) {
  const put = (p: Point) => at([side * p[0], p[1], p[2]])
  return move(put(to))
    .multiply(new THREE.Matrix4().makeRotationZ((-side * turn * Math.PI) / 180))
    .multiply(move(put(from).negate()))
}
const move = (by: THREE.Vector3) => new THREE.Matrix4().setPosition(by)
/** Pressed down on the head to `k` of its height by a hat on top of it. */
const pressed = (base: number, k: number) =>
  move(at([0, base]))
    .multiply(new THREE.Matrix4().makeScale(1, k, 1))
    .multiply(move(at([0, -base])))
/** Behind the band of headphones, which would go through it. */
const BEHIND_BAND = { cups: move(new THREE.Vector3(0, 0, -11)) }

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
function bar(points: Point[], from: number, to: number, LONG = 28, ROUND = 18) {
  const curve = new THREE.CatmullRomCurve3(points.map(at))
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
function turned(
  rows: [number, number][],
  base: Point,
  tip: Point,
  /** Its depth against its width, for a leaf or a flat ear. */
  flat = 1
) {
  const from = at(base)
  const curve = new THREE.SplineCurve(
    rows.map(([r, h]) => new THREE.Vector2(r, h))
  )
  const points = curve.getPoints(40)
  for (const p of points) p.x = Math.max(0, p.x)
  return new THREE.LatheGeometry(points, 40)
    .scale(1, 1, flat)
    .applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        UP,
        at(tip).sub(from).normalize()
      )
    )
    .translate(from.x, from.y, from.z)
}

type Head = { shape: PixelShape; extras: () => HeadExtra[] }

const RIDE = { hat: "ride" } as const
const HIDE = { hat: "hide", hood: "hide" } as const

/** A pale mark on a round surface, facing out from the middle. */
function spot(turn: number, y: number, out: number, up: number, r: number) {
  const g = new THREE.SphereGeometry(1, 24, 16).scale(r, r, r * 0.42)
  const a = (turn * Math.PI) / 180
  const way = new THREE.Vector3(Math.sin(a), up, Math.cos(a)).normalize()
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), way)
  )
  return g.translate(out * Math.sin(a), -y, out * Math.cos(a))
}

/** A soft feather for a gill: plump lobes in pairs along a middle one. */
function feather(base: Point, tip: Point, k: number) {
  const lobes = [ball([0, -17], [3.8, 18, 3])]
  for (const s of SIDES)
    for (const [up, long] of [
      [8, 7],
      [16.5, 7.6],
      [25, 6],
    ])
      lobes.push(ball([s * 5, -up - 3], [4, long, 3.4], s * 42))
  const from = at(base)
  return mergeGeometries(lobes)
    .scale(k, k, k)
    .applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        UP,
        at(tip).sub(from).normalize()
      )
    )
    .translate(from.x, from.y, from.z)
}

/** Locks of hair laid over the head, all in one shade. */
const locks = (
  list: [Point, [number, number, number], number?][],
  when?: HeadExtra["when"]
) =>
  list.map(
    ([p, r, roll]): HeadExtra => ({
      geo: ball(p, r, roll),
      color: "deep",
      when,
    })
  )

/** Hair all over the top and the back, open over the face. */
const mop = (): HeadExtra => ({
  geo: turned(
    [
      [0, 0],
      [42, 0],
      [45.6, 2.4],
      [46, 8],
      [42.5, 17],
      [34, 25],
      [20, 31],
      [0, 33],
    ],
    [0, 41, -8],
    [0, 12, -20]
  ),
  color: "deep",
  when: { hat: pressed(41, 0.62), hood: "hide" },
})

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
          when: RIDE,
        },
        { geo: ball([s * 30, 3], 5.6), color: "light", when: RIDE },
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
        when: RIDE,
      },
      { geo: ball([0, 5], 5.6), color: "light", when: RIDE },
      // Bolts on both sides, where headphones would go.
      ...SIDES.flatMap((s): HeadExtra[] => [
        {
          geo: turned(
            [
              [0, 0],
              [10, 0],
              [10.6, 1.4],
              [10, 4],
              [0, 4.4],
            ],
            [s * 40, 40, 2],
            [s * 60, 40, 2]
          ),
          color: "deep",
          when: { cups: "hide", hood: "hide" },
        },
        {
          geo: turned(
            [
              [0, 0],
              [6, 0],
              [6.4, 3],
              [5, 5.4],
              [0, 6],
            ],
            [s * 43, 40, 2],
            [s * 60, 40, 2]
          ),
          color: "light",
          when: { cups: "hide", hood: "hide" },
        },
      ]),
    ],
  },
  {
    shape: "bunny",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => {
        const when = { hat: aside(s, [15, 34], [31, 31, -4], 27) }
        return [
          {
            geo: ball([s * 19, 18, -2], [8.6, 20, 6], s * 13),
            color: "skin",
            when,
          },
          {
            geo: ball([s * 19.3, 17, 2.6], [4.4, 13, 2.2], s * 13),
            color: "light",
            line: false,
            when,
          },
        ]
      }),
  },
  {
    shape: "bear",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => {
        const when = { hat: aside(s, [32, 18], [38, 20, -4], 0) }
        return [
          { geo: ball([s * 32, 18, -2], [13, 13, 8]), color: "skin", when },
          {
            geo: ball([s * 32.6, 17.8, 2.8], [7.6, 7.6, 4]),
            color: "light",
            line: false,
            when,
          },
        ]
      }),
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
          when: { hat: aside(s, [23, 27], [35, 27, -3], 24) },
        })
      ),
      // Little fins where ears would be, well below the horns.
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: turned(
            [
              [0, -4],
              [8, 0],
              [6, 7],
              [2.4, 13],
              [0, 14],
            ],
            [s * 39, 43, -5],
            [s * 56, 36, -10],
            0.6
          ),
          color: "deep",
          when: { cups: "hide" },
        })
      ),
      // A crest over the top and down the back.
      ...[
        [24, 9],
        [3, 16],
        [-21, 15],
        [-45, 14],
        [-69, 12],
        [-93, 9],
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
          when: deg > -40 ? HIDE : { hood: "hide" },
        }
      }),
    ],
  },
  {
    shape: "mushroom",
    extras: () => {
      // A hat goes on top of the cap, which gives a little under it.
      const when = { hat: pressed(31, 0.55) }
      return [
        {
          geo: turned(
            [
              [0, 0],
              [34, 0.4],
              [40, 1.6],
              [43, 6],
              [42, 13],
              [36, 22],
              [25, 29.5],
              [12, 33],
              [0, 34],
            ],
            [0, 31],
            [0, 0]
          ),
          color: "deep",
          when,
        },
        ...(
          [
            [4, 15, 37.4, 0.45, 8],
            [-52, 19, 40, 0.3, 5.4],
            [50, 12, 34.6, 0.6, 6.4],
            [180, 14, 36.4, 0.5, 8],
            [-128, 14, 36.4, 0.5, 6.4],
            [128, 17, 38.6, 0.4, 6],
            [-30, 3.4, 21, 1.6, 5.4],
          ] as const
        ).map(
          ([turn, y, out, up, r]): HeadExtra => ({
            geo: spot(turn, y, out, up, r),
            color: "light",
            line: false,
            when,
          })
        ),
      ]
    },
  },
  {
    shape: "sprout",
    extras: () => {
      const leaf = (tip: Point, long: number, wide: number): HeadExtra => ({
        geo: turned(
          [
            [0, 0],
            [wide * 0.6, long * 0.16],
            [wide, long * 0.42],
            [wide * 0.8, long * 0.68],
            [wide * 0.3, long * 0.92],
            [0, long],
          ],
          [0, 11],
          tip,
          0.42
        ),
        color: "light",
        when: RIDE,
      })
      return [
        {
          geo: bar(
            [
              [0, 24],
              [0.8, 17],
              [0, 10],
            ],
            2.8,
            2.4
          ),
          color: "deep",
          when: RIDE,
        },
        // One big leaf and a small one, both reaching up.
        leaf([-18, -4, 2], 27, 7.6),
        leaf([15, 0, 2], 18, 5.8),
      ]
    },
  },
  {
    shape: "axolotl",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] =>
        (
          [
            [26, 25, 34, -4, 0.8],
            [35, 31, 54, 12, 0.98],
            [41, 42, 64, 40, 0.8],
          ] as const
        ).map(
          ([x, y, tx, ty, k]): HeadExtra => ({
            geo: feather([s * x, y, -4], [s * tx, ty, -7], k),
            color: "light",
            when: { hat: aside(s, [30, 28], [35, 30], 6), ...BEHIND_BAND },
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
            [9.4, -3],
            [9.2, 1.5],
            [7.4, 5],
            [7.9, 8],
            [6, 12.5],
            [6.3, 15],
            [4.4, 19.5],
            [4.6, 22],
            [2.6, 27],
            [1.6, 32],
            [0, 33.4],
          ],
          [0, 25, 15],
          [0, -10, 25]
        ),
        color: "light",
        when: RIDE,
      },
      ...SIDES.flatMap((s): HeadExtra[] => {
        const when = { hat: aside(s, [27, 25], [36, 30, -3], 20) }
        return [
          {
            geo: turned(
              [
                [0, -6],
                [8.6, -2],
                [8.6, 4],
                [5.4, 13],
                [2.2, 18],
                [0, 19],
              ],
              [s * 28, 25, -3],
              [s * 35, 4, -3],
              0.66
            ),
            color: "skin",
            when,
          },
          {
            geo: ball([s * 31.2, 15.4, 0.8], [3.9, 7.6, 3.2], s * 18),
            color: "light",
            line: false,
            when,
          },
        ]
      }),
      // A mane that falls to one side of the horn and down the back.
      ...locks(
        [
          [[-12, 21, 21], [10, 6.4, 6], -38],
          [[-6, 14, 4], [10, 8, 9], -20],
          [[4, 13, -9], [11, 8, 10], 14],
          [
            [-5, 21, -24],
            [13, 11, 10],
          ],
        ],
        HIDE
      ),
      ...locks(
        [
          [
            [5, 38, -36],
            [12, 9.6, 9],
          ],
          [
            [-4, 49, -42],
            [12, 12, 8],
          ],
          [
            [4, 63, -41],
            [9, 11, 7],
          ],
        ],
        { hood: "hide" }
      ),
    ],
  },
  {
    shape: "deer",
    extras: () =>
      SIDES.flatMap((s): HeadExtra[] => {
        const when = { hat: aside(s, [14, 28], [35, 28, -5], 22) }
        return [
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
            when,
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
            when,
          },
          {
            geo: ball([s * 37, 28, -3], [12, 6.2, 4.4], s * -14),
            color: "skin",
            when: {
              hat: aside(s, [29, 30], [36, 39, -3], 22),
              ...BEHIND_BAND,
            },
          },
        ]
      }),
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
          // Down the sides and the back.
          [-35, 40, -10, 9.5],
          [35, 40, -10, 9.5],
          [-29, 40, -24, 11],
          [29, 40, -24, 11],
          [-14, 40, -34, 12],
          [14, 40, -34, 12],
        ] as const
      ).map(
        ([x, y, z, r]): HeadExtra => ({
          geo: ball([x, y, z], r),
          color: "light",
          // A hat sits on the wool.
          when: {
            hat: pressed(34, 0.62),
            ...(y > 39 && { hood: "hide" as const }),
          },
        })
      ),
      ...SIDES.map(
        (s): HeadExtra => ({
          geo: ball([s * 47, 39, -3], [11.5, 6, 4.8], s * -20),
          color: "skin",
          when: BEHIND_BAND,
        })
      ),
    ],
  },
  {
    shape: "pineapple",
    extras: () =>
      (
        [
          [0, -4, 36, "deep"],
          [13, -9, 31, "deep"],
          [-13, -9, 31, "deep"],
          [25, 0, 26, "deep"],
          [-25, 0, 26, "deep"],
          [0, -16, 28, "deep"],
          [12, 11, 23, "light"],
          [-12, 11, 23, "light"],
          [0, 15, 17, "light"],
        ] as const
      ).map(
        ([x, z, tall, color]): HeadExtra => ({
          geo: turned(
            [
              [0, -5],
              [5.4, 0],
              [6.4, tall * 0.3],
              [4.4, tall * 0.68],
              [1.5, tall * 0.96],
              [0, tall],
            ],
            [x * 0.42, 27, z * 0.6],
            [x * 1.4, 27 - tall, z * 1.6]
          ),
          color,
          when: RIDE,
        })
      ),
  },
  {
    shape: "fringe",
    extras: () => [
      mop(),
      // Swept across the forehead from one side.
      ...locks(
        [
          [[-27, 27, 27], [13, 7.4, 7], -34],
          [[-12, 23, 35], [14, 7, 6.4], -22],
          [[5, 21, 37], [14, 6.6, 6], -10],
          [[22, 24, 31], [12, 7, 7], 30],
        ],
        { hat: move(at([0, 6, -5])) }
      ),
    ],
  },
  {
    shape: "curls",
    extras: () => {
      const rows: [y: number, out: number, count: number, r: number][] = [
        [3, 0, 1, 14],
        [9, 20, 6, 13],
        [21, 36, 10, 12.5],
        [35, 43, 12, 11],
      ]
      return rows.flatMap(([y, out, count, r], row) =>
        Array.from({ length: count }, (_, i) => {
          const a = ((i + (row % 2) / 2) / count) * 2 * Math.PI
          return { x: out * Math.sin(a), y, z: out * Math.cos(a) - 4, r }
        })
          // Open over the face.
          .filter(({ y, z }) => y < 30 || z < 12)
          .map(
            ({ x, y, z, r }): HeadExtra => ({
              geo: ball([x, y, z], r),
              color: "deep",
              // The ones on the forehead peek out of a hood.
              when: {
                hat: pressed(38, 0.6),
                hood: z > 14 && y > 15 ? move(at([0, 5, 1])) : "hide",
              },
            })
          )
      )
    },
  },
  {
    shape: "mohawk",
    extras: () =>
      [
        [34, 15, 0],
        [20, 22, 4],
        [5, 28, -4],
        [-11, 31, 3],
        [-27, 29, -4],
        [-43, 25, 3],
        [-60, 20, -2],
        [-78, 15, 0],
      ].map(([deg, tall, lean]): HeadExtra => {
        const a = (deg * Math.PI) / 180
        const y = (r: number) => 55 - r * Math.cos(a)
        const z = (r: number) => r * Math.sin(a)
        return {
          geo: turned(
            [
              [0, -5],
              [8.4, 0],
              [9.6, tall * 0.34],
              [7, tall * 0.7],
              [2.4, tall * 0.95],
              [0, tall],
            ],
            [0, y(38), z(38)],
            [lean * 1.7, y(70), z(73)]
          ),
          color: "deep",
          when: deg > -50 ? RIDE : {},
        }
      }),
  },
  {
    shape: "ponytail",
    extras: () => [
      mop(),
      ...locks(
        [
          [[-20, 24, 31], [15, 7, 7], -30],
          [[17, 23, 33], [17, 7, 7], 24],
          [[-3, 20, 36], [13, 6.4, 6], -14],
        ],
        { hat: move(at([0, 6, -5])) }
      ),
      // High on one side, so it shows from the front.
      {
        geo: turned(
          [
            [0, 0],
            [5, 3],
            [11.4, 13],
            [12.4, 25],
            [8, 38],
            [2, 46],
            [0, 47],
          ],
          [27, 10, -10],
          [64, 34, -14]
        ),
        color: "deep",
        when: { hat: move(at([11, 16, 0])), hood: "hide" },
      },
      {
        geo: ball([27, 10, -10], 7.8),
        color: "light",
        when: { hat: move(at([11, 16, 0])), hood: "hide" },
      },
    ],
  },
]

/**
 * What a hat sits on, where that isn't the bare head: how wide it is at the
 * bottom, how high the top is once pressed, and how much higher the hat goes.
 */
export type Padding = { low: number; r: number; top: number; lift: number }
const PADDING: Partial<Record<PixelShape, Padding>> = {
  mushroom: { low: 31, r: 41, top: 13, lift: 6 },
  sheep: { low: 34, r: 37, top: 14, lift: 6 },
  fringe: { low: 38, r: 45, top: 14, lift: 1 },
  curls: { low: 38, r: 46, top: 14, lift: 4 },
  ponytail: { low: 38, r: 45, top: 14, lift: 1 },
}

const byPath = new Map(
  HEADS.map((h) => [COMPANION_HEAD_SHAPES[h.shape].outer, h])
)
export const paddingFor = (path: string) => {
  const head = byPath.get(path)
  return head && PADDING[head.shape]
}
/** One shape for everything of one colour that moves together: fewer to draw. */
function joined(extras: HeadExtra[]): HeadExtra[] {
  const groups = Map.groupBy(extras, ({ color, line, when }) =>
    JSON.stringify([color, line, when])
  )
  return [...groups.values()].map((group) => {
    if (group.length === 1) return group[0]
    for (const { geo } of group) geo.deleteAttribute("uv")
    return { ...group[0], geo: mergeGeometries(group.map((e) => e.geo)) }
  })
}
const built = new Map<string, HeadExtra[]>()
/** Built once and shared by every Pixel with the same head. */
export function extrasFor(path: string): HeadExtra[] {
  let extras = built.get(path)
  if (!extras)
    built.set(path, (extras = joined(byPath.get(path)?.extras() ?? [])))
  return extras
}

/** The same for the plain pointed ears, which are part of the outline. */
export const earAside = (side: -1 | 1) =>
  aside(side, [22, 26], [35, 31, -3], 26)

/** What rides on a hat is a little smaller there, so the hat stays the hat. */
export const RIDER = 0.76
/** How far above the bare head the things that ride on a hat go. */
export const riding = (path: string) => {
  let top = 0
  for (const { geo, when } of extrasFor(path)) {
    if (when?.hat !== "ride") continue
    geo.computeBoundingBox()
    top = Math.max(top, RIDER * (geo.boundingBox!.max.y + 20))
  }
  return top
}
