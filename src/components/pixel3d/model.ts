import * as THREE from "three"
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import type { PixelRenderVals } from "@/components/chat/pixelEngine"
import { inkFor, outline, type Outline, type RigState, tone } from "./rig"

/**
 * Pixel as a real 3D model.
 *
 * - Body: the head outline spun around its vertical axis, so every 2D head
 *   shape has a matching 3D body.
 * - Face: the production face paths, painted on a texture and projected onto
 *   the front of the body. The eyes are exactly the ones Pixel already has.
 * - Limbs: rounded bars that run deep into the body, so joints have no seams.
 * - Look: hard two-tone shading, a lit edge, a dark outline (each part's shell
 *   turned inside out) and real shadows from the arms onto the body.
 *
 * Units match the 2D artwork (the body is about 88 wide). The origin is on
 * the ground between the feet, +y is up and +z faces the camera.
 */

const DEG = Math.PI / 180
const OUTLINE = 1.9
type TubeSpec = {
  radius: number
  /** Roundness of the hand or foot end. */
  corner: number
  /** Extra width where the limb leaves the body, like a soft shoulder. */
  flare: number
  /** Length hidden inside the body. */
  root: number
  /** How far past the body its shading carries on into the limb. */
  blend: number
}
const ARM = { len: 22, radius: 7.4, corner: 5, flare: 3.2, root: 9, blend: 8.5 }
const LEG = { len: 14.4, radius: 8, corner: 5, flare: 1, root: 7, blend: 4.5 }

// ── Geometry ─────────────────────────────────────────────────────────────
/** Points along and around a limb. Small Pixels get by with half as many. */
type Detail = { rows: number; seg: number }
const FINE: Detail = { rows: 34, seg: 28 }
const COARSE: Detail = { rows: 22, seg: 18 }

/** The body as an ellipsoid, close enough to borrow its surface direction. */
type BodyShape = { centre: number; half: number; tall: number }

/** How sharply a limb may turn. At 1 its inner side folds into itself. */
const SHARPEST = 0.72
/** Whether a curve turns too sharply, outside the part hidden in the body. */
function isKinked(
  { v0, v1, v2, v3 }: THREE.CubicBezierCurve3,
  most: number,
  k: number
) {
  // Pulled toward the straight line by `k`.
  bend(BEND_X, v0.x, v1.x, v2.x, v3.x, k)
  bend(BEND_Y, v0.y, v1.y, v2.y, v3.y, k)
  bend(BEND_Z, v0.z, v1.z, v2.z, v3.z, k)
  for (let t = 0.2; t <= 1.001; t += 0.05) {
    const x = speedAt(BEND_X, t)
    const y = speedAt(BEND_Y, t)
    const z = speedAt(BEND_Z, t)
    const u = turnAt(BEND_X, t)
    const v = turnAt(BEND_Y, t)
    const w = turnAt(BEND_Z, t)
    const a = v * z - w * y
    const b = w * x - u * z
    const c = u * y - v * x
    // Squared throughout, which saves working out any roots.
    const speed = Math.max(0.25, x * x + y * y + z * z)
    if (a * a + b * b + c * c > most * most * speed * speed * speed) return true
  }
  return false
}
/** How one coordinate changes along a curve from `a` to `d`. */
type Bend = [number, number, number]
function bend(to: Bend, a: number, b: number, c: number, d: number, k = 0) {
  const e = b + (a + (d - a) / 3 - b) * k
  const f = c + (a + ((d - a) * 2) / 3 - c) * k
  to[0] = 3 * (e - a)
  to[1] = 6 * (f - 2 * e + a)
  to[2] = 3 * (d - 3 * f + 3 * e - a)
}
const speedAt = ([a, b, c]: Bend, t: number) => a + (b + c * t) * t
const turnAt = ([, b, c]: Bend, t: number) => b + 2 * c * t
/** Straightens a limb just enough that it never folds over itself. */
function unkink(curve: THREE.CubicBezierCurve3, radius: number) {
  const most = SHARPEST / radius
  if (!isKinked(curve, most, 0)) return
  let [low, high] = [0, 1]
  for (let i = 0; i < 7; i++) {
    const k = (low + high) / 2
    if (isKinked(curve, most, k)) low = k
    else high = k
  }
  const { v0, v1, v2, v3 } = curve
  v1.lerp(at.copy(v0).lerp(v3, 1 / 3), high)
  v2.lerp(at.copy(v0).lerp(v3, 2 / 3), high)
}

/** Pieces a curve is measured in, to space points evenly along it. */
const PIECES = 40

/**
 * A limb that can bend: a tube whose points are laid along a curve.
 *
 * Every Pixel on screen moves its limbs many times a second, so this works on
 * plain numbers and creates nothing new.
 */
class LimbTube {
  readonly curve = new THREE.CubicBezierCurve3()
  private readonly pos: Float32Array
  /** Which way the surface faces at each point. */
  private readonly real: Float32Array
  /** The same, eased into the body's near the joint. */
  private readonly soft: Float32Array
  readonly index: Uint16Array
  private readonly past: Float32Array
  private readonly lengths = new Float32Array(PIECES + 1)
  /** The directions around a ring. */
  private readonly cos: Float32Array
  private readonly sin: Float32Array

  constructor(
    private readonly spec: TubeSpec,
    private readonly detail: Detail,
    /** The `nth` place in lists that all of Pixel's limbs share. */
    lists: { pos: Float32Array; real: Float32Array; soft: Float32Array },
    nth: number
  ) {
    const { rows, seg } = detail
    this.past = new Float32Array(rows)
    const turn = (_: unknown, j: number) => (j / seg) * 2 * Math.PI
    this.cos = Float32Array.from({ length: seg }, turn).map(Math.cos)
    this.sin = Float32Array.from({ length: seg }, turn).map(Math.sin)
    const size = pointsIn(detail) * 3
    const own = (list: Float32Array) =>
      list.subarray(nth * size, (nth + 1) * size)
    this.pos = own(lists.pos)
    this.real = own(lists.real)
    this.soft = own(lists.soft)
    const idx: number[] = []
    const start = rows * seg
    const last = (rows - 1) * seg
    for (let j = 0; j < seg; j++) {
      const k = (j + 1) % seg
      idx.push(start, k, j, start + 1, last + j, last + k)
      for (let a = 0; a < last; a += seg) {
        const b = a + seg
        idx.push(a + j, a + k, b + j, b + j, a + k, b + k)
      }
    }
    this.index = Uint16Array.from(idx)
  }

