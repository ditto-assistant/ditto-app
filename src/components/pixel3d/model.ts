import * as THREE from "three"
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import type { PixelRenderVals } from "@/components/chat/pixelEngine"
import {
  earAside,
  extrasFor,
  type HeadExtra,
  paddingFor,
  RIDER,
  riding,
  type Wearing,
} from "./heads"
import { type HeadFit, makeOutfit, type Outfit } from "./outfits"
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
/** The lenses of the sunglasses drawn on a cool face. */
const SHADES = "#0B1026"
/** Heart eyes, which reach higher than any others. */
const HEARTS = "#FF6FAE"
/** Far enough back that the body's outline never crosses the top of a leg. */
const BEHIND_LIMBS = 16
/** Arms are lined around the outside only, with no marks across the body. */
const BEHIND_BODY = 30
/**
 * Clothes are lined around the outside only. Any less, and the line comes and
 * goes where cloth lies close to the body, which leaves ragged marks.
 */
const BEHIND_CLOTHES = 40
/** The highest something can be and still fit in the usual picture. */
const HEADROOM = 113
/** The usual width to stand in, and how far Pixel tips for each unit up. */
const ACROSS = 133
/** The most that a wide head steps back for that. */
const BACK = 23
const TIPS = 0.1
/** Extra room for a hat and what floats beside it. */
const HAT_ROOM = 14
/** How much darker a line is than what it goes round, when it isn't ink. */
const TINTED = -0.42
type Line = {
  material: THREE.ShaderMaterial
  ink: THREE.Color
  /** What it goes round. Pixel's own colour if not given. */
  color?: string
}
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
/** A sleeve over an arm: how thick the cloth is, and how much hand shows. */
const SLEEVE = { cloth: 1.1, hand: 8, cuff: 3.4 }
const LEG = { len: 14.4, radius: 8, corner: 5, flare: 1, root: 7, blend: 4.5 }

// ── Geometry ─────────────────────────────────────────────────────────────
/** Points along and around a limb. Small Pixels get by with half as many. */
type Detail = { rows: number; seg: number }
const FINE: Detail = { rows: 34, seg: 28 }
const COARSE: Detail = { rows: 22, seg: 18 }

/** How far the parts of a head stick out, by head and what it wears. */
const reaches = new Map<string, Map<number, [number, number]>>()

/** Two arms and two legs. */
const LIMBS = 4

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

/** Numbers kept for each row of points: three groups of four. */
const PER_ROW = 12

/**
 * A limb that can bend: a tube whose points are laid along a curve.
 *
 * Every Pixel on screen moves its limbs many times a second, so this only works
 * out where each ring of points goes, and creates nothing new. The graphics
 * card places the points themselves, in `LIMB_SHAPE`.
 */
class LimbTube {
  readonly curve = new THREE.CubicBezierCurve3()
  /** How much of its soft shoulder it shows. A raised arm shows none. */
  soft = 1
  /** Whether it wears a sleeve. */
  sleeve = false
  private readonly lengths = new Float32Array(PIECES + 1)

  constructor(
    private readonly spec: TubeSpec,
    private readonly count: number,
    /** The middle and size of each ring, then its two directions. */
    private readonly rings: Float32Array
  ) {}

