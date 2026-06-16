// Territory geometry for the Memories map. Turns the clustered subject layout
// into a contiguous "blob-net": one organic region per topic cluster, where
// neighboring clusters share the exact same border (a Voronoi partition), and
// the outer rim of the whole map hugs the node cloud organically.
//
// The whole thing is built once per layout in GRAPH space (node coordinates),
// then redrawn each camera frame by applying the camera's affine transform —
// so panning/zooming is cheap (no re-tessellation).
//
// Framework-free (no Solid / Sigma imports) so it can run from a raw canvas draw.
import { Delaunay } from "d3-delaunay"

export type Pt = [number, number]

export interface Territory {
  // One contiguous, smoothed outline per region rank (usually a single loop, but
  // a region can split into islands). Each region's Voronoi cells are merged by
  // boundary tracing, then Chaikin-smoothed — so the fill is one organic blob,
  // and neighboring regions stay glued along their shared (smoothed) border.
  fills: Map<number, Pt[][]>
  // Every region outline loop, flattened — drawn as the subtle "net" that frames
  // each blob and divides neighbors. Already bounded by the cells, so no segment
  // can shoot off into empty space.
  strokeLoops: Pt[][]
  // Region rank -> an anchor on the *outside* rim of that region, for the label.
  labelAnchors: Map<number, Pt>
  // --- hit-testing (territory hover) -----------------------------------------
  // Which region (rank) sits under a graph-space point, or undefined if the
  // point is outside every cluster's reach.
  regionAt: (x: number, y: number) => number | undefined
}

export interface TerritoryInput {
  // One entry per clustered node (skip unclustered/neutral subjects).
  points: { x: number; y: number; region: number }[]
  // More sides + more reach => softer, more free-form blobs (Organic layout).
  smoothing?: number // n-gon sides used to round each cell's outer edge
  reach?: number // multiple of local spacing a cell may extend past its node
  // Corner-cutting passes on the merged outline. More passes => rounder, curvier,
  // more circular silhouettes (radial mode asks for the softest blobs).
  chaikinPasses?: number
  // Clip each region to a circle centered on its cluster centroid, so its outer
  // rim is a clean circular arc while shared borders with neighbors stay the
  // (straight) Voronoi chord where the two circles overlap. Intended for the
  // radial layout, where clusters are already disc-shaped — gives a tidy
  // "bubbles" look instead of an organic node-hugging blob.
  circular?: boolean
  // Region-circle radius as a multiple of the distance from the centroid to its
  // furthest member, so the circle clears every node with a little breathing room.
  circleMargin?: number
}

const TAU = Math.PI * 2

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by)
}

// Signed area test: > 0 when P is left of the directed line A->B. With a CCW
// clip polygon, "inside" is left of every edge.
function isLeft(a: Pt, b: Pt, px: number, py: number): number {
  return (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])
}

function intersect(a: Pt, b: Pt, p: Pt, q: Pt): Pt {
  const a1 = b[1] - a[1]
  const b1 = a[0] - b[0]
  const c1 = a1 * a[0] + b1 * a[1]
  const a2 = q[1] - p[1]
  const b2 = p[0] - q[0]
  const c2 = a2 * p[0] + b2 * p[1]
  const det = a1 * b2 - a2 * b1
  if (Math.abs(det) < 1e-9) return q
  return [(b2 * c1 - b1 * c2) / det, (a1 * c2 - a2 * c1) / det]
}

// Sutherland–Hodgman clip of a (convex) subject polygon against a convex clip
// polygon. Used to round each Voronoi cell's far edges against an n-gon centered
// on the node, so the territory hugs the nodes instead of filling empty space.
function clipConvex(subject: Pt[], clip: Pt[]): Pt[] {
  let output = subject
  for (let i = 0; i < clip.length && output.length > 0; i++) {
    const a = clip[i]
    const b = clip[(i + 1) % clip.length]
    const input = output
    output = []
    for (let j = 0; j < input.length; j++) {
      const p = input[j]
      const q = input[(j + 1) % input.length]
      const pIn = isLeft(a, b, p[0], p[1]) >= 0
      const qIn = isLeft(a, b, q[0], q[1]) >= 0
      if (pIn) output.push(p)
      if (pIn !== qIn) output.push(intersect(a, b, p, q))
    }
  }
  return output
}