  /** Call after moving the curve. */
  update(body: BodyShape) {
    const { curve, past, cos, sin } = this
    const { rows, seg } = this.detail
    const { radius, corner, flare, root } = this.spec
    const pos = this.pos
    unkink(curve, radius)
    const { v0, v1, v2, v3 } = curve
    bend(BEND_X, v0.x, v1.x, v2.x, v3.x)
    bend(BEND_Y, v0.y, v1.y, v2.y, v3.y)
    bend(BEND_Z, v0.z, v1.z, v2.z, v3.z)
    const total = this.measure()
    // Any starting sideways direction works; it is carried along the curve so
    // the tube never twists.
    tangent.set(BEND_X[0], BEND_Y[0], BEND_Z[0]).normalize()
    across.set(0, 0, 1).cross(tangent)
    if (across.lengthSq() < 0.01) across.set(1, 0, 0).cross(tangent)
    let to = 0
    for (let i = 0; i < rows; i++) {
      // Plenty of rows go to the rounded hand end.
      const t = i / (rows - 1)
      const left =
        t < 0.6
          ? total - ((total - corner) * t) / 0.6
          : corner * (1 - Math.sin(((t - 0.6) / 0.4) * (Math.PI / 2)))
      const along = total - left
      const p = this.locate(along)
      pointAt(p, v0)
      tangent
        .set(speedAt(BEND_X, p), speedAt(BEND_Y, p), speedAt(BEND_Z, p))
        .normalize()
      across.addScaledVector(tangent, -across.dot(tangent)).normalize()
      other.crossVectors(tangent, across)
      past[i] = Math.max(0, along - root)
      const joint = 1 - THREE.MathUtils.smoothstep(past[i], 0, 10)
      const inset = Math.max(0, corner - left)
      const r =
        radius -
        corner +
        Math.sqrt(Math.max(0, corner * corner - inset * inset)) +
        flare * joint * joint
      for (let j = 0; j < seg; j++) {
        const c = cos[j] * r
        const d = sin[j] * r
        pos[to++] = at.x + across.x * c + other.x * d
        pos[to++] = at.y + across.y * c + other.y * d
        pos[to++] = at.z + across.z * c + other.z * d
      }
    }
    v0.toArray(pos, to)
    v3.toArray(pos, to + 3)
    this.face()
    this.soften(body)
  }

  /** Measures the curve and returns its length. */
  private measure() {
    const { lengths } = this
    const { v0 } = this.curve
    let total = 0
    let { x, y, z } = v0
    for (let i = 1; i <= PIECES; i++) {
      pointAt(i / PIECES, v0)
      total += Math.hypot(at.x - x, at.y - y, at.z - z)
      lengths[i] = total
      ;({ x, y, z } = at)
    }
    return total
  }

  /** Where on the curve, from 0 to 1, a distance along it falls. */
  private locate(distance: number) {
    const { lengths } = this
    let i = 1
    while (i < PIECES && lengths[i] < distance) i++
    const step = lengths[i] - lengths[i - 1]
    const part = step > 0 ? (distance - lengths[i - 1]) / step : 0
    return (i - 1 + Math.max(0, Math.min(1, part))) / PIECES
  }

  /** Works out which way the surface faces at every point. */
  private face() {
    const { index } = this
    const { rows, seg } = this.detail
    const pos = this.pos
    const real = this.real
    real.fill(0)
    // The two round ends, which close the tube with a fan.
    const wall = (rows - 1) * 6 + 6
    for (let i = 0; i < index.length; i += wall)
      for (let end = i; end < i + 6; end += 3)
        this.fan(index[end] * 3, index[end + 1] * 3, index[end + 2] * 3)
    // The wall between them, as squares of two triangles each. This is the
    // busiest loop of all, so it shares whatever the two have in common.
    const ring = seg * 3
    for (let row = 0; row < rows - 1; row++) {
      const start = row * ring
      for (let j = 0; j < ring; j += 3) {
        const a = start + j
        const c = start + (j + 3 === ring ? 0 : j + 3)
        const b = a + ring
        const d = c + ring
        const cx = pos[c]
        const cy = pos[c + 1]
        const cz = pos[c + 2]
        // From c to b, the side that both triangles have.
        const ux = pos[b] - cx
        const uy = pos[b + 1] - cy
        const uz = pos[b + 2] - cz
        const px = pos[a] - cx
        const py = pos[a + 1] - cy
        const pz = pos[a + 2] - cz
        const qx = pos[d] - cx
        const qy = pos[d + 1] - cy
        const qz = pos[d + 2] - cz
        const x = uy * pz - uz * py
        const y = uz * px - ux * pz
        const z = ux * py - uy * px
        const v = qy * uz - qz * uy
        const w = qz * ux - qx * uz
        const t = qx * uy - qy * ux
        real[a] += x
        real[a + 1] += y
        real[a + 2] += z
        real[d] += v
        real[d + 1] += w
        real[d + 2] += t
        real[b] += x + v
        real[b + 1] += y + w
        real[b + 2] += z + t
        real[c] += x + v
        real[c + 1] += y + w
        real[c + 2] += z + t
      }
    }
    for (let i = 0; i < real.length; i += 3) unit(real, i)
  }

  /** Adds one triangle of a round end to the three points it joins. */
  private fan(a: number, b: number, c: number) {
    const pos = this.pos
    const real = this.real
    const ux = pos[c] - pos[b]
    const uy = pos[c + 1] - pos[b + 1]
    const uz = pos[c + 2] - pos[b + 2]
    const vx = pos[a] - pos[b]
    const vy = pos[a + 1] - pos[b + 1]
    const vz = pos[a + 2] - pos[b + 2]
    const x = uy * vz - uz * vy
    const y = uz * vx - ux * vz
    const z = ux * vy - uy * vx
    for (const i of [a, b, c]) {
      real[i] += x
      real[i + 1] += y
      real[i + 2] += z
    }
  }

