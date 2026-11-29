import type { ChatEmoteMood } from "@/lib/chatEmote"

export interface PixelFxPart {
  d: string
  cls: string
  fill: string
  edge: string
  sw: number
  tf: string
  delay: string
}

export interface PixelBit {
  tf: string
  un: string
  cls: string
  dur: string
  delay: string
  o: number
  s: number
  fill: string
}

export interface PixelMathBit {
  t: string
  x: number
  y: number
  fs: number
  fill: string
  o: number
  rot: number
  dx: string | number
  dy: string | number
  dur: number
  delay: string
  src: string
  iw: number
  ih: number
  ix: string
  iy: string
}

export interface PixelMathLine {
  d: string
  fill: string
  o: number
  dash: string
  dx: number
  dy: number
  dur: number
  delay: number
}

export interface PixelFacePaths {
  label: string
  brows: string
  browAnim: string
  eyesFill: string
  eyesShut: string
  pupils: string
  pupilAnim: string
  eyesStroke: string
  bags: string
  mouthStroke: string
  mouthFill: string
  cheeks: string
  goldStroke: string
  bookImg: string
}

export interface PixelRenderVals {
  uid: string
  animDelay: string
  fxDelay: string
  tint: string
  mouth: string
  fillId: string
  rimId: string
  w: number
  h: number
  label: string
  eyeCls: string
  shutCls: string
  browWidth: number
  browOpacity: number
  cloudDisp: "inline" | "none"
  bookOn: boolean
  bookHands: string
  bookShine: string
  gridFront: string
  gridBack: string
  f: PixelFacePaths
  fxFace: PixelFxPart[]
  fxFloat: PixelFxPart[]
  bits: PixelBit[]
  mathBits: PixelMathBit[]
  mathLines: PixelMathLine[]
}

interface ViewMatrix {
  ca: number
  sa: number
  cp: number
  sp: number
  ce: number
  se: number
}

interface FlattenedSubpath {
  pts: Array<[number, number]>
  closed: boolean
  box: [number, number, number, number]
}

interface SolidSubpath {
  pts: Array<[number, number, number]>
  closed: boolean
  loose: boolean
}

// Memoized geometry caches (pure math, independent of component instances)
let radiusTable: number[] | null = null
let cachedGridLines: Array<Array<[number, number, number]>> | null = null
const flattenCache = new Map<string, FlattenedSubpath>()
const solidCache = new Map<string, SolidSubpath>()

function headRadius(y: number): number {
  if (!radiusTable) {
    const cub = (
      p0: [number, number],
      p1: [number, number],
      p2: [number, number],
      p3: [number, number]
    ) => {
      const o: Array<[number, number]> = []
      for (let i = 0; i <= 60; i++) {
        const t = i / 60
        const a = (1 - t) ** 3
        const b = 3 * (1 - t) ** 2 * t
        const c = 3 * (1 - t) * t * t
        const d = t ** 3
        o.push([
          a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
          a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
        ])
      }
      return o
    }
    const P = cub([60, 8], [86, 8], [104, 28], [104, 56]).concat(
      cub([104, 56], [104, 82], [86, 98], [60, 98]).slice(1)
    )
    radiusTable = []
    for (let k = 0; k <= 360; k++) {
      const yy = 8 + k / 4
      let best = 0
      for (let i = 0; i < P.length - 1; i++) {
        const [x0, y0] = P[i]!
        const [x1, y1] = P[i + 1]!
        if (y1 !== y0 && Math.min(y0, y1) <= yy && yy <= Math.max(y0, y1)) {
          best = Math.max(best, x0 + ((x1 - x0) * (yy - y0)) / (y1 - y0) - 60)
        }
      }
      radiusTable.push(best)
    }
  }
  if (y <= 8 || y >= 98) return 0
  const k = (y - 8) * 4
  const i = Math.floor(k)
  const f = k - i
  return (
    radiusTable[i]! + (radiusTable[Math.min(i + 1, 360)]! - radiusTable[i]!) * f
  )
}

function viewMatrix(yaw: number, pitch: number): ViewMatrix {
  const r = Math.PI / 180
  const el = 15 * r
  return {
    ca: Math.cos(yaw * r),
    sa: Math.sin(yaw * r),
    cp: Math.cos(pitch * r),
    sp: Math.sin(pitch * r),
    ce: Math.cos(el),
    se: Math.sin(el),
  }
}

function project(
  v: ViewMatrix,
  q: [number, number, number]
): [number, number, number] {
  const [X, D, H] = q
  const X1 = X * v.ca + D * v.sa
  const D1 = -X * v.sa + D * v.ca
  const H2 = H * v.cp + D1 * v.sp
  const D2 = D1 * v.cp - H * v.sp
  return [60 + X1, 53 - (H2 * v.ce - D2 * v.se), D2 * v.ce + H2 * v.se]
}

function anchorPoint(x: number, y: number): [number, number, number] {
  const v = viewMatrix(0, 0)
  const X = x - 60
  const up = 53 - y
  let H = up
  let D = 0
  for (let i = 0; i < 8; i++) {
    const rr = headRadius(53 - H)
    D = Math.sqrt(Math.max(rr * rr - X * X, 0)) + 1.2
    H = (up + D * v.se) / v.ce
  }
  return [X, D, H]
}

function pointsToPath(
  pts: Array<[number, number, number]>,
  closed: boolean,
  dp: number,
  dy = 0,
  cut = 0
): string {
  let s = ""
  let pen = false
  let all = true
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!
    if (p[2] > cut) {
      s += (pen ? "L" : "M") + p[0].toFixed(dp) + " " + (p[1] - dy).toFixed(dp)
      pen = true
    } else {
      pen = false
      all = false
    }
  }
  return closed && all && s ? s + "Z" : s
}