// A regular n-gon (CCW) around a center — the rounding mask for one cell.
function nGon(cx: number, cy: number, r: number, n: number): Pt[] {
  const out: Pt[] = []
  for (let k = 0; k < n; k++) {
    const a = (TAU * k) / n
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)])
  }
  return out
}

const lerp = (a: Pt, b: Pt, t: number): Pt => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
]

// Quantized vertex key so coincident points (shared circumcenters across cells)
// match despite float noise.
const vkey = (p: Pt) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`

function signedArea(loop: Pt[]): number {
  let a = 0
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i]
    const q = loop[(i + 1) % loop.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

// Remove coincident consecutive vertices and zero-width spurs (a vertex whose two
// neighbors are the same point — the loop walked out an edge and straight back).
function despur(loop: Pt[]): Pt[] {
  let pts: Pt[] = []
  for (const p of loop) {
    const prev = pts[pts.length - 1]
    if (!prev || vkey(prev) !== vkey(p)) pts.push(p)
  }
  if (pts.length > 1 && vkey(pts[0]) === vkey(pts[pts.length - 1])) pts.pop()
  let changed = true
  while (changed && pts.length >= 3) {
    changed = false
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[(i - 1 + pts.length) % pts.length]
      const cur = pts[i]
      const next = pts[(i + 1) % pts.length]
      // Exact out-and-back spur: neighbors coincide.
      if (vkey(prev) === vkey(next)) {
        const drop = new Set([i, (i + 1) % pts.length])
        pts = pts.filter((_, j) => !drop.has(j))
        changed = true
        break
      }
      // Needle: a thin spike/neck where the detour out to this vertex and back
      // dwarfs the direct prev→next step. Snip the tip.
      const lu = dist(prev[0], prev[1], cur[0], cur[1])
      const lv = dist(cur[0], cur[1], next[0], next[1])
      const ln = dist(prev[0], prev[1], next[0], next[1])
      if (ln > 1e-6 && (lu + lv) / ln > 2.5) {
        pts.splice(i, 1)
        changed = true
        break
      }
    }
  }
  return pts
}

// One Chaikin corner-cutting pass on a CLOSED loop: every corner is replaced by
// two points at 1/4 and 3/4 of its edges, rounding the silhouette. Run a couple
// passes for a soft, organic outline.
function chaikinClosed(loop: Pt[]): Pt[] {
  const m = loop.length
  if (m < 3) return loop
  const out: Pt[] = []
  for (let i = 0; i < m; i++) {
    const v = loop[i]
    const w = loop[(i + 1) % m]
    out.push(lerp(v, w, 0.25), lerp(v, w, 0.75))
  }
  return out
}

// Merge a region's clipped Voronoi cells into outline loop(s) by boundary
// tracing: an edge shared by two same-region cells (it appears once in each
// direction) is interior and dropped; the surviving directed edges chain
// head-to-tail into closed loops. Filling those loops paints the whole region as
// one seamless blob — no gaps at the junctions where cells meet.
function traceLoops(cells: Pt[][]): Pt[][] {
  const dirKey = (a: Pt, b: Pt) => `${vkey(a)}>${vkey(b)}`
  const present = new Set<string>()
  const edges: { a: Pt; b: Pt }[] = []
  for (const cell of cells) {
    for (let i = 0; i < cell.length; i++) {
      const a = cell[i]
      const b = cell[(i + 1) % cell.length]
      edges.push({ a, b })
      present.add(dirKey(a, b))
    }
  }
  const byStart = new Map<string, { a: Pt; b: Pt }[]>()
  for (const e of edges) {
    // Boundary edge: its reverse isn't present (no same-region neighbor across).
    if (present.has(dirKey(e.b, e.a))) continue
    const k = vkey(e.a)
    const list = byStart.get(k)
    if (list) list.push(e)
    else byStart.set(k, [e])
  }
  const used = new Set<{ a: Pt; b: Pt }>()
  const loops: Pt[][] = []
  for (const [, list] of byStart) {
    for (const seed of list) {
      if (used.has(seed)) continue
      const loop: Pt[] = []
      let e: { a: Pt; b: Pt } | undefined = seed
      let guard = 0
      while (e && !used.has(e) && guard++ < 200000) {
        used.add(e)
        loop.push(e.a)
        const cands = byStart.get(vkey(e.b))
        e = cands?.find((c) => !used.has(c))
      }
      if (loop.length >= 3) loops.push(loop)
    }
  }
  return loops
}

// Default Chaikin passes to round the blobs. Two reads as soft/organic without
// washing out the cluster's silhouette; callers can ask for more (radial mode) for
// rounder, curvier territories.
const CHAIKIN_PASSES = 2

export function buildTerritory(input: TerritoryInput): Territory | null {
  const { points } = input
  const n = points.length
  if (n < 3) return null
  const smoothing = Math.max(6, Math.round(input.smoothing ?? 12))
  const reach = input.reach ?? 1.7
  const chaikinPasses = Math.max(
    1,
    Math.round(input.chaikinPasses ?? CHAIKIN_PASSES)
  )
  const circular = input.circular ?? false
  const circleMargin = input.circleMargin ?? 1.15

  const coords: [number, number][] = points.map((p) => [p.x, p.y])
  const regions = points.map((p) => p.region)

  const delaunay = Delaunay.from(coords)

  // Generous bbox so finite cells are well-defined before we hug them inward.
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of coords) {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const pad = Math.max(maxX - minX, maxY - minY) * 0.5 + 1
  const voronoi = delaunay.voronoi([
    minX - pad,
    minY - pad,
    maxX + pad,
    maxY + pad,
  ])

  // Local spacing per node = mean distance to its Delaunay neighbors. The cell's
  // hug radius scales with this, so dense and sparse clusters both hug well and
  // internal shared borders (which sit between neighbors) are never clipped.
  const spacings = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let count = 0
    for (const j of delaunay.neighbors(i)) {
      sum += dist(coords[i][0], coords[i][1], coords[j][0], coords[j][1])
      count++
    }
    spacings[i] = count > 0 ? sum / count : pad
  }
  // Cap the hug radius at a multiple of the median spacing so a few far-flung
  // outliers in a sparse cluster don't balloon its territory across the canvas.
  const sortedSpacing = [...spacings].sort((a, b) => a - b)
  const medianSpacing = sortedSpacing[sortedSpacing.length >> 1] || 1
  const maxRadius = medianSpacing * reach * 1.5
  const radii = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    radii[i] = Math.min(spacings[i] * reach, maxRadius)
  }

  // Optional per-region clip circle (centroid + radius covering every member).
  // Clipping each of a region's cells to this shared circle makes the region's
  // outer rim a single circular arc, while the Voronoi boundary with a neighbor
  // still flattens the side they share — circular "bubbles" that meet on a chord.
  // High side count so the polygon reads as a true circle even before Chaikin.
  const CIRCLE_SIDES = 72
  const regionCircle = new Map<number, Pt[]>()
  // Centroid + radius kept around so territory hover works across the full circle
  // (which reaches a touch past the node cloud), not just within each node's hug.
  const circleCenter = new Map<number, Pt>()
  const circleRadius = new Map<number, number>()
  if (circular) {
    const sums = new Map<number, { x: number; y: number; count: number }>()
    for (let i = 0; i < n; i++) {
      const s = sums.get(regions[i])
      if (s) {
        s.x += coords[i][0]
        s.y += coords[i][1]
        s.count++
      } else
        sums.set(regions[i], { x: coords[i][0], y: coords[i][1], count: 1 })
    }
    for (const [region, s] of sums)
      circleCenter.set(region, [s.x / s.count, s.y / s.count])
    const maxDist = new Map<number, number>()
    for (let i = 0; i < n; i++) {
      const c = circleCenter.get(regions[i])!
      const d = dist(coords[i][0], coords[i][1], c[0], c[1])
      if (d > (maxDist.get(regions[i]) ?? 0)) maxDist.set(regions[i], d)
    }
    for (const [region, c] of circleCenter) {
      // Cover the furthest member (so no node escapes its circle) plus margin;
      // floor at a couple median-spacings so a 3-node cluster still reads round.
      const r = Math.max(
        (maxDist.get(region) ?? 0) * circleMargin,
        medianSpacing * 2
      )
      circleRadius.set(region, r)
      regionCircle.set(region, nGon(c[0], c[1], r, CIRCLE_SIDES))
    }
  }

  // --- Per-region blobs -------------------------------------------------------
  // Clip each Voronoi cell to a circle around its node (so the territory hugs the
  // node cloud instead of filling empty space), then merge same-region cells into
  // one outline by boundary tracing and round it with Chaikin. Same-region cells
  // tile exactly, so the trace yields a seamless blob; the shared border between
  // two regions is traced (identically) by both, so neighbors stay glued.
  //
  // In `circular` mode we clip ONLY to the region circle (not the per-node hug):
  // the region's Voronoi cells already tile its whole territory with no gaps, so
  // letting them run out to the shared circle fills it edge-to-edge into a solid
  // disc with a clean arc rim. Adding the per-node hug here would pull hull cells
  // short of the circle and scallop the rim back into gaps — exactly the artifact
  // we're avoiding. The neighbor-facing side is still bounded by the Voronoi
  // border, so adjacent circles meet flat on their shared chord.
  const clippedByRegion = new Map<number, Pt[][]>()
  for (let i = 0; i < n; i++) {
    const raw = voronoi.cellPolygon(i) as Pt[] | null
    if (!raw || raw.length < 4) continue
    // cellPolygon returns a closed ring; drop the duplicate last vertex.
    const ring = raw.slice(0, raw.length - 1)
    const mask = circular
      ? regionCircle.get(regions[i])
      : nGon(coords[i][0], coords[i][1], radii[i], smoothing)
    if (!mask) continue
    const clipped = clipConvex(ring, mask)
    if (clipped.length < 3) continue
    const bucket = clippedByRegion.get(regions[i])
    if (bucket) bucket.push(clipped)
    else clippedByRegion.set(regions[i], [clipped])
  }

  const fills = new Map<number, Pt[][]>()
  const strokeLoops: Pt[][] = []
  // Drop loops smaller than a fraction of the median cell so stray slivers don't
  // render as tiny specks or spurs.
  const minLoopArea = medianSpacing * medianSpacing * 0.25
  for (const [region, cells] of clippedByRegion) {
    const loops: Pt[][] = []
    for (const raw of traceLoops(cells)) {
      let loop = despur(raw)
      if (loop.length < 3 || Math.abs(signedArea(loop)) < minLoopArea) continue
      for (let pass = 0; pass < chaikinPasses; pass++)
        loop = chaikinClosed(loop)
      loops.push(loop)
      strokeLoops.push(loop)
    }
    if (loops.length > 0) fills.set(region, loops)
  }

  // --- Outer-rim label anchors ------------------------------------------------
  // Push each region's label to the member furthest from the overall center,
  // then a little further outward, so labels ring the outside of the map.
  let gx = 0
  let gy = 0
  for (const [x, y] of coords) {
    gx += x
    gy += y
  }
  gx /= n
  gy /= n
  const byRegion = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    const list = byRegion.get(regions[i])
    if (list) list.push(i)
    else byRegion.set(regions[i], [i])
  }
  const labelAnchors = new Map<number, Pt>()
  for (const [region, idxs] of byRegion) {
    let crx = 0
    let cry = 0
    for (const i of idxs) {
      crx += coords[i][0]
      cry += coords[i][1]
    }
    crx /= idxs.length
    cry /= idxs.length
    let dx = crx - gx
    let dy = cry - gy
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) {
      const a = (TAU * region) / Math.max(1, byRegion.size)
      dx = Math.cos(a)
      dy = Math.sin(a)
    } else {
      dx /= len
      dy /= len
    }
    // Member furthest along the outward direction.
    let best = idxs[0]
    let bestDot = -Infinity
    for (const i of idxs) {
      const d = (coords[i][0] - gx) * dx + (coords[i][1] - gy) * dy
      if (d > bestDot) {
        bestDot = d
        best = i
      }
    }
    labelAnchors.set(region, [
      coords[best][0] + dx * radii[best] * 1.3,
      coords[best][1] + dy * radii[best] * 1.3,
    ])
  }

  const regionAt = (x: number, y: number): number | undefined => {
    const i = delaunay.find(x, y)
    if (i < 0) return undefined
    const region = regions[i]
    if (dist(x, y, coords[i][0], coords[i][1]) <= radii[i]) return region
    // Circular mode: the territory reaches out to the region circle, so accept a
    // point that's within the nearest node's region circle even past its hug.
    if (circular) {
      const c = circleCenter.get(region)
      const r = circleRadius.get(region)
      if (c && r && dist(x, y, c[0], c[1]) <= r) return region
    }
    return undefined
  }

  return { fills, strokeLoops, labelAnchors, regionAt }
}