  /** Call after moving the curve. */
  update() {
    const { curve, rings, count } = this
    const { radius, corner, flare, root, blend } = this.spec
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
    for (let i = 0; i < count; i++) {
      // Plenty of rows go to the rounded hand end.
      const t = i / (count - 1)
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
      const past = Math.max(0, along - root)
      const joint = 1 - THREE.MathUtils.smoothstep(past, 0, 10)
      const inset = Math.max(0, corner - left)
      const to = i * PER_ROW
      // How far up the sleeve this is, from its end. Below 0 is bare skin.
      const up = this.sleeve ? left - SLEEVE.hand : -99
      const cloth = THREE.MathUtils.smoothstep(up, -0.6, 0.6)
      // The cuff is gathered, and the cloth above it a little fuller.
      const full =
        0.5 * THREE.MathUtils.smoothstep(up, SLEEVE.cuff, SLEEVE.cuff + 2)
      at.toArray(rings, to)
      rings[to + 3] =
        radius -
        corner +
        Math.sqrt(Math.max(0, corner * corner - inset * inset)) +
        flare * this.soft * joint * joint +
        cloth * (SLEEVE.cloth + full)
      across.toArray(rings, to + 4)
      // How much of its own shading it keeps, and not the body's.
      rings[to + 7] = THREE.MathUtils.smoothstep(past, blend * 0.2, blend)
      other.toArray(rings, to + 8)
      rings[to + 11] = up
    }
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
}

/**
 * Places a point of a limb and works out which way the surface faces there,
 * from the triangles around it. Leaves `limbAt`, `limbReal`, and `limbSoft`,
 * which near the joint faces the light the way the body does. The shading then
 * runs straight from one into the other, with no line between them.
 *
 * `position` holds the row and the limb. `turns` holds the way round to the last
 * point and to this one, and `normal` the way to the next, because three.js
 * only shades shapes properly when they have a `normal`.
 */
const LIMB_VARIABLES = `
  attribute vec4 turns;
  uniform highp sampler2D rings;
  uniform vec2 limbBody;
  uniform int firstLimb;
  varying float upSleeve;
  struct Ring { vec4 middle; vec4 across; vec4 other; };
  Ring ringAt(int row, int limb) {
    ivec2 at = ivec2(row * 3, limb);
    return Ring(
      texelFetch(rings, at, 0),
      texelFetch(rings, at + ivec2(1, 0), 0),
      texelFetch(rings, at + ivec2(2, 0), 0)
    );
  }
  vec3 onRing(Ring ring, vec2 turn) {
    vec2 to = turn * ring.middle.w;
    return ring.middle.xyz + ring.across.xyz * to.x + ring.other.xyz * to.y;
  }
  vec3 facing(vec3 a, vec3 b, vec3 c) { return cross(c - b, a - b); }
`
/** Only the place, for the shadow. */
const LIMB_PLACE = `
  int row = int(position.x);
  int limb = firstLimb + int(position.y);
  int rows = textureSize(rings, 0).x / 3;
  Ring ring = ringAt(clamp(row, 0, rows - 1), limb);
  bool closing = row < 0 || row == rows;
  upSleeve = ring.other.w;
  vec3 limbAt = closing ? ring.middle.xyz : onRing(ring, turns.zw);
`
const LIMB_SHAPE = `
  ${LIMB_PLACE}
  vec3 limbReal;
  float keep = row < 0 ? 0.0 : ring.across.w;
  if (closing) {
    // The points that close the two ends.
    limbReal = cross(ring.across.xyz, ring.other.xyz) * (row < 0 ? -1.0 : 1.0);
  } else {
    vec3 last = onRing(ring, turns.xy);
    vec3 next = onRing(ring, normal.xy);
    vec3 end = ring.middle.xyz;
    if (row < rows - 1) {
      Ring down = ringAt(row + 1, limb);
      vec3 below = onRing(down, turns.zw);
      vec3 belowLast = onRing(down, turns.xy);
      limbReal = facing(limbAt, next, below)
        + facing(last, limbAt, belowLast)
        + facing(belowLast, limbAt, below);
    } else {
      limbReal = facing(end, limbAt, next) + facing(end, last, limbAt);
    }
    if (row > 0) {
      Ring up = ringAt(row - 1, limb);
      vec3 above = onRing(up, turns.zw);
      vec3 aboveNext = onRing(up, normal.xy);
      limbReal += facing(above, aboveNext, limbAt)
        + facing(limbAt, aboveNext, next)
        + facing(last, above, limbAt);
    } else {
      limbReal += facing(end, next, limbAt) + facing(end, limbAt, last);
    }
  }
  limbReal = normalize(limbReal);
  vec3 like = vec3(limbAt.x, (limbAt.y - limbBody.x) * limbBody.y, limbAt.z);
  vec3 limbSoft = normalize(mix(normalize(like), limbReal, keep));
`

/** Which row, limb and way round each point is. Every Pixel shares it. */
const nets = new Map<string, THREE.BufferGeometry>()
function limbNet(limbs: number, { rows, seg }: Detail) {
  const key = `${limbs}|${rows}|${seg}`
  let net = nets.get(key)
  if (net) return net
  const place: number[] = []
  const turns: number[] = []
  const nextTurn: number[] = []
  const index: number[] = []
  const turn = (j: number) => {
    const a = (((j + seg) % seg) / seg) * 2 * Math.PI
    return [Math.cos(a), Math.sin(a)]
  }
  for (let limb = 0; limb < limbs; limb++) {
    const first = place.length / 3
    const add = (row: number, j: number) => {
      place.push(row, limb, 0)
      turns.push(...turn(j - 1), ...turn(j))
      nextTurn.push(...turn(j + 1), 0)
    }
    for (let row = 0; row < rows; row++)
      for (let j = 0; j < seg; j++) add(row, j)
    add(-1, 0)
    add(rows, 0)
    const start = first + rows * seg
    const last = start - seg
    for (let j = 0; j < seg; j++) {
      const k = (j + 1) % seg
      index.push(start, first + k, first + j, start + 1, last + j, last + k)
      for (let a = first; a < last; a += seg) {
        const b = a + seg
        index.push(a + j, a + k, b + j, b + j, a + k, b + k)
      }
    }
  }
  net = new THREE.BufferGeometry()
  net.setAttribute("position", new THREE.Float32BufferAttribute(place, 3))
  net.setAttribute("turns", new THREE.Float32BufferAttribute(turns, 4))
  net.setAttribute("normal", new THREE.Float32BufferAttribute(nextTurn, 3))
  net.setIndex(index)
  // Only the graphics card knows where the points are, so allow for any pose.
  net.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 50, 0), 200)
  nets.set(key, net)
  return net
}

/** What the graphics card needs to know to shape the limbs. */
type LimbUniforms = {
  rings: { value: THREE.DataTexture }
  /** Middle of the body, and how round it is, to borrow its shading. */
  limbBody: { value: THREE.Vector2 }
  /** Where this Pixel's limbs start in the list. */
  firstLimb: { value: number }
  /** The colour of the sleeves, and of the line where they end. */
  sleeveColor: { value: THREE.Color }
  sleeveInk: { value: THREE.Color }
}

/** A list of rings, one line for each limb. */
function ringList(numbers: Float32Array<ArrayBuffer>, limbs: number) {
  return new THREE.DataTexture(
    numbers,
    numbers.length / 4 / limbs,
    limbs,
    THREE.RGBAFormat,
    THREE.FloatType
  )
}

/** The limbs of several Pixels in one list, which reaches the card in one go. */
export class SharedRings {
  private readonly numbers: Float32Array<ArrayBuffer>
  private readonly list: THREE.DataTexture

  constructor(pixels: number) {
    this.numbers = new Float32Array(pixels * LIMBS * COARSE.rows * PER_ROW)
    this.list = ringList(this.numbers, pixels * LIMBS)
  }

  /** Adds the `nth` Pixel as it stands now. */
  add(limbs: Limbs, nth: number) {
    this.numbers.set(limbs.numbers, nth * limbs.numbers.length)
    limbs.uniforms.rings.value = this.list
    limbs.uniforms.firstLimb.value = nth * LIMBS
    this.list.needsUpdate = true
  }
}