  /**
   * Near the joint, faces the light the way the body does. The shading then
   * runs straight from one into the other, with no line between them.
   */
  private soften(body: BodyShape) {
    const { past } = this
    const { rows, seg } = this.detail
    const { blend } = this.spec
    const pos = this.pos
    const soft = this.soft
    soft.set(this.real)
    const flat = (body.half / body.tall) ** 2
    const ease = (i: number, keep: number) => {
      const x = pos[i]
      const y = (pos[i + 1] - body.centre) * flat
      const z = pos[i + 2]
      const k = (1 - keep) / (Math.sqrt(x * x + y * y + z * z) || 1)
      soft[i] = soft[i] * keep + x * k
      soft[i + 1] = soft[i + 1] * keep + y * k
      soft[i + 2] = soft[i + 2] * keep + z * k
      unit(soft, i)
    }
    for (let row = 0; row < rows; row++) {
      const keep = THREE.MathUtils.smoothstep(past[row], blend * 0.2, blend)
      if (keep === 1) break
      for (let j = 0; j < seg; j++) ease((row * seg + j) * 3, keep)
    }
    // The point that closes the end inside the body.
    ease(rows * seg * 3, 0)
  }
}
const pointsIn = ({ rows, seg }: Detail) => rows * seg + 2

/**
 * All of Pixel's limbs as one shape, because drawing four small things takes
 * the graphics card's driver four times as long as drawing one.
 */
class Limbs {
  readonly geometry = new THREE.BufferGeometry()
  /** Same points, but with true surface directions, for the outline. */
  readonly shell = new THREE.BufferGeometry()
  readonly tubes: LimbTube[]
  private readonly lists: THREE.BufferAttribute[]

  constructor(specs: TubeSpec[], detail: Detail) {
    const points = pointsIn(detail)
    const list = () =>
      new THREE.BufferAttribute(
        new Float32Array(specs.length * points * 3),
        3
      ).setUsage(THREE.DynamicDrawUsage)
    const [pos, real, soft] = (this.lists = [list(), list(), list()])
    const arrays = {
      pos: pos.array as Float32Array,
      real: real.array as Float32Array,
      soft: soft.array as Float32Array,
    }
    this.tubes = specs.map((spec, i) => new LimbTube(spec, detail, arrays, i))
    const index = new THREE.BufferAttribute(
      Uint16Array.from(
        this.tubes.flatMap(({ index }, i) =>
          Array.from(index, (point) => point + i * points)
        )
      ),
      1
    )
    for (const g of [this.geometry, this.shell]) {
      g.setAttribute("position", pos)
      g.setIndex(index)
    }
    this.geometry.setAttribute("normal", soft)
    this.shell.setAttribute("normal", real)
  }

  /** Call once every limb has moved. */
  moved() {
    for (const list of this.lists) list.needsUpdate = true
  }

  dispose() {
    this.geometry.dispose()
    this.shell.dispose()
  }
}

/** Puts `at` on the curve measured into `BEND_X` and its neighbours. */
function pointAt(t: number, from: THREE.Vector3) {
  at.set(
    from.x + placeAt(BEND_X, t),
    from.y + placeAt(BEND_Y, t),
    from.z + placeAt(BEND_Z, t)
  )
}
const placeAt = ([a, b, c]: Bend, t: number) =>
  (a + (b / 2 + (c * t) / 3) * t) * t

/** Makes the direction stored at `i` one unit long. */
function unit(list: THREE.TypedArray, i: number) {
  const x = list[i]
  const y = list[i + 1]
  const z = list[i + 2]
  const k = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
  list[i] = x * k
  list[i + 1] = y * k
  list[i + 2] = z * k
}

type Row = { y: number; x: number; r: number }

/** Measures the outline finely enough to give a smooth surface. */
function profile(o: Outline): { rows: Row[]; ear?: [number, number] } {
  const mid = o.x + o.w / 2
  // A dip in the middle of the top edge means the shape has ears.
  let crown = o.y
  while (!o.inside(mid, crown + 0.05) && crown < o.y + o.h) crown += 0.1
  const eared = crown > o.y + 5
  const top = eared ? crown : o.y
  const widest = o.edges(o.y + o.h / 2)
  const edge = (y: number, from: number, to: number) => {
    let a = from
    let b = to
    for (let i = 0; i < 18; i++) {
      const m = (a + b) / 2
      if (o.inside(m, y)) a = m
      else b = m
    }
    return a
  }
  const N = 72
  const h = o.y + o.h - top
  const rows: Row[] = []
  for (let i = 1; i < N; i++) {
    const y = top + (h * (1 - Math.cos((Math.PI * i) / N))) / 2
    // Rounded rows near the top can miss the middle on lopsided shapes.
    let c = (widest[0] + widest[1]) / 2
    if (!o.inside(c, y)) {
      const [l, r] = o.edges(y)
      c = (l + r) / 2
    }
    const l = edge(y, c, o.x - 1)
    const r = edge(y, c, o.x + o.w + 1)
    rows.push({ y, x: (l + r) / 2, r: (r - l) / 2 })
  }
  if (eared) {
    // Round the scalp off underneath the ears.
    const join = crown + 11
    const at = rows.find((row) => row.y >= join)?.r ?? 30
    for (const row of rows) {
      if (row.y >= join) break
      row.x = mid
      row.r = at * Math.sqrt(1 - ((join - row.y) / (join - top)) ** 2)
    }
  }
  // Take out the last of the measuring noise.
  for (let pass = 0; pass < 2; pass++) {
    const r = rows.map((row) => row.r)
    for (let i = 1; i < rows.length - 1; i++)
      rows[i].r = (r[i - 1] + 2 * r[i] + r[i + 1]) / 4
  }
  return { rows, ear: eared ? [o.edges(o.y + 1)[0], o.y] : undefined }
}