function flattenPath(d: string): FlattenedSubpath {
  const cached = flattenCache.get(d)
  if (cached) return cached

  const pts: Array<[number, number]> = []
  let closed = false
  let x = 0
  let y = 0
  let sx = 0
  let sy = 0
  let cx = 0
  let cy = 0
  let last = ""

  const line = (nx: number, ny: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) / 2))
    const ox = x
    const oy = y
    for (let i = 1; i <= n; i++) {
      pts.push([ox + ((nx - ox) * i) / n, oy + ((ny - oy) * i) / n])
    }
    x = nx
    y = ny
  }

  const cubic = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number
  ) => {
    const ox = x
    const oy = y
    for (let i = 1; i <= 16; i++) {
      const t = i / 16
      const a = (1 - t) ** 3
      const b = 3 * (1 - t) ** 2 * t
      const c = 3 * (1 - t) * t * t
      const e = t ** 3
      pts.push([
        a * ox + b * x1 + c * x2 + e * x3,
        a * oy + b * y1 + c * y2 + e * y3,
      ])
    }
    x = x3
    y = y3
  }

  const quad = (x1: number, y1: number, x2: number, y2: number) => {
    const ox = x
    const oy = y
    for (let i = 1; i <= 16; i++) {
      const t = i / 16
      pts.push([
        (1 - t) ** 2 * ox + 2 * (1 - t) * t * x1 + t * t * x2,
        (1 - t) ** 2 * oy + 2 * (1 - t) * t * y1 + t * t * y2,
      ])
    }
    x = x2
    y = y2
  }

  const arc = (
    rxIn: number,
    ryIn: number,
    rot: number,
    large: number,
    sweep: number,
    nx: number,
    ny: number
  ) => {
    let rx = Math.abs(rxIn)
    let ry = Math.abs(ryIn)
    if (!rx || !ry || (nx === x && ny === y)) {
      line(nx, ny)
      return
    }
    const ph = (rot * Math.PI) / 180
    const cs = Math.cos(ph)
    const sn = Math.sin(ph)
    const dx = (x - nx) / 2
    const dy = (y - ny) / 2
    const x1 = cs * dx + sn * dy
    const y1 = -sn * dx + cs * dy
    const lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    if (lam > 1) {
      rx *= Math.sqrt(lam)
      ry *= Math.sqrt(lam)
    }
    const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(num / den, 0))
    const cxp = (k * rx * y1) / ry
    const cyp = (-k * ry * x1) / rx
    const mx = cs * cxp - sn * cyp + (x + nx) / 2
    const my = sn * cxp + cs * cyp + (y + ny) / 2
    const ang = (ux: number, uy: number) => Math.atan2(uy, ux)
    const t0 = ang((x1 - cxp) / rx, (y1 - cyp) / ry)
    let dt = ang((-x1 - cxp) / rx, (-y1 - cyp) / ry) - t0
    if (sweep && dt < 0) dt += 2 * Math.PI
    if (!sweep && dt > 0) dt -= 2 * Math.PI
    const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 12)))
    for (let i = 1; i <= n; i++) {
      const t = t0 + (dt * i) / n
      const ex = rx * Math.cos(t)
      const ey = ry * Math.sin(t)
      pts.push([cs * ex - sn * ey + mx, sn * ex + cs * ey + my])
    }
    x = nx
    y = ny
  }

  const re = /([MmLlHhVvQqTtCcSsAaZz])([^MmLlHhVvQqTtCcSsAaZz]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(d))) {
    const cmd = m[1]!
    const up = cmd.toUpperCase()
    const rel = cmd !== up
    const a = (m[2]!.match(/[+-]?(?:\d*\.\d+|\d+\.?)/g) || []).map(Number)
    const X = (v: number) => (rel ? x + v : v)
    const Y = (v: number) => (rel ? y + v : v)
    if (up === "Z") {
      if (pts.length) {
        line(sx, sy)
        pts.pop()
      }
      x = sx
      y = sy
      closed = true
      last = up
      continue
    }
    const size =
      (
        { M: 2, L: 2, H: 1, V: 1, Q: 4, T: 2, C: 6, S: 4, A: 7 } as Record<
          string,
          number
        >
      )[up] ?? 0
    if (!size) continue
    for (let i = 0; i + size <= a.length; i += size) {
      const g = a.slice(i, i + size)
      if (up === "M" && i === 0) {
        x = X(g[0]!)
        y = Y(g[1]!)
        sx = x
        sy = y
        pts.push([x, y])
        last = "M"
        continue
      }
      if (up === "M" || up === "L") line(X(g[0]!), Y(g[1]!))
      else if (up === "H") line(X(g[0]!), y)
      else if (up === "V") line(x, Y(g[0]!))
      else if (up === "Q") {
        const qx = X(g[0]!)
        const qy = Y(g[1]!)
        quad(qx, qy, X(g[2]!), Y(g[3]!))
        cx = qx
        cy = qy
      } else if (up === "T") {
        const qx = last === "Q" ? 2 * x - cx : x
        const qy = last === "Q" ? 2 * y - cy : y
        quad(qx, qy, X(g[0]!), Y(g[1]!))
        cx = qx
        cy = qy
      } else if (up === "C") {
        const bx = X(g[2]!)
        const by = Y(g[3]!)
        cubic(X(g[0]!), Y(g[1]!), bx, by, X(g[4]!), Y(g[5]!))
        cx = bx
        cy = by
      } else if (up === "S") {
        const ax = last === "C" ? 2 * x - cx : x
        const ay = last === "C" ? 2 * y - cy : y
        const bx = X(g[0]!)
        const by = Y(g[1]!)
        cubic(ax, ay, bx, by, X(g[2]!), Y(g[3]!))
        cx = bx
        cy = by
      } else if (up === "A") {
        arc(g[0]!, g[1]!, g[2]!, g[3]!, g[4]!, X(g[5]!), Y(g[6]!))
      }
      last = up === "T" ? "Q" : up === "S" ? "C" : up
    }
  }

  let x0 = 1e9
  let x1 = -1e9
  let y0 = 1e9
  let y1 = -1e9
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0]
    if (p[0] > x1) x1 = p[0]
    if (p[1] < y0) y0 = p[1]
    if (p[1] > y1) y1 = p[1]
  }
  const result: FlattenedSubpath = { pts, closed, box: [x0, y0, x1, y1] }
  flattenCache.set(d, result)
  return result
}