/** Makes one of three.js's own materials draw limbs. */
function shapeLimbs(
  shader: THREE.WebGLProgramParametersWithUniforms,
  limbs: LimbUniforms
) {
  Object.assign(shader.uniforms, limbs)
  const lit = shader.vertexShader.includes("#include <defaultnormal_vertex>")
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${LIMB_VARIABLES}`)
    .replace(
      lit ? "#include <beginnormal_vertex>" : "#include <begin_vertex>",
      lit
        ? `${LIMB_SHAPE}\nvec3 objectNormal = limbSoft;`
        : `${LIMB_PLACE}\n#include <begin_vertex>`
    )
    .replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\ntransformed = limbAt;"
    )
}

/** Gives the limbs their real shape in the shadows as well. */
function limbShadow(limbs: LimbUniforms) {
  const m = new THREE.MeshDepthMaterial()
  m.onBeforeCompile = (shader) => shapeLimbs(shader, limbs)
  m.customProgramCacheKey = () => "pixel-limb-shadow"
  return m
}

/**
 * All of Pixel's limbs as one shape, because drawing four small things takes
 * the graphics card's driver four times as long as drawing one.
 */
class Limbs {
  readonly geometry: THREE.BufferGeometry
  readonly tubes: LimbTube[]
  readonly uniforms: LimbUniforms
  readonly numbers: Float32Array<ArrayBuffer>
  private readonly own: THREE.DataTexture

  constructor(specs: TubeSpec[], detail: Detail) {
    const { rows } = detail
    const size = rows * PER_ROW
    const numbers = (this.numbers = new Float32Array(specs.length * size))
    this.geometry = limbNet(specs.length, detail)
    this.tubes = specs.map(
      (spec, i) =>
        new LimbTube(spec, rows, numbers.subarray(i * size, (i + 1) * size))
    )
    this.own = ringList(numbers, specs.length)
    this.uniforms = {
      rings: { value: this.own },
      limbBody: { value: new THREE.Vector2() },
      firstLimb: { value: 0 },
      sleeveColor: { value: new THREE.Color() },
      sleeveInk: { value: new THREE.Color() },
    }
  }

  /** Call once every limb has moved. */
  moved(body: BodyShape) {
    const { rings, limbBody, firstLimb } = this.uniforms
    limbBody.value.set(body.centre, (body.half / body.tall) ** 2)
    rings.value = this.own
    firstLimb.value = 0
    this.own.needsUpdate = true
  }

  dispose() {
    this.own.dispose()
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
  fit: HeadFit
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
    parts = {
      body: bodyGeometry(rows, o, ground),
      fit: fitFor(rows, ground),
      ear,
    }
    bodies.set(headPath, parts)
  }
  return parts
}

/** The measured body as clothes see it, from the ground up. */
function fitFor(rows: Row[], ground: number): HeadFit {
  const last = rows.length - 1
  return {
    ground,
    crown: ground - rows[0].y,
    at(height) {
      const y = ground - height
      let i = 1
      while (i < last && rows[i].y < y) i++
      const a = rows[i - 1]
      const b = rows[i]
      const k = THREE.MathUtils.clamp((y - a.y) / (b.y - a.y), 0, 1)
      return { x: a.x + (b.x - a.x) * k - 60, r: a.r + (b.r - a.r) * k }
    },
  }
}

type Clothes = Outfit & {
  /** The same pieces with their corners joined, for the outline. */
  shells: THREE.BufferGeometry[]
  /** How far a hat sticks out to the left and right at a height. */
  reach: (height: number) => [number, number]
}
function hatReach({ hat, sleeves, garments }: Outfit) {
  const rows = new Map<number, [number, number]>()
  if (hat && !sleeves)
    for (const { geometry } of garments) {
      const at = geometry.getAttribute("position")
      for (let i = 0; i < at.count; i++) {
        const key = Math.round(at.getY(i) / 4)
        const far = rows.get(key) ?? [0, 0]
        far[0] = Math.max(far[0], -at.getX(i))
        far[1] = Math.max(far[1], at.getX(i))
        rows.set(key, far)
      }
    }
  return (height: number) => rows.get(Math.round(height / 4)) ?? [0, 0]
}
/** Clothes made to measure, kept for good. Every Pixel dressed alike shares them. */
const wardrobe = new Map<string, Clothes | undefined>()
function clothesFor(outfit: string, headPath: string, fit: HeadFit) {
  const key = `${outfit}|${headPath}`
  if (!wardrobe.has(key)) {
    const made = makeOutfit(outfit, fit, paddedFit(headPath, fit))
    wardrobe.set(
      key,
      made && {
        ...made,
        reach: hatReach(made),
        shells: made.garments.map(({ geometry, outlined }) =>
          outlined ? joinedShell(geometry) : geometry
        ),
      }
    )
  }
  return wardrobe.get(key)
}

/** What is on the head, as far as its ears and hair are concerned. */
const wearingOf = (made?: Outfit): Wearing | undefined =>
  made?.sleeves ? "hood" : made?.hat ? "hat" : made?.cups ? "cups" : undefined