function bodyGeometry(rows: Row[], o: Outline, ground: number) {
  const AROUND = 96
  const pos: number[] = []
  const idx: number[] = []
  for (const { y, x, r } of rows) {
    for (let j = 0; j < AROUND; j++) {
      const a = (j / AROUND) * 2 * Math.PI
      pos.push(x - 60 + r * Math.sin(a), ground - y, r * Math.cos(a))
    }
  }
  const last = rows.length - 1
  const topY = rows[0].y - (rows[1].y - rows[0].y) / 3
  pos.push(rows[0].x - 60, ground - topY, 0)
  pos.push(rows[last].x - 60, ground - (o.y + o.h), 0)
  const top = rows.length * AROUND
  for (let j = 0; j < AROUND; j++) {
    const k = (j + 1) % AROUND
    idx.push(top, j, k)
    idx.push(top + 1, last * AROUND + k, last * AROUND + j)
    for (let i = 0; i < last; i++) {
      const a = i * AROUND
      const b = a + AROUND
      idx.push(a + j, b + j, a + k, b + j, b + k, a + k)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

type BodyParts = {
  body: THREE.BufferGeometry
  /** Where the tip of the left ear goes, for shapes that have ears. */
  ear?: [number, number]
}
/**
 * The measured bodies, one for each head shape and kept for good. Measuring one
 * is slow, and every Pixel with the same head shares it.
 */
const bodies = new Map<string, BodyParts>()
function bodyFor(headPath: string, o: Outline, ground: number) {
  let parts = bodies.get(headPath)
  if (!parts) {
    const { rows, ear } = profile(o)
    parts = { body: bodyGeometry(rows, o, ground), ear }
    bodies.set(headPath, parts)
  }
  return parts
}

let earShape: THREE.BufferGeometry | undefined
/** One ear, standing on the ground. Every Pixel with ears shares it. */
function earGeometry() {
  earShape ??= new THREE.LatheGeometry(
    [
      [0, 27],
      [1.2, 26.6],
      [2.4, 25],
      [6, 16],
      [10, 6],
      [11, 0],
      [0, -6],
    ]
      .reverse()
      .map(([x, y]) => new THREE.Vector2(x, y)),
    40
  )
  return earShape
}

/** Colours worked out from the head colour, kept for good. */
const colours = new Map<string, Record<string, THREE.Color>>()
function coloursFor(head: string) {
  let set = colours.get(head)
  if (!set) {
    set = {
      skin: new THREE.Color(head),
      rim: new THREE.Color(tone(head, 0.45)),
      ink: new THREE.Color(inkFor(head)),
      glow: new THREE.Color(tone(head, -0.58)),
    }
    colours.set(head, set)
  }
  return set
}

// ── Materials ────────────────────────────────────────────────────────────
/** Two flat tones with a slightly soft step, so the edge isn't jagged. */
function toonRamp() {
  const n = 256
  const data = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const lambert = (i / (n - 1)) * 2 - 1
    data[i] = 255 * THREE.MathUtils.smoothstep(lambert, 0.2, 0.235)
  }
  const t = new THREE.DataTexture(data, n, 1, THREE.RedFormat)
  t.magFilter = THREE.LinearFilter
  t.minFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** Draws only what lies within `w` of a point. Off when `w` is 0. */
type Keep = { value: THREE.Vector4 }

/**
 * `behind` pushes a shell back in depth only, so it shows around the outside
 * of the whole figure but never where one part crosses another.
 */
function shellMaterial(
  ink: THREE.Color,
  width: number,
  behind = 0,
  keep: Keep = { value: new THREE.Vector4(0, 0, 0, 0) }
) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      ink: { value: ink },
      width: { value: width },
      behind: { value: behind },
      keep,
    },
    vertexShader: `
      varying vec3 vIn;
      uniform float width;
      uniform float behind;
      void main() {
        vIn = position;
        vec4 at = modelViewMatrix
          * vec4(position + normalize(normal) * width, 1.0);
        gl_Position = projectionMatrix * at;
        vec4 back = projectionMatrix * vec4(at.xy, at.z - behind, 1.0);
        gl_Position.z = back.z / back.w * gl_Position.w;
      }`,
    fragmentShader: `
      uniform vec3 ink;
      uniform vec4 keep;
      varying vec3 vIn;
      void main() {
        if (keep.w > 0.0 && distance(vIn, keep.xyz) > keep.w) discard;
        gl_FragColor = vec4(ink, 1.0);
        #include <colorspace_fragment>
      }`,
  })
}

/**
 * Sharp corners split a shape's faces apart; the outline needs them joined, or
 * it breaks open at every edge.
 */
function joinedShell(geo: THREE.BufferGeometry) {
  const shell = geo.clone()
  shell.deleteAttribute("normal")
  shell.deleteAttribute("uv")
  const joined = mergeVertices(shell, 0.01)
  joined.computeVertexNormals()
  return joined
}

// ── Face ─────────────────────────────────────────────────────────────────
const FACE_UNITS = 100
/** Top-left corner of the painted area, in 2D artwork units. */
const FACE_AT = { x: 10, y: 0 }

function pathCentreY(d: string) {
  const o = outline(d)
  return o.y + o.h / 2
}

/** Paints the production face, without its blush. `open` squeezes the eyes shut for a blink. */
function paintFace(
  ctx: CanvasRenderingContext2D,
  vals: PixelRenderVals,
  open: number
) {
  const { f } = vals
  const px = ctx.canvas.width
  const k = px / FACE_UNITS
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, px, px)
  const reset = (dy = 0) =>
    ctx.setTransform(k, 0, 0, k, -FACE_AT.x * k, (dy - FACE_AT.y) * k)
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  reset()
  ctx.fillStyle = "#191827"
  ctx.strokeStyle = "#191827"
  const line = (d: string | undefined, width: number, alpha = 1) => {
    if (!d) return
    ctx.globalAlpha = alpha
    ctx.lineWidth = width
    ctx.stroke(new Path2D(d))
  }
  line(f.brows, Number(vals.browWidth), Number(vals.browOpacity))
  if (f.eyesFill) {
    const p = new Path2D(f.eyesFill)
    if (open < 1) {
      const cy = pathCentreY(f.eyesFill)
      ctx.translate(0, cy)
      ctx.scale(1, open)
      ctx.translate(0, -cy)
    }
    ctx.globalAlpha = 1
    ctx.fill(p)
    ctx.lineWidth = 2.4
    ctx.stroke(p)
    reset()
  }
  line(f.eyesStroke, 2.6)
  line(f.bags, 1.6, 0.5)
  reset(5)
  line(f.mouthStroke, 2.6)
  if (f.mouthFill) {
    ctx.globalAlpha = 1
    ctx.fill(new Path2D(f.mouthFill))
    line(f.mouthFill, 2.4)
  }
}

function faceTexture(px: number) {
  const canvas = document.createElement("canvas")
  canvas.width = px
  canvas.height = px
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  return { ctx: canvas.getContext("2d")!, map }
}