function solidPath(d: string, dy = 0): SolidSubpath {
  const key = `${dy}|${d}`
  const cached = solidCache.get(key)
  if (cached) return cached
  const f = flattenPath(d)
  const pts = f.pts.map((p) => anchorPoint(p[0], p[1] + dy))
  const mx = (f.box[0] + f.box[2]) / 2
  const my = (f.box[1] + f.box[3]) / 2
  const result: SolidSubpath = {
    pts,
    closed: f.closed,
    loose: Math.abs(mx - 60) > headRadius(my) - 6,
  }
  solidCache.set(key, result)
  return result
}

function warpPath(d: string, v: ViewMatrix, dy = 0): string {
  if (!d) return ""
  return d
    .split(/(?=M)/)
    .map((piece) => {
      const s = solidPath(piece, dy)
      return pointsToPath(
        s.pts.map((q) => project(v, q)),
        s.closed,
        2,
        dy,
        0
      )
    })
    .join("")
}

function shutLines(f: { eyesFill: string; pupils: string }): string {
  const src = f.eyesFill || f.pupils
  if (!src) return ""
  return src
    .split(/(?=M)/)
    .map((piece) => {
      const b = flattenPath(piece).box
      const cy = ((b[1] + b[3]) / 2).toFixed(2)
      return `M${b[0].toFixed(2)} ${cy}L${b[2].toFixed(2)} ${cy}`
    })
    .join("")
}

function gridLines(): Array<Array<[number, number, number]>> {
  if (cachedGridLines) return cachedGridLines
  const lines: Array<Array<[number, number, number]>> = []
  for (let c = -40; c <= 40; c += 8) {
    const front: Array<[number, number, number]> = []
    const back: Array<[number, number, number]> = []
    for (let yy = 8; yy <= 98; yy += 1.5) {
      const rr = headRadius(yy)
      if (rr < Math.abs(c)) continue
      const d = Math.sqrt(rr * rr - c * c)
      front.push([c, d, 53 - yy])
      back.unshift([c, -d, 53 - yy])
    }
    if (front.length > 1) lines.push(front.concat(back, [front[0]!]))
  }
  for (let yy = 16; yy <= 96; yy += 8) {
    const rr = headRadius(yy)
    const ring: Array<[number, number, number]> = []
    for (let i = 0; i <= 64; i++) {
      const a = (2 * Math.PI * i) / 64
      ring.push([rr * Math.cos(a), rr * Math.sin(a), 53 - yy])
    }
    lines.push(ring)
  }
  cachedGridLines = lines
  return lines
}

function projectGrid(v: ViewMatrix): { gridFront: string; gridBack: string } {
  let gridFront = ""
  let gridBack = ""
  for (const line of gridLines()) {
    const pts = line.map((q) => project(v, q))
    gridFront += pointsToPath(pts, false, 1)
    gridBack += pointsToPath(
      pts.map((p) => [p[0], p[1], -p[2]]),
      false,
      1
    )
  }
  return { gridFront, gridBack }
}

const bitCache = new Map<string, PixelBit[]>()