/** The head as a hat finds it, with wool, hair or a cap under the hat. */
function paddedFit(headPath: string, fit: HeadFit): HeadFit {
  const pad = paddingFor(headPath)
  if (!pad) return fit
  const low = fit.ground - pad.low
  const crown = fit.ground - pad.top
  return {
    ground: fit.ground,
    crown,
    lift: pad.lift,
    at(height) {
      const bare = fit.at(height)
      if (height < low) return bare
      const up = Math.min(1, (height - low) / (crown - low))
      return { x: 0, r: Math.max(0.5, pad.r * Math.sqrt(1 - up * up)) }
    },
  }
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

/** Gold glasses would vanish on a gold head, so there they are paler. */
function clothColor(color: string | undefined, head: string) {
  if (!color) return tone(head, -0.45)
  const a = new THREE.Color(color)
  const b = new THREE.Color(head)
  const apart = Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)
  return apart < 0.3 ? tone(color, 0.62) : color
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
  keep: Keep = { value: new THREE.Vector4(0, 0, 0, 0) },
  limbs?: LimbUniforms
) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      ink: { value: ink },
      width: { value: width },
      behind: { value: behind },
      keep,
      ...limbs,
    },
    vertexShader: `
      ${limbs ? LIMB_VARIABLES : ""}
      varying vec3 vIn;
      uniform float width;
      uniform float behind;
      void main() {
        ${limbs ? LIMB_SHAPE : "vec3 limbAt = position, limbReal = normalize(normal);"}
        vIn = limbAt;
        vec4 at = modelViewMatrix * vec4(limbAt + limbReal * width, 1.0);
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

/** What a face has to make room for. */
type Room = { glasses?: boolean; band?: boolean; collar?: boolean }
const roomKey = ({ glasses, band, collar }: Room) =>
  `${glasses ? 1 : 0}${band ? 1 : 0}${collar ? 1 : 0}`
/** The tallest eyes that glasses go round, and the middle of each one. */
const LENS = 16.6
const EYE_X = [46, 74]
/** How high hearts sit in the lenses. */
const HEART_Y = 53.5
/** The highest brows under a hat, and the lowest mouth over a collar. */
const BROWS = 34.5
const CHIN_AT = 77

/** Something on the face, over the mouth and the brows but not the eyes. */
export type FaceOver = (ctx: CanvasRenderingContext2D) => void

/** Paints the production face, without its blush. `open` squeezes the eyes shut for a blink. */
function paintFace(
  ctx: CanvasRenderingContext2D,
  vals: PixelRenderVals,
  open: number,
  room: Room,
  over?: FaceOver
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
  /** Draws a pair of eyes, each one small enough for its lens. */
  const eachEye = (d: string, draw: () => void, level?: number) => {
    const { y, h } = outline(d)
    const fits = Math.min(1, LENS / h)
    if (!room.glasses || (fits === 1 && level === undefined)) return draw()
    for (const x of EYE_X) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(x < 60 ? 0 : 60, 0, 60, 120)
      ctx.clip()
      ctx.translate(x, level ?? y + h / 2)
      ctx.scale(fits, fits)
      ctx.translate(-x, -(y + h / 2))
      draw()
      ctx.restore()
    }
  }
  if (room.band && f.brows) reset(Math.max(0, BROWS - outline(f.brows).y))
  line(f.brows, Number(vals.browWidth), Number(vals.browOpacity))
  reset(5)
  line(f.mouthStroke, 2.6)
  if (f.mouthFill) {
    const { y, h } = outline(f.mouthFill)
    if (room.collar) reset(5 - Math.max(0, y + h - CHIN_AT))
    ctx.globalAlpha = 1
    ctx.fill(new Path2D(f.mouthFill))
    line(f.mouthFill, 2.4)
  }
  if (over) {
    reset()
    ctx.save()
    over(ctx)
    ctx.restore()
  }
  reset()
  if (f.eyesFill) {
    const p = new Path2D(f.eyesFill)
    if (open < 1) {
      const cy = pathCentreY(f.eyesFill)
      ctx.translate(0, cy)
      ctx.scale(1, open)
      ctx.translate(0, -cy)
    }
    ctx.globalAlpha = 1
    ctx.lineWidth = 2.4
    eachEye(f.eyesFill, () => {
      ctx.fill(p)
      ctx.stroke(p)
    })
    reset()
  }
  line(f.eyesStroke, 2.6)
  line(f.bags, 1.6, 0.5)
  // Sunglasses, heart eyes and tears. Some faces have no other eyes.
  reset()
  ctx.globalAlpha = 1
  for (const { d, fill, edge, sw } of vals.fxFace) {
    const shape = new Path2D(d)
    if (fill !== "none") {
      ctx.fillStyle = fill
      if (fill === HEARTS) eachEye(d, () => ctx.fill(shape), HEART_Y)
      else ctx.fill(shape)
    }
    if (edge === "none" || !Number(sw)) continue
    ctx.strokeStyle = edge
    ctx.lineWidth = Number(sw)
    ctx.stroke(shape)
  }
}

/**
 * Enough for a picture of Pixel up to this wide, as the face only covers part
 * of it. A 512px face holds 1 MB here and as much again on the graphics card,
 * for every Pixel that has blinked or changed its expression.
 */
const SMALL_FACE = 256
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
function openFace(vals: PixelRenderVals, px: number, room: Room) {
  let id = faceIds.get(vals)
  if (id === undefined) faceIds.set(vals, (id = faceCount++))
  const key = `${id}|${px}|${roomKey(room)}`
  let map = faces.get(key)
  if (map) faces.delete(key)
  else {
    const face = faceTexture(px)
    paintFace(face.ctx, vals, 1, room)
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
const SHADE = new THREE.Color().setRGB(0.56, 0.6, 0.67)
/** Ambient is the shadow tone; ambient plus sun is the exact body colour. */
export function addLights(scene: THREE.Scene, shadowSize = 2048) {
  scene.add(new THREE.AmbientLight(SHADE, Math.PI))
  return addSun(scene, shadowSize)
}
/** `reach` is how far from the middle shadows are drawn, in model units. */
export function addSun(scene: THREE.Scene, shadowSize: number, reach = 115) {
  const sun = new THREE.DirectionalLight(
    new THREE.Color().setRGB(1 - SHADE.r, 1 - SHADE.g, 1 - SHADE.b),
    Math.PI
  )
  sun.position.set(-95, 190, 175)
  sun.target.position.set(0, 45, 0)
  sun.castShadow = true
  sun.shadow.mapSize.set(shadowSize, shadowSize)
  sun.shadow.normalBias = 1.2
  sun.shadow.radius = 1.5
  Object.assign(sun.shadow.camera, {
    left: -reach,
    right: reach,
    top: reach,
    bottom: -reach,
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
  private readonly clothes = new Map<string, THREE.Group>()
  private made?: Clothes
  private worn?: THREE.Group
  private readonly arms: Limb[] = []
  private readonly legs: Limb[] = []
  readonly limbs: Limbs
  private readonly limbSkins: THREE.Material[]
  private readonly skin: THREE.MeshToonMaterial
  private readonly bodySkin: THREE.MeshToonMaterial
  /** Lighter and darker takes on Pixel's colour, for ears, horns and caps. */
  private readonly light: THREE.MeshToonMaterial
  private readonly deep: THREE.MeshToonMaterial
  private readonly shell: THREE.ShaderMaterial
  /** Outlines by how far back they sit and the colour of what they go round. */
  private readonly lines = new Map<string, Line>()
  private readonly lineOf = new Map<THREE.Material, Line>()
  /** Each line is a darker take on what it goes round, instead of ink. */
  private tinted = false
  /** The body's own outline, which stays behind the arms and legs. */
  private readonly bodyShell: THREE.ShaderMaterial
  private readonly ink = new THREE.Color()
  private readonly rim = { value: new THREE.Color() }
  private readonly ramp = toonRamp()
  /** This Pixel's own face, for blinks. Open eyes use a shared one. */
  private face?: ReturnType<typeof faceTexture>
  private readonly faceMap: { value: THREE.CanvasTexture | null } = {
    value: null,
  }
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
  private outfit = ""
  /** How much taller the picture has to be for what Pixel has on its head. */
  hat = 0
  /** The same with something floating beside a hat, which needs more. */
  room = 0
  /** What is on the head besides its own hair and ears. */
  private wearing?: Wearing
  /** Ears, horns and hair: where they belong, and what they do under a hat. */
  private extras = new Map<
    THREE.Object3D,
    { own: THREE.Matrix4; when: NonNullable<HeadExtra["when"]> }
  >()
  /** Whether it has headphones on, which the arms have to stay clear of. */
  private eyes = ""
  private cups = false
  private painted: { vals?: PixelRenderVals; open: number; key?: string } = {
    open: -1,
  }
  private lastJump = 0
  private readonly propSkins = new Map<string, THREE.MeshToonMaterial>()
  private readonly softSkins = new Map<string, THREE.MeshToonMaterial>()
  /** Height of the middle of the body, for framing. */
  centre = 50

  /** `facePx` is the face texture's size; small Pixels need far less. */
  constructor(private readonly facePx = 1024) {
    this.skin = this.toon(false)
    this.bodySkin = this.toon(true)
    this.light = this.toon(false)
    this.deep = this.toon(false)
    this.shell = shellMaterial(this.ink, OUTLINE)
    this.lineOf.set(this.shell, { material: this.shell, ink: this.ink })
    this.bodyShell = shellMaterial(this.ink, OUTLINE, BEHIND_LIMBS)
    this.bodyShell.uniforms.width = this.shell.uniforms.width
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
    const { geometry, uniforms } = this.limbs
    const skin = this.toon(false, this.rim, uniforms)
    // The same colours and line as the rest of Pixel, now and later.
    skin.color = this.skin.color
    const shell = shellMaterial(
      this.ink,
      OUTLINE,
      BEHIND_BODY,
      undefined,
      uniforms
    )
    shell.uniforms.width = this.shell.uniforms.width
    const mesh = new THREE.Mesh(geometry, skin)
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.customDepthMaterial = limbShadow(uniforms)
    this.figure.add(mesh, new THREE.Mesh(geometry, shell))
    this.limbSkins = [skin, shell, mesh.customDepthMaterial]
  }

  /** A surface plus its inside-out shell, which draws the outline. */
  private part(
    geo: THREE.BufferGeometry,
    skin: THREE.Material,
    shell: THREE.BufferGeometry = geo,
    line = this.shell
  ) {
    const g = new THREE.Group()
    const mesh = new THREE.Mesh(geo, skin)
    mesh.castShadow = true
    mesh.receiveShadow = true
    g.add(mesh, new THREE.Mesh(shell, line))
    return g
  }

  /** Thickens the lines, so they hold up when Pixel is drawn very small. */
  setLine(width: number) {
    this.shell.uniforms.width.value = width
  }

  /**
   * Lines in the colour of what they go round, for Pixels among other things
   * on a page. Ink is close to black, and would look like a gap on dark.
   */
  setTinted(tinted: boolean) {
    if (tinted === this.tinted) return
    this.tinted = tinted
    this.colourLines()
  }

  private colourLines() {
    const { tinted, headColor, ink } = this
    if (!headColor) return
    if (tinted) ink.set(tone(headColor, TINTED))
    else ink.copy(coloursFor(headColor).ink)
    for (const line of this.lines.values())
      if (line.color)
        if (tinted) line.ink.set(tone(line.color, TINTED))
        else line.ink.copy(ink)
    const { sleeveColor, sleeveInk } = this.limbs.uniforms
    sleeveInk.value.copy(sleeveColor.value).lerp(ink, 0.6)
  }

  /** The line round something of a colour, or of Pixel's own. */
  private lineFor(behind: number, color?: string) {
    const key = `${behind}|${color ?? ""}`
    let line = this.lines.get(key)
    if (!line) {
      const ink = color ? new THREE.Color() : this.ink
      if (color && this.tinted) ink.set(tone(color, TINTED))
      else ink.copy(this.ink)
      const material = shellMaterial(ink, OUTLINE, behind)
      material.uniforms.width = this.shell.uniforms.width
      line = { material, ink, color }
      this.lines.set(key, line)
      this.lineOf.set(material, line)
    }
    return line.material
  }

  /** Something for Pixel to hold, in the same drawn style. */
  propPart(geo: THREE.BufferGeometry, color: string, outlined = true) {
    let skin = this.propSkins.get(color)
    if (!skin) {
      skin = new THREE.MeshToonMaterial({ gradientMap: this.ramp, color })
      this.propSkins.set(color, skin)
    }
    if (outlined)
      return this.part(geo, skin, joinedShell(geo), this.lineFor(0, color))
    const g = new THREE.Group()
    g.add(new THREE.Mesh(geo, skin))
    return g
  }

  /** A prop shaded, lit and outlined exactly like Pixel's own body. */
  softPart(geo: THREE.BufferGeometry, color: string) {
    const line = this.lineFor(0, color)
    return this.part(geo, this.softSkin(color), joinedShell(geo), line)
  }

  /** `lit` is off for a fold in cloth, which would catch light on the inside. */
  private softSkin(color: string, lit = true) {
    const key = `${color}|${lit}`
    let skin = this.softSkins.get(key)
    if (!skin) {
      // Black only catches a little light, or its edges look grey.
      const black = new THREE.Color(color).getHSL({ h: 0, s: 0, l: 0 }).l < 0.05
      const rim = new THREE.Color(
        tone(color, lit ? (black ? 0.12 : 0.55) : 0.06)
      )
      skin = this.toon(false, { value: rim })
      skin.color.set(color)
      this.softSkins.set(key, skin)
    }
    return skin
  }

  /**
   * Draws one line around all of `o`, and none where its own parts meet.
   * `behind` is about how thick it is. Any more, and what is close behind it
   * covers its outline.
   */
  joinParts<T extends THREE.Object3D>(o: T, behind: number) {
    o.traverse((part) => {
      if (!(part instanceof THREE.Mesh)) return
      const line = this.lineOf.get(part.material)
      if (line) part.material = this.lineFor(behind, line.color)
    })
    return o
  }

  private toon(withFace: boolean, rim = this.rim, limbs?: LimbUniforms) {
    const m = new THREE.MeshToonMaterial({ gradientMap: this.ramp })
    m.onBeforeCompile = (shader) => {
      shader.uniforms.rimColor = rim
      shader.uniforms.faceMap = this.faceMap
      shader.uniforms.faceBox = this.faceBox
      if (limbs) shapeLimbs(shader, limbs)
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vAt;")
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvAt = transformed;"
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vAt;
          uniform vec3 rimColor;
          uniform sampler2D faceMap;
          uniform vec4 faceBox;
          ${
            limbs
              ? `varying float upSleeve;
          uniform vec3 sleeveColor;
          uniform vec3 sleeveInk;`
              : ""
          }
`
        )
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          vec3 lined = rimColor;
          ${
            limbs
              ? `if (upSleeve > 0.0) {
            // Lighter toward the hand, so the arm stands out from the body.
            float low = 1.0 - smoothstep(3.0, 13.0, upSleeve);
            diffuseColor.rgb = mix(sleeveColor, diffuseColor.rgb, 0.3 * low);
            lined = mix(diffuseColor.rgb, vec3(1.0), 0.3);
          }`
              : ""
          }
          {
            // A gentle roll from light to dark under the flat tones, for volume.
            float turn = dot(normal, vec3(-0.42, 0.72, 0.55));
            diffuseColor.rgb *= 0.86 + 0.17 * smoothstep(-0.5, 0.95, turn);
            // A thin lit edge on the upper left, where the light comes from.
            float side = dot(normalize(normal.xy + 1e-5), normalize(vec2(-0.75, 0.66)));
            float edge = 1.0 - normal.z;
            float w = fwidth(edge) + 0.01;
            float lit = smoothstep(0.62 - w, 0.62 + w, edge * smoothstep(0.25, 1.0, side));
            diffuseColor.rgb = mix(diffuseColor.rgb, lined, lit);
          }
          ${
            limbs
              ? `// The end of the sleeve, a step darker than its cloth.
          float end = abs(upSleeve - 0.2);
          float soft = fwidth(upSleeve);
          diffuseColor.rgb = mix(diffuseColor.rgb, sleeveInk, 1.0 - smoothstep(0.45, 0.45 + soft, end));`
              : ""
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
    m.customProgramCacheKey = () =>
      withFace ? "pixel-face" : limbs ? "pixel-limbs" : "pixel-plain"
    return m
  }

  setLook(headPath: string, headColor: string, outfit = "none") {
    const dressed = outfit === this.outfit
    if (dressed && headPath === this.headPath && headColor === this.headColor)
      return
    this.setHead(headPath, headColor)
    this.outfit = outfit
    this.dress(headPath, headColor, outfit)
    this.hat = Math.max(this.hat, Math.min(BACK, this.swing() - ACROSS))
  }

  private dress(headPath: string, headColor: string, outfit: string) {
    if (this.worn) this.figure.remove(this.worn)
    this.worn = undefined
    this.hat = 0
    this.room = 0
    this.cups = false
    for (const { tube } of this.arms) tube.sleeve = false
    const { fit } = bodyFor(headPath, this.o, this.ground)
    const made = clothesFor(outfit, headPath, fit)
    this.made = made
    const wearing = (this.wearing = wearingOf(made))
    for (const part of this.heads.get(headPath)?.children ?? []) {
      const extra = this.extras.get(part)
      if (!extra) continue
      const shift = wearing && extra.when[wearing]
      part.visible = shift !== "hide"
      const to = extra.own.clone()
      if (shift === "ride" && made?.peak) {
        const { x, y, z } = made.peak
        // Made smaller around the top of the head, then moved up.
        to.premultiply(new THREE.Matrix4().makeTranslation(0, -fit.crown, 0))
          .premultiply(new THREE.Matrix4().makeScale(RIDER, RIDER, RIDER))
          .premultiply(new THREE.Matrix4().makeTranslation(x, y, z))
      } else if (shift instanceof THREE.Matrix4) {
        // Measured from the top of the design box.
        const up = new THREE.Matrix4().makeTranslation(0, this.ground, 0)
        to.premultiply(up.clone().multiply(shift).multiply(up.invert()))
      }
      to.decompose(part.position, part.quaternion, part.scale)
    }
    if (!made) return
    const key = `${outfit}|${headPath}|${headColor}`
    let group = this.clothes.get(key)
    if (!group) {
      group = new THREE.Group()
      for (const [
        i,
        { geometry, color, outlined, eyewear },
      ] of made.garments.entries()) {
        const cloth = clothColor(color, headColor)
        const skin = this.softSkin(cloth, outlined || !!color)
        const piece = outlined
          ? this.part(geometry, skin, made.shells[i], this.lineFor(0, cloth))
          : new THREE.Mesh(geometry, skin)
        if (eyewear) piece.name = "eyewear"
        group.add(piece)
      }
      this.joinParts(group, BEHIND_CLOTHES)
      this.clothes.set(key, group)
    }
    const above = Math.max(0, made.top - HEADROOM)
    this.room = wearing === "hat" ? Math.max(HAT_ROOM, above) : 0
    this.hat =
      made.peak && riding(headPath)
        ? Math.max(above, made.peak.y + riding(headPath) - HEADROOM)
        : above
    this.cups = !!made.cups
    for (const { tube } of this.arms) tube.sleeve = !!made.sleeves
    const { sleeveColor, sleeveInk } = this.limbs.uniforms
    sleeveColor.value.set(clothColor(undefined, headColor))
    sleeveInk.value.copy(sleeveColor.value).lerp(this.ink, 0.6)
    this.worn = group
    this.fitEyewear()
    this.figure.add(group)
  }

  /** The width that Pixel needs to tip over to either side, tail and all. */
  private swing() {
    let far = 0
    for (let y = 8; y < HEADROOM + this.hat; y += 4)
      for (const side of [-1, 1] as const)
        far = Math.max(far, Math.abs(this.beside(side, y, 0, 0, 2)) + TIPS * y)
    return 2 * far
  }

  private setHead(headPath: string, headColor: string) {
    if (headColor !== this.headColor) {
      this.headColor = headColor
      const { skin, rim } = coloursFor(headColor)
      this.skin.color.copy(skin)
      this.bodySkin.color.copy(skin)
      this.light.color.set(tone(headColor, 0.45))
      this.deep.color.set(tone(headColor, -0.24))
      this.rim.value.copy(rim)
      this.colourLines()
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
    parts.add(this.part(body, this.bodySkin, body, this.bodyShell))
    if (ear) {
      for (const side of [-1, 1] as const) {
        const g = this.joinParts(
          this.part(earGeometry(), this.skin),
          BEHIND_CLOTHES
        )
        const tip = new THREE.Vector3(
          side * (60 - ear[0]),
          this.ground - ear[1],
          0
        )
        const base = new THREE.Vector3(side * 22, tip.y - 21, 0)
        g.position.copy(base)
        g.quaternion.setFromUnitVectors(UP, tip.sub(base).normalize())
        // A paler inside, just proud of the front.
        const inner = new THREE.Mesh(earGeometry(), this.light)
        inner.scale.set(0.6, 0.72, 0.6)
        inner.position.set(0, 1.5, 5.4)
        g.add(inner)
        g.scale.z = 0.62
        this.remember(g, { hat: earAside(side) })
        parts.add(g)
      }
    }
    const own = { skin: this.skin, light: this.light, deep: this.deep }
    for (const { geo, color, line, when } of extrasFor(headPath)) {
      const skin = own[color]
      let g = new THREE.Group()
      if (line === false) g.add(new THREE.Mesh(geo, skin))
      else g = this.joinParts(this.part(geo, skin), BEHIND_CLOTHES)
      g.position.y = this.ground
      this.remember(g, when)
      parts.add(g)
    }
    return parts
  }

  /** Remembers where a part belongs, and what it does under a hat. */
  private remember(part: THREE.Object3D, when: HeadExtra["when"]) {
    part.updateMatrix()
    this.extras.set(part, { own: part.matrix.clone(), when: when ?? {} })
  }

  /** How far forward the bare skin is, `x` from the middle at a height. */
  skinAt(x: number, y: number) {
    const [l, r] = this.o.edges(this.ground - y)
    const half = (r - l) / 2
    return Math.sqrt(Math.max(0, half ** 2 - (x - (l + r) / 2 + 60) ** 2))
  }

  /**
   * How far to the side something has to float to stay clear of the head,
   * whatever its shape or hat, ears and horns included. `y` is the height of
   * its middle, `w` and `h` are half its size, and `gap` is the space to leave.
   */
  beside(side: -1 | 1, y: number, w: number, h: number, gap: number) {
    const { o, ground } = this
    let far = 0
    for (let dy = -h - gap; dy <= h + gap; dy += 2) {
      const row = ground - (y + dy)
      let edge = Math.max(
        this.partsReach(y + dy)[side < 0 ? 0 : 1],
        this.made?.reach(y + dy)[side < 0 ? 0 : 1] ?? 0
      )
      if (row > o.y && row < o.y + o.h) {
        const [l, r] = o.edges(row)
        edge = Math.max(edge, side < 0 ? 60 - l : r - 60)
      }
      if (!edge) continue
      // Rounded corners let it nestle a little closer.
      const past = Math.max(0, Math.abs(dy) - h) / gap
      far = Math.max(far, edge + w + gap * Math.sqrt(1 - past * past))
    }
    return side * far
  }

  /**
   * How far ears, horns, hair and the like stick out to the left and right of
   * the middle at a height, where they are now with what is worn.
   */
  private partsReach(y: number): [number, number] {
    const name = `${this.headPath}|${this.wearing ? this.outfit : ""}`
    let rows = reaches.get(name)
    if (!rows) {
      reaches.set(name, (rows = new Map()))
      const v = new THREE.Vector3()
      for (const part of this.heads.get(this.headPath)?.children ?? []) {
        if (!part.visible || !this.extras.has(part)) continue
        part.updateMatrix()
        const mesh = part.children[0] as THREE.Mesh
        const at = mesh.geometry.getAttribute("position")
        for (let i = 0; i < at.count; i++) {
          v.fromBufferAttribute(at, i).applyMatrix4(part.matrix)
          const row = Math.round(v.y / 2)
          const far = rows.get(row) ?? [0, 0]
          far[0] = Math.max(far[0], -v.x)
          far[1] = Math.max(far[1], v.x)
          rows.set(row, far)
        }
      }
    }
    return rows.get(Math.round(y / 2)) ?? [0, 0]
  }

  setGaze(x: number, y: number) {
    this.gaze.set(x, y)
    this.faceBox.value.x = FACE_AT.x - 60 + x
    this.faceBox.value.y = this.ground - FACE_AT.y + y
  }

  /** Takes glasses off for sunglasses, and lifts them to frame heart eyes. */
  private fitEyewear() {
    for (const piece of this.worn?.children ?? []) {
      if (piece.name !== "eyewear") continue
      piece.visible = this.eyes !== SHADES
      piece.position.y = this.eyes === HEARTS ? 3 : 0
    }
  }

  /** `shownPx` is how wide the picture of Pixel is, if that is known. */
  setFace(
    vals: PixelRenderVals,
    open: number,
    shownPx = Infinity,
    over?: FaceOver
  ) {
    const eyes = vals.fxFace[0]?.fill ?? ""
    if (eyes !== this.eyes) {
      this.eyes = eyes
      this.fitEyewear()
    }
    const o = Math.round(open * 6) / 6
    const room: Room = this.made ?? {}
    const key = roomKey(room)
    const px = shownPx <= SMALL_FACE ? SMALL_FACE : this.facePx
    if (o === 1 && !over) {
      this.faceMap.value = openFace(vals, px, room)
      return
    }
    if (this.face && this.face.ctx.canvas.width !== px) {
      this.face.map.dispose()
      this.face = undefined
      this.painted = { open: -1 }
    }
    const { ctx, map } = (this.face ??= faceTexture(px))
    this.faceMap.value = map
    const { painted } = this
    if (
      !over &&
      painted.vals === vals &&
      painted.open === o &&
      painted.key === key
    )
      return
    // What is on the face moves, so it is painted again every time.
    this.painted = over ? { open: -1 } : { vals, open: o, key }
    paintFace(ctx, vals, Math.max(0.08, o), room, over)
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
      /** What each paw holds. A later one takes over from the ones before. */
      touch?: { l: Touch[]; r: Touch[] }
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
      // With headphones on, a raised arm passes in front of the cup, not through.
      const past = this.cups
        ? THREE.MathUtils.smoothstep(arm.a + bend * 0.5, -35, 10) * (1 - chin)
        : 0
      const swing =
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(reach, 32, chin), 34, past) *
        DEG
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
      // An arm held up leaves out the soft shoulder, and a folded one starts
      // higher. Otherwise its underside sags from the elbow down to the hip.
      tube.soft = 1 - up
      shoulder.y += (13 * up - 7) * folded
      v0.copy(shoulder).addScaledVector(out, -ARM.root)
      // Leave the body square on, then bend toward the hand. The elbow of a
      // folded arm sticks out further.
      v1.copy(shoulder)
        .addScaledVector(out, 3 + (9 - 4 * up) * folded)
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
      for (const touch of (side < 0 ? opts.touch?.l : opts.touch?.r) ?? []) {
        const w = touch.w ?? 1
        if (w <= 0) continue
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
      tube.update()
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
      tube.update()
    }
    this.limbs.moved(body)
    const away = Math.min(1, jump / 26)
    const r = half * 0.8 * (1 + squash * 0.7) * (1 - away * 0.45)
    this.groundShadow.scale.set(r, r * 0.8, 1)
    this.groundShadow.position.y = 0.1
    this.groundShadow.material.opacity = 0.24 * (1 - away * 0.55)
  }

  dispose() {
    this.limbs.dispose()
    for (const skin of this.limbSkins) skin.dispose()
    for (const skins of [this.propSkins, this.softSkins])
      for (const skin of skins.values()) skin.dispose()
    this.groundShadow.geometry.dispose()
    this.groundShadow.material.dispose()
    this.skin.dispose()
    this.bodySkin.dispose()
    this.light.dispose()
    this.deep.dispose()
    this.shell.dispose()
    this.bodyShell.dispose()
    for (const { material } of this.lines.values()) material.dispose()
    this.ramp.dispose()
    this.face?.map.dispose()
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