/** Finished open-eyed faces to keep, so a list of Pixels needn't repaint. */
const FACES = 16
const faces = new Map<string, THREE.CanvasTexture>()
const faceIds = new WeakMap<PixelRenderVals, number>()
let faceCount = 0
function openFace(vals: PixelRenderVals, px: number) {
  let id = faceIds.get(vals)
  if (id === undefined) faceIds.set(vals, (id = faceCount++))
  const key = `${id}|${px}`
  let map = faces.get(key)
  if (map) faces.delete(key)
  else {
    const face = faceTexture(px)
    paintFace(face.ctx, vals, 1)
    map = face.map
    map.needsUpdate = true
    const [oldest] = faces.keys()
    if (faces.size >= FACES) {
      faces.get(oldest)!.dispose()
      faces.delete(oldest)
    }
  }
  // The most recently used ones go to the back of the queue.
  faces.set(key, map)
  return map
}

// ── Lighting ─────────────────────────────────────────────────────────────
/** Ambient is the shadow tone; ambient plus sun is the exact body colour. */
export function addLights(scene: THREE.Scene, shadowSize = 2048) {
  const shade = new THREE.Color().setRGB(0.56, 0.6, 0.67)
  scene.add(new THREE.AmbientLight(shade, Math.PI))
  const sun = new THREE.DirectionalLight(
    new THREE.Color().setRGB(1 - shade.r, 1 - shade.g, 1 - shade.b),
    Math.PI
  )
  sun.position.set(-95, 190, 175)
  sun.target.position.set(0, 45, 0)
  sun.castShadow = true
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  sun.shadow.normalBias = 1.2
  sun.shadow.radius = 1.5
  Object.assign(sun.shadow.camera, {
    left: -115,
    right: 115,
    top: 115,
    bottom: -115,
    near: 20,
    far: 560,
  })
  scene.add(sun, sun.target)
  return sun
}

/**
 * A real point for a paw to touch. Both are in the space Pixel stands in, so
 * the paw stays put on a thing even while the body leans or breathes.
 */
export type Touch = {
  /** Where the very tip of the paw goes. */
  at: THREE.Vector3
  /** Which way the forearm points as it gets there. */
  along: THREE.Vector3
  /** 0 = arm at rest, 1 = paw fully there. */
  w?: number
  /** Height the arm grows from, and degrees round from the front. */
  from?: number
  root?: number
}

// ── The model ────────────────────────────────────────────────────────────
/** Somewhere for a hand to go, measured from the body's surface. */
export type Reach = {
  /** 0 = arm at rest, 1 = hand fully there. */
  w: number
  /** Degrees round from the front, toward that hand's own side. */
  phi: number
  /** Height above the ground. */
  y: number
  /** Distance out from the surface to the fingertips. */
  out: number
  /** Which way the forearm points: across the front, up, and away. */
  aim: [across: number, up: number, away: number]
  /** Height the arm grows from. Defaults to a little toward the hand. */
  from?: number
  /** Direction the arm grows from. Defaults to a little outside `phi`. */
  root?: number
  /** Sticks the elbow out this much further. */
  bow?: number
}

type Limb = {
  side: number
  tube: LimbTube
  /** The hand's or foot's own angle, which trails behind the limb. */
  trail: { x: number; v: number; set: boolean }
}

export class PixelModel {
  readonly root = new THREE.Group()
  /** Turns, leans and squashes; the ground shadow stays outside it. */
  private readonly figure = new THREE.Group()
  private readonly bodyParts = new THREE.Group()
  /** Bodies already put together, as one model can play many Pixels in turn. */
  private readonly heads = new Map<string, THREE.Group>()
  private readonly arms: Limb[] = []
  private readonly legs: Limb[] = []
  private readonly limbs: Limbs
  private readonly skin: THREE.MeshToonMaterial
  private readonly bodySkin: THREE.MeshToonMaterial
  private readonly shell: THREE.ShaderMaterial
  /** A lighter line outside the outline, so it still reads on dark. */
  private readonly glow: THREE.ShaderMaterial
  private readonly ink = new THREE.Color()
  private readonly glowInk = new THREE.Color()
  private readonly rim = { value: new THREE.Color() }
  private readonly ramp = toonRamp()
  /** This Pixel's own face, for blinks. Open eyes use a shared one. */
  private readonly face: ReturnType<typeof faceTexture>
  private readonly faceMap: { value: THREE.CanvasTexture }
  /** Where the painted face sits: left, top and size, in figure space. */
  private readonly faceBox = { value: new THREE.Vector4(0, 0, FACE_UNITS, 0) }
  private readonly gaze = new THREE.Vector2()
  private readonly groundShadow: THREE.Mesh<
    THREE.CircleGeometry,
    THREE.MeshBasicMaterial
  >
  private o!: Outline
  private ground = 108
  private headPath = ""
  private headColor = ""
  private painted: { vals?: PixelRenderVals; open: number } = { open: -1 }
  private lastJump = 0
  private readonly propSkins = new Map<string, THREE.MeshToonMaterial>()
  private readonly softSkins = new Map<string, THREE.MeshToonMaterial>()
  /** Height of the middle of the body, for framing. */
  centre = 50

  /** `facePx` is the face texture's size; small Pixels need far less. */
  constructor(facePx = 1024) {
    this.face = faceTexture(facePx)
    this.faceMap = { value: this.face.map }
    this.skin = this.toon(false)
    this.bodySkin = this.toon(true)
    this.shell = shellMaterial(this.ink, OUTLINE)
    this.glow = shellMaterial(this.glowInk, OUTLINE + 0.8, 120)
    this.groundShadow = new THREE.Mesh(
      new THREE.CircleGeometry(1, 64),
      new THREE.MeshBasicMaterial({
        color: "#000",
        depthWrite: false,
        // Blended by hand so it is drawn first, underneath every layer.
        blending: THREE.CustomBlending,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      })
    )
    this.groundShadow.rotation.x = -Math.PI / 2
    this.groundShadow.renderOrder = -1
    this.root.add(this.groundShadow, this.figure)
    this.figure.add(this.bodyParts)
    this.limbs = new Limbs([ARM, LEG, ARM, LEG], facePx > 512 ? FINE : COARSE)
    this.limbs.tubes.forEach((tube, i) => {
      const trail = { x: 0, v: 0, set: false }
      const list = i % 2 ? this.legs : this.arms
      list.push({ side: i < 2 ? -1 : 1, tube, trail })
    })
    const { geometry, shell } = this.limbs
    const group = this.part(geometry, this.skin, shell)
    // The points move every frame, so the stored bounds would be stale.
    for (const mesh of group.children) mesh.frustumCulled = false
    this.figure.add(group)
  }