function pixelBits(mood: ChatEmoteMood, tint: string): PixelBit[] {
  const key = `${mood}|${tint}`
  const cached = bitCache.get(key)
  if (cached) return cached

  let a = 7 >>> 0
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 2654435761) >>> 0
  }
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const between = (lo: number, hi: number) => lo + (hi - lo) * rnd()

  const up = new Set<string>([
    "happy",
    "excited",
    "proud",
    "celebrate",
    "love",
    "admire",
    "chatty",
    "curious",
    "wink",
    "cool",
    "peek",
    "warm",
    "dimples",
    "cozy",
    "smirk",
  ])
  const low = new Set<string>(["sad", "crying", "sleepy", "rest", "pleading"])
  const calm = new Set<string>(["thinking", "focused"])

  let k: {
    n: number
    y: [number, number]
    head: number | null
    spread: number
    dur: [number, number]
    cls: string
  } = {
    n: 8,
    y: [25, 80],
    head: null,
    spread: 10,
    dur: [0.9, 1.6],
    cls: "pxbits",
  }

  if (mood === "flat") {
    k = { n: 0, y: [20, 90], head: null, spread: 0, dur: [2, 3], cls: "pxbit" }
  } else if (up.has(mood)) {
    k = {
      n: 6,
      y: [14, 50],
      head: -90,
      spread: 35,
      dur: [1.8, 3.2],
      cls: "pxbitl",
    }
  } else if (low.has(mood)) {
    k = { n: 3, y: [60, 92], head: 90, spread: 25, dur: [4, 6], cls: "pxbit" }
  } else if (calm.has(mood)) {
    k = { n: 3, y: [12, 40], head: -90, spread: 20, dur: [4, 6], cls: "pxbit" }
  }

  const list: PixelBit[] = []
  for (let i = 0; i < k.n; i++) {
    const size = rnd() < 0.5 ? 3 : 4
    const y = between(k.y[0], k.y[1])
    const side = rnd() < 0.5 ? -1 : 1
    const x = 60 + side * (headRadius(y) + 1)
    const out = (Math.atan2(y - 53, x - 60) * 180) / Math.PI
    const ang = (k.head === null ? out : k.head) + between(-k.spread, k.spread)
    const dur = between(k.dur[0], k.dur[1])
    list.push({
      tf: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${ang.toFixed(1)})`,
      un: `rotate(${(-ang).toFixed(1)})`,
      cls: k.cls,
      dur: `${dur.toFixed(2)}s`,
      delay: `${(-between(0, dur)).toFixed(2)}s`,
      o: -size / 2,
      s: size,
      fill: tint,
    })
  }
  bitCache.set(key, list)
  return list
}

interface RawFace extends PixelFacePaths {
  extraFill: string
  extraColor: string
  extraEdge: string
  extraStroke: string
}

let cachedFaces: Record<ChatEmoteMood, RawFace> | null = null

function getFaces(): Record<ChatEmoteMood, RawFace> {
  if (cachedFaces) return cachedFaces

  const e = (cx: number, cy: number, rx: number, ry: number) =>
    `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`
  const eyes = (rx: number, ry: number) => e(46, 54, rx, ry) + e(74, 54, rx, ry)
  const cheeks = e(31, 66, 6, 3.5) + e(89, 66, 6, 3.5)
  const star = (x: number, y: number, s: number) =>
    `M${x} ${y - s}L${x + s * 0.3} ${y - s * 0.3}L${x + s} ${y}L${x + s * 0.3} ${y + s * 0.3}L${x} ${y + s}L${x - s * 0.3} ${y + s * 0.3}L${x - s} ${y}L${x - s * 0.3} ${y - s * 0.3}Z`
  const heart = (x: number, y: number) =>
    `M${x} ${y + 7}c-9-6-9-13-4.5-14 2.2-.5 4 .5 4.5 2.5.5-2 2.3-3 4.5-2.5 4.5 1 4.5 8-4.5 14z`
  const heartS = (x: number, y: number, s: number) => {
    const n = (v: number) => +(v * s).toFixed(2)
    return (
      `M${x} ${n(y / s + 7)}c` +
      [
        -9, -6, -9, -13, -4.5, -14, 2.2, -0.5, 4, 0.5, 4.5, 2.5, 0.5, -2, 2.3,
        -3, 4.5, -2.5, 4.5, 1, 4.5, 8, -4.5, 14,
      ]
        .map(n)
        .join(" ") +
      "z"
    )
  }
  const tear = (x: number, y: number) => `M${x} ${y}q-4 7 0 11q4-4 0-11z`
  const lid = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    drop: number,
    tilt: number
  ) => {
    const y0 = cy - ry + 2 * ry * drop - cy
    const A = 1 / (rx * rx) + (tilt * tilt) / (ry * ry)
    const B = (2 * tilt * y0) / (ry * ry)
    const Cc = (y0 * y0) / (ry * ry) - 1
    const dd = Math.sqrt(Math.max(B * B - 4 * A * Cc, 0))
    const u1 = (-B - dd) / (2 * A)
    const u2 = (-B + dd) / (2 * A)
    const n = (v: number) => v.toFixed(2)
    const p1: [number, number] = [cx + u1, cy + y0 + tilt * u1]
    const p2: [number, number] = [cx + u2, cy + y0 + tilt * u2]
    const top = `M${n(p1[0])} ${n(p1[1])}Q${n((p1[0] + p2[0]) / 2)} ${n((p1[1] + p2[1]) / 2 - 1.2)} ${n(p2[0])} ${n(p2[1])}`
    return {
      eye: `${top}A${rx} ${ry} 0 ${y0 < 0 ? 1 : 0} 1 ${n(p1[0])} ${n(p1[1])}z`,
      lid: top,
    }
  }
  const lids = (
    cy: number,
    rx: number,
    ry: number,
    drop: number,
    tilt: number
  ) => {
    const a = lid(46, cy, rx, ry, drop, tilt)
    const b = lid(74, cy, rx, ry, drop, -tilt)
    return { eye: a.eye + b.eye, lid: a.lid + b.lid }
  }

  const LC = lids(54, 6, 7, 0.2, 0)
  const LF = lids(54, 6, 7, 0.3, 0)
  const LS = lids(56, 6.5, 6.5, 0.3, 0.3)
  const LD = lids(54, 6, 7, 0.26, 0.26)
  const LSad = lids(54, 6, 7.5, 0.3, -0.26)
  const LSide = lids(56, 7, 6, 0.3, 0)

  const base: RawFace = {
    label: "",
    brows: "",
    browAnim: "",
    eyesFill: "",
    eyesShut: "",
    pupils: "",
    pupilAnim: "",
    eyesStroke: "",
    bags: "",
    mouthStroke: "",
    mouthFill: "",
    cheeks: "",
    goldStroke: "",
    bookImg: "",
    extraFill: "",
    extraColor: "#FFFFFF",
    extraEdge: "none",
    extraStroke: "",
  }

  const partial: Record<ChatEmoteMood, Partial<RawFace>> = {
    happy: {
      label: "happy",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesFill: eyes(6, 8),
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
    },
    thinking: {
      label: "thinking",
      brows: "M37 38q8-4 16 0M67 41q8-1 16 1",
      eyesFill: e(48, 51, 6, 7.5) + e(76, 51, 6, 7.5),
      mouthStroke: "M52 71q7-3 14 1",
      extraFill: e(102, 24, 3, 3) + e(110, 12, 4.5, 4.5),
      extraColor: "#EEF2FF",
    },
    curious: {
      label: "curious",
      brows: "M37 35q8-7 16-3M67 32q8-4 16 3",
      eyesFill: eyes(7, 9.5),
      mouthFill: e(60, 72, 4, 5),
      cheeks,
    },
    excited: {
      label: "excited",
      brows: "M36 34q9-8 18-2M66 32q9-6 18 2",
      eyesStroke: "M38 57q8-11 16 0M66 57q8-11 16 0",
      mouthFill: "M48 66h24q0 14-12 14t-12-14z",
      cheeks,
      extraFill: star(104, 20, 6) + star(14, 30, 4),
      extraColor: "#FFD27A",
    },
    focused: {
      label: "focused",
      brows: "M37 41q8-3 16-1M67 40q8-2 16 1",
      browAnim: "pxreadbrow",
      eyesFill: LF.eye,
      eyesStroke: LF.lid,
      pupils: e(46, 56.4, 2.2, 2.4) + e(74, 56.4, 2.2, 2.4),
      pupilAnim: "pxscan",
      bookImg: "/assets/pixel/openbook.png",
    },
    proud: {
      label: "proud",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesStroke: "M40 55q6-6 12 0M68 55q6-6 12 0",
      mouthStroke: "M49 67q12 9 22-2",
      cheeks,
      extraFill: star(102, 18, 5),
      extraColor: "#FFD27A",
    },
    sleepy: {
      label: "sleepy",
      brows: "M38 45h14M68 45h14",
      eyesStroke: "M38 55q8 6 16 0M66 55q8 6 16 0",
      mouthStroke: "M56 71q4 3 8 0",
      extraStroke: "M96 18h8l-8 8h8M106 4h6l-6 6h6",
    },
    oops: {
      label: "worried",
      brows: "M38 41q7-1 15-6M67 35q8 5 15 6",
      eyesFill: eyes(5, 7),
      mouthStroke: "M50 72q2.5-3 5 0t5 0t5 0t5 0",
      extraFill: "M94 26q6 8 0 12q-6-4 0-12z",
      extraColor: "#9DE7FF",
    },
    wink: {
      label: "winking",
      brows: "M37 40q8-6 16-2M67 40q8-2 16 0",
      eyesFill: e(46, 54, 6, 8),
      eyesStroke: "M68 55q6-6 12 0",
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
    },
    pleading: {
      label: "pleading",
      brows: "M38 42q7-5 15-9M67 33q8 4 15 9",
      eyesFill: e(46, 55, 8, 10) + e(74, 55, 8, 10),
      pupils: e(47, 58, 5, 6) + e(75, 58, 5, 6),
      mouthStroke: "M54 72q6-4 12 0",
      cheeks,
    },
    sideeye: {
      label: "giving side-eye",
      brows: "M37 42h16M67 37q8-4 16 1",
      eyesFill: LSide.eye,
      eyesStroke: LSide.lid,
      pupils: e(50, 57.4, 2.6, 2.6) + e(78, 57.4, 2.6, 2.6),
      mouthStroke: "M54 71h12",
    },
    alarm: {
      label: "sounding the alarm",
      brows: "M37 32q8-6 16-2M67 30q8-4 16 2",
      eyesFill: e(46, 54, 8, 10) + e(74, 54, 8, 10),
      pupils: e(46, 54, 3, 3.5) + e(74, 54, 3, 3.5),
      mouthFill: e(60, 71, 4, 5),
      extraFill:
        "M101 4q8 0 8 10v6h3v3h-22v-3h3v-6q0-10 8-10zM98 25h6q0 4-3 4t-3-4z",
      extraColor: "#FFD27A",
      extraStroke: "M89 8q-3 4-2 9M113 8q3 4 2 9",
    },
    nervous: {
      label: "nervous",
      brows: "M38 41q7-4 15-2M67 39q8-3 15 1",
      eyesFill: eyes(6.5, 8),
      pupils: e(43.5, 55, 2.8, 3.2) + e(71.5, 55, 2.8, 3.2),
      mouthStroke: "M49 71q2.75-3 5.5 0t5.5 0t5.5 0t5.5 0",
      extraFill: "M96 24q6 8 0 12q-6-4 0-12z",
      extraColor: "#9DE7FF",
    },
    stern: {
      label: "stern",
      brows: "M37 36l16 8M83 36l-16 8",
      eyesFill: LS.eye,
      eyesStroke: LS.lid,
      pupils: e(47, 57.6, 2.6, 2.6) + e(73, 57.6, 2.6, 2.6),
      mouthStroke: "M52 73q8-5 16 0",
    },
    sad: {
      label: "sad",
      brows: "M38 40q7-1 15-6M67 34q8 5 15 6",
      eyesFill: LSad.eye,
      eyesStroke: LSad.lid,
      pupils: e(46, 57.6, 2.6, 3) + e(74, 57.6, 2.6, 3),
      mouthStroke: "M51 74q9-7 18 0",
    },
    crying: {
      label: "crying",
      brows: "M38 40q7-1 15-6M67 34q8 5 15 6",
      eyesStroke: "M40 52l7 4-7 4M80 52l-7 4 7 4",
      mouthFill: "M52 74q8-8 16 0q-8 5-16 0z",
      extraFill: tear(38, 62) + tear(82, 62) + tear(36, 80),
      extraColor: "#9DE7FF",
    },
    determined: {
      label: "determined",
      brows: "M37 38l16 6M83 38l-16 6",
      eyesFill: LD.eye,
      eyesStroke: LD.lid,
      pupils: e(46, 56.2, 2.8, 3) + e(74, 56.2, 2.8, 3),
      mouthStroke: "M50 69q10 7 20 0M50 69h20",
      extraFill:
        "M106 36c-8-3-10-11-5-17 0 4 2 6 4 5 0-6 2-10 6-13-1 5 2 8 4 11 3 5 1 12-9 14z",
      extraColor: "#FFB04A",
      extraEdge: "#FFD27A",
    },
    shocked: {
      label: "shocked",
      brows: "M37 30q8-6 16-2M67 28q8-4 16 2",
      eyesFill: e(46, 54, 8.5, 10.5) + e(74, 54, 8.5, 10.5),
      pupils: e(46, 54, 2, 2) + e(74, 54, 2, 2),
      mouthFill: e(60, 73, 5, 7),
    },
    love: {
      label: "in love",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      mouthStroke: "M49 67q11 10 22 0",
      cheeks,
      extraFill: heartS(46, 48, 1.3) + heartS(74, 48, 1.3) + heart(104, 16),
      extraColor: "#FF6FAE",
    },
    celebrate: {
      label: "celebrating",
      brows: "M36 36q9-8 18-2M66 34q9-6 18 2",
      eyesStroke: "M40 56q6-8 12 0M68 56q6-8 12 0",
      mouthFill: "M47 64h26q0 15-13 15t-13-15z",
      cheeks,
      extraFill:
        star(12, 18, 4) +
        star(108, 14, 5) +
        "M20 34l4-2 1 4-4 2zM100 38l4 1-1 4-4-1zM6 50l4 0 0 4-4 0zM112 52l3-3 3 3-3 3z",
      extraColor: "#FFD27A",
      extraStroke: "M24 8q2 6-2 10M96 4q-2 6 2 10M114 28q-6 0-8 4",
    },
    peek: {
      label: "peeking",
      brows: "M37 41q8-4 16 0M67 41q8-4 16 0",
      eyesFill: eyes(6.5, 8),
      pupils: e(46, 59, 2.8, 2.8) + e(74, 59, 2.8, 2.8),
      mouthFill: "M48 62h24q0 11-12 11t-12-11z",
      cheeks,
    },
    rushed: {
      label: "running late",
      brows: "M37 43q8-3 16-6M67 37q8 3 16 6",
      eyesFill: eyes(6.5, 8.5),
      pupils: e(50, 55, 2.6, 2.6) + e(78, 55, 2.6, 2.6),
      mouthStroke: "M50 69q2.5-3 5 0t5 0t5 0t5 0",
      extraFill: tear(101, 28),
      extraColor: "#9FE8FF",
    },
    admire: {
      label: "admiring",
      brows: "M37 38q8-5 16-2M67 37q8-4 16 1",
      eyesFill: eyes(6.5, 8),
      pupils: e(42.5, 50.5, 2.6, 2.6) + e(70.5, 50.5, 2.6, 2.6),
      mouthFill: e(57, 68, 3, 2.6),
      cheeks,
    },
    rest: {
      label: "resting",
      brows: "M38 45q7-2 14 0M68 45q7-2 14 0",
      eyesStroke: "M38 55q8 6 16 0M66 55q8 6 16 0",
      mouthStroke: "M55 70q5 3 10 0",
      cheeks,
      extraStroke: "M96 18h8l-8 8h8M106 4h6l-6 6h6",
    },
    workout: {
      label: "working hard",
      brows: "M37 38l16 4M83 38l-16 4",
      eyesFill: LD.eye,
      eyesStroke: LD.lid,
      pupils: e(46, 56.2, 2.8, 3) + e(74, 56.2, 2.8, 3),
      mouthFill: "M52 66h16q0 10-8 10t-8-10z",
      cheeks: e(31, 66, 7, 4) + e(89, 66, 7, 4),
      extraFill: tear(103, 26) + tear(16, 34) + tear(109, 44),
      extraColor: "#9FE8FF",
    },
    haul: {
      label: "hauling",
      brows: "M37 38l16 5M83 38l-16 5",
      eyesStroke: "M39 51l12 5-12 5M81 51l-12 5 12 5",
      mouthFill: "M50 65h20v7H50z",
      mouthStroke: "M55 65v7M60 65v7M65 65v7",
      extraFill: tear(18, 30),
      extraColor: "#9FE8FF",
    },
    chatty: {
      label: "chatting",
      brows: "M37 38q8-5 16-2M67 38q8-5 16 2",
      eyesFill: eyes(6, 7.5),
      pupils: e(48.5, 57, 2.6, 2.6) + e(76.5, 57, 2.6, 2.6),
      mouthFill: e(61, 69, 4.5, 3.5),
      cheeks,
    },
    flat: {
      label: "out of energy",
      pupils: e(46, 56, 3, 3) + e(74, 56, 3, 3),
      bags: "M40 62.5q6 3.5 12 0M68 62.5q6 3.5 12 0",
      mouthStroke: "M54 71h12",
    },
    content: {
      label: "content",
      brows: "M38 42q7-4 14-1M68 41q7-3 14 1",
      eyesFill: LC.eye,
      eyesStroke: LC.lid,
      pupils: e(46, 56.4, 2.2, 2.4) + e(74, 56.4, 2.2, 2.4),
      pupilAnim: "pxscan",
      mouthStroke: "M52 68q8 6 16 0",
      cheeks,
    },
    dimples: {
      label: "pleased",
      brows: "M37 40q8-6 16-2M67 38q8-4 16 2",
      eyesFill: eyes(6, 8),
      mouthStroke:
        "M48 66q12 11 24 0M45.6 63.6q-2.4 2.9-.6 6.2M74.4 63.6q2.4 2.9 .6 6.2",
      cheeks,
    },
    cozy: {
      label: "cozy",
      brows: "M38 42q7-4 14-1M68 41q7-3 14 1",
      eyesStroke: "M40 56q6-6 12 0M68 56q6-6 12 0",
      mouthStroke:
        "M51 67q9 8 18 0M48.4 64.8q-2 2.4-.5 5.2M71.6 64.8q2 2.4 .5 5.2",
      cheeks: e(31, 65, 7, 4) + e(89, 65, 7, 4),
    },
    smirk: {
      label: "smirking",
      brows: "M37 41q8-3 16-1M67 36q8-5 16 0",
      eyesFill: eyes(6, 7.5),
      mouthStroke: "M51 70q9 4 16-1q3-2 4-5",
      cheeks: e(89, 66, 6, 3.5),
    },
    bashful: {
      label: "bashful",
      brows: "M38 41q7-4 15-3M67 38q8-1 15 3",
      eyesFill: eyes(6, 7.5),
      pupils: e(45, 58.5, 2.6, 2.8) + e(73, 58.5, 2.6, 2.8),
      mouthStroke: "M55 69q5 4 10 0",
      cheeks: e(31, 66, 8, 4.5) + e(89, 66, 8, 4.5),
    },
    warm: {
      label: "warm hello",
      brows: "M37 40q8-5 16-2M67 38q8-3 16 2",
      eyesFill: eyes(6, 7.5),
      mouthFill: "M52 66.5q8 1.6 16 0q-1.2 8-8 8t-8-8z",
      cheeks,
    },
    cool: {
      label: "cool",
      brows: "M35 37q9-3 18-1M67 36q9-2 18 1",
      mouthStroke: "M50 68q12 7 20-3",
      extraFill:
        "M31 43h27v10q0 10-11.5 10h-4q-11.5 0-11.5-10zM62 43h27v10q0 10-11.5 10h-4q-11.5 0-11.5-10zM58 45h4v3h-4zM31 45l-6-2M89 45l6-2",
      extraColor: "#0B1026",
      extraEdge: "#FFFFFF",
    },
  }

  const out = {} as Record<ChatEmoteMood, RawFace>
  for (const key of Object.keys(partial) as ChatEmoteMood[]) {
    out[key] = { ...base, ...partial[key] }
  }
  cachedFaces = out
  return out
}

const SWIRL_FORMULAS: ReadonlyArray<[string, number, number, number]> = [
  ["E=mc²", 8, 30, -8],
  ["∫₀¹ x² dx", 62, 2, 0],
  ["P(A|B)=P(B|A)P(A)/P(B)", 62, 104, 0],
  ["π≈3.14159", 104, 16, 10],
  ["x²+y²=r²", 18, 70, -12],
  ["Σ", 96, 46, 0],
  ["√2", 30, 22, 0],
  ["dy/dx", 104, 78, 8],
  ["4/52", 40, 86, 0],
  ["λ", 78, 30, 0],
  ["∞", 14, 48, 0],
  ["f′(x)", 86, 64, -6],
  ["13×4", 50, 40, 0],
  ["≈", 70, 76, 0],
]

let cachedMathBits: PixelMathBit[] | null = null

function getFocusedMathBits(): PixelMathBit[] {
  if (cachedMathBits) return cachedMathBits
  cachedMathBits = SWIRL_FORMULAS.map((w, i) => {
    const t = w[0]
    const x = w[1]
    const y = w[2]
    const rot = w[3]
    const fs = t.length > 12 ? 5.2 : t.length > 3 ? 7.5 : 11
    const fill = i % 4 === 1 ? "#FFD27A" : "#FFFFFF"
    const iw = Math.ceil(fs * 0.62 * [...t].length + 4)
    const ih = Math.ceil(fs * 1.5)
    const escaped = t.replace(/&/g, "&amp;").replace(/</g, "&lt;")
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${iw * 4}" height="${ih * 4}" viewBox="0 0 ${iw} ${ih}"><text x="${iw / 2}" y="${ih * 0.68}" font-family="Georgia,Times New Roman,serif" font-style="italic" font-size="${fs}" text-anchor="middle" fill="${fill}">${escaped}</text></svg>`
    return {
      t,
      x,
      y,
      fs,
      fill,
      o: 0.8,
      rot,
      dx: (i % 2 ? 1 : -1) * (6 + (i % 3) * 3),
      dy: -(6 + (i % 4) * 2),
      dur: 4.2 + (i % 5) * 0.5,
      delay: (-i * 0.41).toFixed(2),
      src: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      iw,
      ih,
      ix: (x - iw / 2).toFixed(1),
      iy: (y - ih * 0.68).toFixed(1),
    }
  })
  return cachedMathBits
}