  /** A surface plus its inside-out shell, which draws the outline. */
  private part(
    geo: THREE.BufferGeometry,
    skin: THREE.Material,
    shell: THREE.BufferGeometry = geo
  ) {
    const g = new THREE.Group()
    const mesh = new THREE.Mesh(geo, skin)
    mesh.castShadow = true
    mesh.receiveShadow = true
    g.add(
      mesh,
      new THREE.Mesh(shell, this.shell),
      new THREE.Mesh(shell, this.glow)
    )
    return g
  }

  /** Thickens the lines, so they hold up when Pixel is drawn very small. */
  setLine(width: number) {
    this.shell.uniforms.width.value = width
    this.glow.uniforms.width.value = width + 0.8
  }

  /** Something for Pixel to hold, in the same drawn style. */
  propPart(geo: THREE.BufferGeometry, color: string, outlined = true) {
    let skin = this.propSkins.get(color)
    if (!skin) {
      skin = new THREE.MeshToonMaterial({ gradientMap: this.ramp, color })
      this.propSkins.set(color, skin)
    }
    if (outlined) return this.part(geo, skin, joinedShell(geo))
    const g = new THREE.Group()
    g.add(new THREE.Mesh(geo, skin))
    return g
  }

  /** A prop shaded, lit and outlined exactly like Pixel's own body. */
  softPart(geo: THREE.BufferGeometry, color: string) {
    let skin = this.softSkins.get(color)
    if (!skin) {
      skin = this.toon(false, { value: new THREE.Color(tone(color, 0.55)) })
      skin.color.set(color)
      this.softSkins.set(color, skin)
    }
    return this.part(geo, skin, joinedShell(geo))
  }

  private toon(withFace: boolean, rim = this.rim) {
    const m = new THREE.MeshToonMaterial({ gradientMap: this.ramp })
    m.onBeforeCompile = (shader) => {
      shader.uniforms.rimColor = rim
      shader.uniforms.faceMap = this.faceMap
      shader.uniforms.faceBox = this.faceBox
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvAt = position;"
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vAt;
          uniform vec3 rimColor;
          uniform sampler2D faceMap;
          uniform vec4 faceBox;
`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          {
            // A gentle roll from light to dark under the flat tones, for volume.
            float turn = dot(normal, vec3(-0.42, 0.72, 0.55));
            diffuseColor.rgb *= 0.86 + 0.17 * smoothstep(-0.5, 0.95, turn);
            // A thin lit edge on the upper left, where the light comes from.
            float side = dot(normalize(normal.xy + 1e-5), normalize(vec2(-0.75, 0.66)));
            float edge = 1.0 - normal.z;
            float w = fwidth(edge) + 0.01;
            float lit = smoothstep(0.62 - w, 0.62 + w, edge * smoothstep(0.25, 1.0, side));
            diffuseColor.rgb = mix(diffuseColor.rgb, rimColor, lit);
          }
          ${
            withFace
              ? `if (vAt.z > 0.0) {
            vec2 uvFace = vec2(vAt.x - faceBox.x, faceBox.z - (faceBox.y - vAt.y)) / faceBox.z;
            vec4 ink = texture2D(faceMap, uvFace);
            diffuseColor.rgb = mix(diffuseColor.rgb, ink.rgb, ink.a);
          }`
              : ""
          }`
        )
    }
    m.customProgramCacheKey = () => (withFace ? "pixel-face" : "pixel-plain")
    return m
  }

  setLook(headPath: string, headColor: string) {
    if (headColor !== this.headColor) {
      this.headColor = headColor
      const { skin, rim, ink, glow } = coloursFor(headColor)
      this.skin.color.copy(skin)
      this.bodySkin.color.copy(skin)
      this.rim.value.copy(rim)
      this.ink.copy(ink)
      this.glowInk.copy(glow)
    }
    if (headPath === this.headPath) return
    this.headPath = headPath
    this.o = outline(headPath)
    // The same gap under the body as the 2D version, filled by the legs.
    this.ground = this.o.y + this.o.h + 6
    this.setGaze(this.gaze.x, this.gaze.y)
    this.centre = this.ground - (this.o.y + this.o.h / 2)
    this.bodyParts.clear()
    let head = this.heads.get(headPath)
    if (!head) this.heads.set(headPath, (head = this.headParts(headPath)))
    this.bodyParts.add(head)
  }

  /** The body for one head shape, with its ears if it has any. */
  private headParts(headPath: string) {
    const parts = new THREE.Group()
    const { body, ear } = bodyFor(headPath, this.o, this.ground)
    parts.add(this.part(body, this.bodySkin))
    if (ear) {
      for (const side of [-1, 1]) {
        const g = this.part(earGeometry(), this.skin)
        const tip = new THREE.Vector3(
          side * (60 - ear[0]),
          this.ground - ear[1],
          0
        )
        const base = new THREE.Vector3(side * 22, tip.y - 21, 0)
        g.position.copy(base)
        g.quaternion.setFromUnitVectors(UP, tip.sub(base).normalize())
        parts.add(g)
      }
    }
    return parts
  }

  /** Shows the extra line that keeps the outline readable on dark. */
  setDark(dark: boolean) {
    this.glow.visible = dark
  }

  /**
   * How far to the side something has to float to stay clear of the head,
   * whatever its shape. `y` is the height of its middle, `w` and `h` are half
   * its size, and `gap` is the space to leave.
   */
  beside(side: -1 | 1, y: number, w: number, h: number, gap: number) {
    const { o, ground } = this
    let far = 0
    for (let dy = -h - gap; dy <= h + gap; dy += 2) {
      const row = ground - (y + dy)
      if (row <= o.y || row >= o.y + o.h) continue
      const [l, r] = o.edges(row)
      const edge = side < 0 ? 60 - l : r - 60
      // Rounded corners let it nestle a little closer.
      const past = Math.max(0, Math.abs(dy) - h) / gap
      far = Math.max(far, edge + w + gap * Math.sqrt(1 - past * past))
    }
    return side * far
  }

  setGaze(x: number, y: number) {
    this.gaze.set(x, y)
    this.faceBox.value.x = FACE_AT.x - 60 + x
    this.faceBox.value.y = this.ground - FACE_AT.y + y
  }

  setFace(vals: PixelRenderVals, open: number) {
    const o = Math.round(open * 6) / 6
    const { ctx, map } = this.face
    if (o === 1) {
      this.faceMap.value = openFace(vals, ctx.canvas.width)
      return
    }
    this.faceMap.value = map
    if (this.painted.vals === vals && this.painted.open === o) return
    this.painted = { vals, open: o }
    paintFace(ctx, vals, Math.max(0.08, o))
    map.needsUpdate = true
  }

  /** Lets a hand or foot lag behind its limb, overshoot a little and settle. */
  private trailing(limb: Limb, goal: number, dt: number) {
    const { trail } = limb
    if (!trail.set) {
      trail.x = goal
      trail.set = true
    }
    // Small steps keep the spring steady when frames are slow.
    for (let left = Math.min(dt, 0.1); left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008)
      trail.v += (210 * (goal - trail.x) - 15 * trail.v) * h
      trail.x += trail.v * h
    }
    return trail.x
  }

  /** Lets go of any leftover swing, so a pose looks the same every time. */
  settle() {
    for (const { trail } of [...this.arms, ...this.legs]) {
      trail.set = false
      trail.v = 0
    }
  }

  pose(
    s: RigState,
    opts: {
      yaw: number
      nod: number
      roll: number
      /** Seconds since the last frame. */
      dt: number
      /** Seconds on the idle clock, or 0 to hold still. */
      time: number
      reach?: { l?: Reach; r?: Reach }
      touch?: { l?: Touch; r?: Touch }
      /** 1 = sitting down with the legs out in front. */
      sit?: number
    }
  ) {
    const sit = opts.sit ?? 0
    const { o, ground } = this
    const { jump, squash, lean, look, shift = 0 } = s.body
    const half = o.w / 2
    const roll = (lean + opts.roll) * DEG
    const tipped = Math.sin(Math.min(Math.PI / 2, Math.abs(roll)))
    // Big rolls lie down on the side instead of sinking through the floor.
    const down = Math.abs(roll) > 0.3 ? tipped : 0
    const body = { centre: this.centre, half, tall: o.h / 2 }
    const rise = opts.dt > 0 ? (jump - this.lastJump) / opts.dt : 0
    this.lastJump = jump
    // Hands get left behind on the way up and float on the way down.
    const drag = Math.max(-28, Math.min(28, -rise * 0.14))
    // Whole body.
    this.figure.position.set(
      shift - Math.sign(roll) * down * this.centre,
      jump + down * (half - 4) - sit * 5,
      0
    )
    this.figure.rotation.set(opts.nod * DEG, (opts.yaw + look) * DEG, 0)
    this.figure.rotation.order = "ZXY"
    this.figure.rotation.z = -roll
    const wide = 1 + squash * 0.9
    this.figure.scale.set(wide, 1 - squash, wide)
    this.figure.updateMatrix()
    inverse.copy(this.figure.matrix).invert()
    // Arms.
    const ys = o.y + o.h * 0.6
    const H = ground - ys
    const [xl, xr] = o.edges(ys)
    for (const limb of this.arms) {
      const { side, tube } = limb
      const arm = side < 0 ? s.l : s.r
      const { v0, v1, v2, v3 } = tube.curve
      const bend = arm.b ?? 0
      // 1 = hand on the chin. An arm with a set elbow only reaches forward.
      const chin = bend ? 0 : THREE.MathUtils.smoothstep(arm.f, 0.4, 0.7)
      const R = Math.abs((side < 0 ? xl : xr) - 60)
      // Reaching forward slides the shoulder a little around the body.
      const reach = Math.max(-40, Math.min(bend ? 30 : 65, arm.f * 80))
      const swing = THREE.MathUtils.lerp(reach, 32, chin) * DEG
      out.set(side * Math.cos(swing), 0, Math.sin(swing))
      shoulder.copy(out).multiplyScalar(R * 0.92)
      shoulder.y = H - 3 * chin

      // Lying down, the arm underneath tucks in against the body.
      const under = Math.sign(roll) === side ? down : 0
      // The two arms are never quite in step.
      const own = side * 2 + 2 * Math.sin(opts.time * 1.3 + side * 0.9)
      const upper = THREE.MathUtils.lerp(arm.a + own, -88, under)
      // The forearm falls a bit further down, or up, than the upper arm.
      const folded = THREE.MathUtils.smoothstep(Math.abs(bend), 15, 80)
      // A forearm held up needs a little more length to show its elbow.
      const up = THREE.MathUtils.smoothstep(upper + bend, 5, 60)
      const long = ARM.len * (1 + 0.6 * folded * up)
      const curl = bend + 16 * Math.sin(upper * DEG) * (1 - folded)
      const lower = this.trailing(limb, upper + curl, opts.dt) + drag
      const a = upper * DEG
      const b = THREE.MathUtils.lerp(lower, -88, under) * DEG
      const f = Math.min(arm.f, bend ? 0.85 : 0.45)
      dir.set(side * Math.cos(a) * (1 - f), Math.sin(a), f).normalize()
      shoulder.y -= 7 * folded
      v0.copy(shoulder).addScaledVector(out, -ARM.root)
      // Leave the body square on, then bend toward the hand. The elbow of a
      // folded arm sticks out further.
      v1.copy(shoulder)
        .addScaledVector(out, 3 + 9 * folded)
        .addScaledVector(dir, 3 + 3 * folded)
      v3.copy(shoulder).addScaledVector(dir, long * 0.42)
      dir.set(side * Math.cos(b) * (1 - f), Math.sin(b), f).normalize()
      v3.addScaledVector(dir, long * 0.58)
      v2.copy(v3).addScaledVector(dir, -10)

      // Reaching: the shoulder slides round to near the hand, so the arm stays
      // short and stands clear of the body instead of wrapping around it.
      const goal = side < 0 ? opts.reach?.l : opts.reach?.r
      for (const to of [
        { ...CHIN, w: chin, y: ground - (o.y + o.h * 0.75) },
        goal,
      ]) {
        if (!to || to.w <= 0) continue
        const [cl, cr] = o.edges(ground - to.y)
        const far = Math.abs((side < 0 ? cl : cr) - 60) + to.out
        const phi = to.phi * DEG
        const [cross, up, away] = to.aim
        hand.set(side * far * Math.sin(phi), to.y, far * Math.cos(phi))
        dir
          .set(
            side * (away * Math.sin(phi) - cross * Math.cos(phi)),
            up,
            away * Math.cos(phi) + cross * Math.sin(phi)
          )
          .normalize()
        const root =
          Math.min(
            96,
            to.root ??
              to.phi + 16 + 16 * THREE.MathUtils.smoothstep(to.phi, 25, 45)
          ) * DEG
        const rootY =
          to.from ?? THREE.MathUtils.clamp(H + (to.y - H) * 0.4, 18, 52)
        const [bl, br] = o.edges(ground - rootY)
        const wide = Math.abs((side < 0 ? bl : br) - 60) * 0.92
        out.set(side * Math.sin(root), 0, Math.cos(root))
        elbow.copy(out).multiplyScalar(wide).setY(rootY)
        v0.lerp(other.copy(elbow).addScaledVector(out, -ARM.root), to.w)
        const bow = to.bow ?? 0
        v1.lerp(other.copy(elbow).addScaledVector(out, 10 + bow), to.w)
        v2.lerp(other.copy(hand).addScaledVector(dir, -11 - bow), to.w)
        v3.lerp(hand, to.w)
      }
      const touch = side < 0 ? opts.touch?.l : opts.touch?.r
      if (touch && (touch.w ?? 1) > 0) {
        const w = touch.w ?? 1
        hand.copy(touch.at).applyMatrix4(inverse)
        dir.copy(touch.along).transformDirection(inverse)
        // The shoulder sits low on the side, so the arm stays off the face.
        const round =
          (touch.root ??
            THREE.MathUtils.clamp(56 + side * hand.x * 0.5, 38, 82)) * DEG
        const y = touch.from ?? THREE.MathUtils.clamp(hand.y - 1, 20, 40)
        const [bl, br] = o.edges(ground - y)
        const wide = Math.abs((side < 0 ? bl : br) - 60) * 0.92
        out.set(side * Math.sin(round), 0, Math.cos(round))
        elbow.copy(out).multiplyScalar(wide).setY(y)
        v0.lerp(other.copy(elbow).addScaledVector(out, -ARM.root), w)
        // A short reach gets a short bend, so the arm doesn't loop.
        const span = elbow.distanceTo(hand)
        other.copy(elbow).addScaledVector(out, Math.min(10, span * 0.36))
        other.y += 3
        v1.lerp(other, w)
        other.copy(hand).addScaledVector(dir, -Math.min(15, span * 0.5))
        v2.lerp(other, w)
        v3.lerp(hand, w)
      }
      tube.update(body)
    }
    // Legs: planted when standing, pushing off into a jump, dangling in the air.
    const yh = o.y + o.h - 9
    const [hl, hr] = o.edges(yh)
    const air = Math.min(1, jump / 8)
    const push = Math.max(0, Math.min(5, rise * 0.05)) * (1 - air * 0.5)
    // The feet keep to the floor while the body tips and squashes above them.
    stance
      .makeRotationY((opts.yaw + look) * DEG)
      .setPosition(other.copy(this.figure.position).setX(other.x - shift))
      .premultiply(inverse)
    for (const limb of this.legs) {
      const { side, tube } = limb
      const lift = side < 0 ? s.fl : s.fr
      const { v0, v1, v2, v3 } = tube.curve
      // In the air the feet swing back on the way up and forward to land.
      const kick = this.trailing(
        limb,
        air * Math.max(-7, Math.min(7, -rise * 0.05)),
        opts.dt
      )
      const x = ((side < 0 ? hl : hr) - 60) * 0.6
      const hip = ground - yh
      v0.set(x, hip, 5.5 + sit * 12)
      v3.set(
        x + side * (5.8 + air),
        hip - LEG.len + lift * 0.75 - push + sit * 13.4,
        5.5 + lift * 0.5 + kick + sit * 30
      )
      // A lifted leg folds at the knee instead of sliding up like a piston.
      v1.set(
        x + side * 2,
        hip - LEG.len * 0.33 * (1 - sit),
        5.5 + lift * 0.6 + sit * 19
      )
      v2.set(
        v3.x - side * 1.4,
        v3.y + LEG.len * 0.33 * (1 - sit),
        5.5 + lift * 0.9 + kick * 0.4 + sit * 22
      )
      if (!down) for (const v of [v2, v3]) v.applyMatrix4(stance)
      tube.update(body)
    }
    this.limbs.moved()
    const away = Math.min(1, jump / 26)
    const r = half * 0.8 * (1 + squash * 0.7) * (1 - away * 0.45)
    this.groundShadow.scale.set(r, r * 0.8, 1)
    this.groundShadow.position.y = 0.1
    this.groundShadow.material.opacity = 0.24 * (1 - away * 0.55)
  }

  dispose() {
    this.limbs.dispose()
    for (const skins of [this.propSkins, this.softSkins])
      for (const skin of skins.values()) skin.dispose()
    this.groundShadow.geometry.dispose()
    this.groundShadow.material.dispose()
    this.skin.dispose()
    this.bodySkin.dispose()
    this.shell.dispose()
    this.glow.dispose()
    this.ramp.dispose()
    this.face.map.dispose()
  }
}

/** Hand resting on the chin, beside the mouth. */
const CHIN: Omit<Reach, "w" | "y"> = {
  phi: 20,
  out: 11,
  aim: [0.45, 1, 0.1],
  from: 17,
  root: 52,
}
const UP = new THREE.Vector3(0, 1, 0)
const dir = new THREE.Vector3()
const out = new THREE.Vector3()
const shoulder = new THREE.Vector3()
const hand = new THREE.Vector3()
const elbow = new THREE.Vector3()
const at = new THREE.Vector3()
const tangent = new THREE.Vector3()
const across = new THREE.Vector3()
const other = new THREE.Vector3()
const inverse = new THREE.Matrix4()
const stance = new THREE.Matrix4()
const BEND_X: Bend = [0, 0, 0]
const BEND_Y: Bend = [0, 0, 0]
const BEND_Z: Bend = [0, 0, 0]