const FOCUSED_MATH_LINES: PixelMathLine[] = [
  {
    d: "M-6 96q18-40 36 0",
    fill: "#FFFFFF",
    o: 0.55,
    dash: "none",
    dx: 5,
    dy: -6,
    dur: 5,
    delay: -0.8,
  },
  {
    d: "M86 92l18-30l18 30z",
    fill: "#FFD27A",
    o: 0.55,
    dash: "2 2",
    dx: -5,
    dy: -6,
    dur: 5.6,
    delay: -2.6,
  },
  {
    d: "M2 10q10-10 20 0t20 0t20 0",
    fill: "#FFFFFF",
    o: 0.45,
    dash: "none",
    dx: 8,
    dy: -3,
    dur: 6,
    delay: -4,
  },
]

export function computePixelRenderVals(opts: {
  mood: ChatEmoteMood
  yaw: number
  pitch: number
  size: number
  uid: string
  animPhaseSeconds: number
  tint?: string
}): PixelRenderVals {
  const faces = getFaces()
  const mood: ChatEmoteMood = faces[opts.mood] ? opts.mood : "happy"
  const tint = opts.tint ?? "#5CE1E6"
  const size = opts.size || 120
  const raw = faces[mood]
  const f: PixelFacePaths = {
    label: raw.label,
    brows: raw.brows,
    browAnim: raw.browAnim,
    eyesFill: raw.eyesFill,
    eyesShut: "",
    pupils: raw.pupils,
    pupilAnim: raw.pupilAnim,
    eyesStroke: raw.eyesStroke,
    bags: raw.bags,
    mouthStroke: raw.mouthStroke,
    mouthFill: raw.mouthFill,
    cheeks: raw.cheeks,
    goldStroke: raw.goldStroke,
    bookImg: raw.bookImg,
  }

  const parts: PixelFxPart[] = []
  const part = (
    d: string,
    cls: string,
    fill: string,
    extra?: Partial<Omit<PixelFxPart, "d" | "cls" | "fill">>
  ) => {
    parts.push({
      d,
      cls,
      fill,
      edge: extra?.edge ?? "none",
      sw: extra?.sw ?? 1.6,
      tf: extra?.tf ?? "",
      delay: extra?.delay ?? "0s",
    })
  }
  const fills = raw.extraFill ? raw.extraFill.split(/(?=M)/) : []
  const strokes = raw.extraStroke ? raw.extraStroke.split(/(?=M)/) : []
  const col = raw.extraColor
  const edge = raw.extraEdge
  const lineStyle = { fill: "none", edge: "#EEF2FF", sw: 2.2 }
  const each = (
    list: string[],
    cls: string,
    o: Partial<Omit<PixelFxPart, "d" | "cls">>,
    gap: number
  ) => {
    list.forEach((d, i) =>
      part(d, cls, o.fill ?? col, {
        ...o,
        delay: `${(-(gap || 0) * i).toFixed(2)}s`,
      })
    )
  }

  if (mood === "alarm") {
    part("M101 4q8 0 8 10v6h3v3h-22v-3h3v-6q0-10 8-10z", "pxring", col)
    part("M98 25h6q0 4-3 4t-3-4z", "pxclap", col, { delay: "0.05s" })
    part("M89 8q-3 4-2 9M86 5q-5 6-3.5 14", "pxringl", "none", lineStyle)
    part("M113 8q3 4 2 9M116 5q5 6 3.5 14", "pxringr", "none", lineStyle)
  } else if (mood === "determined" && fills[0]) {
    part(fills[0], "pxflame", col, { edge })
    part(fills[0], "pxflamein", "#FFF0B8", {
      tf: "translate(105.5 35) scale(0.5) translate(-106 -36)",
    })
  } else if (mood === "crying") {
    part("M38 61q-4 7 0 11q4-4 0-11z", "pxtear", col)
    part("M82 61q-4 7 0 11q4-4 0-11z", "pxtear", col, { delay: "-1.3s" })
  } else if (mood === "thinking") {
    fills.forEach((d, i) =>
      part(d, "pxpop", col, { delay: `${(0.35 * i).toFixed(2)}s` })
    )
  } else if (mood === "sleepy" || mood === "rest") {
    each(strokes, "pxzz", lineStyle, 1.4)
  } else if (mood === "love") {
    each(fills.slice(0, 2), "pxbeat", {}, 0)
    each(fills.slice(2), "pxrise", {}, 0)
  } else if (mood === "celebrate") {
    each(fills.slice(0, 2), "pxtw", {}, 0.8)
    each(fills.slice(2), "pxfall", {}, 0.55)
    each(strokes, "pxsway", lineStyle, 0.4)
  } else if (mood === "cool") {
    each(fills, "", { fill: col, edge }, 0)
    part(
      "M36 44L37 47L40 48L37 49L36 52L35 49L32 48L35 47Z",
      "pxglint",
      "#FFFFFF"
    )
  } else if (
    mood === "oops" ||
    mood === "nervous" ||
    mood === "rushed" ||
    mood === "haul" ||
    mood === "workout"
  ) {
    each(fills, "pxsweat", {}, mood === "workout" ? 0.6 : 0)
  } else {
    each(fills, "pxtw", { edge }, 0.8)
    each(strokes, "", lineStyle, 0)
  }

  const fxFace: PixelFxPart[] = []
  const fxFloat: PixelFxPart[] = []
  for (const q of parts) {
    const firstSub = q.d.split(/(?=M)/)[0] ?? q.d
    if (solidPath(firstSub).loose) fxFloat.push(q)
    else fxFace.push(q)
  }

  f.eyesShut = shutLines(f)
  const blinks = !!f.eyesShut
  const turned = opts.yaw !== 0 || opts.pitch !== 0
  const v = viewMatrix(opts.yaw, opts.pitch)

  if (turned) {
    f.brows = warpPath(f.brows, v)
    f.eyesFill = warpPath(f.eyesFill, v)
    f.pupils = warpPath(f.pupils, v)
    f.eyesStroke = warpPath(f.eyesStroke, v)
    f.bags = warpPath(f.bags, v)
    f.cheeks = warpPath(f.cheeks, v)
    f.eyesShut = warpPath(f.eyesShut, v)
    f.mouthStroke = warpPath(f.mouthStroke, v, 5)
    f.mouthFill = warpPath(f.mouthFill, v, 5)
    for (const p of fxFace) {
      p.d = warpPath(p.d, v)
    }
  }

  const animDelay = `${(-(opts.animPhaseSeconds % 4)).toFixed(3)}s`
  const fxDelay = `${(-(opts.animPhaseSeconds % 4) + 0.22).toFixed(3)}s`
  const { gridFront, gridBack } = projectGrid(v)
  const bookOn = !!f.bookImg

  return {
    uid: opts.uid,
    animDelay,
    fxDelay,
    tint,
    mouth: "#FFFFFF",
    fillId: `${opts.uid}-fill`,
    rimId: `${opts.uid}-rim`,
    w: size,
    h: Math.round((size * 132) / 124),
    label: `Ditto, looking ${f.label}`,
    eyeCls: blinks ? "pxeyeopen" : "",
    shutCls: "pxeyeshut",
    browWidth: 2.8,
    browOpacity: 1,
    cloudDisp: mood === "thinking" ? "inline" : "none",
    bookOn,
    bookHands: bookOn
      ? "M32.3 92a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0ZM72.5 92a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0 -15 0Z"
      : "",
    bookShine: bookOn
      ? "M35.2 89.4a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0ZM75.4 89.4a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z"
      : "",
    gridFront,
    gridBack,
    f,
    fxFace,
    fxFloat,
    bits: pixelBits(mood, tint),
    mathBits: bookOn ? getFocusedMathBits() : [],
    mathLines: bookOn ? FOCUSED_MATH_LINES : [],
  }
}
