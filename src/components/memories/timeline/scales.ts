// Minimal chart primitives for the Memories timeline.
//
// This repo has no charting library and no d3-scale (only d3-delaunay, for the
// Atlas territory polygons), so these are the house helpers. Kept small,
// framework-free and dependency-free on purpose — every chart on the Timeline
// tab shares one x scale, so the maths lives in exactly one place.

/** Linear map from a [d0, d1] domain onto an [r0, r1] pixel range. */
export function linearScale(
  d0: number,
  d1: number,
  r0: number,
  r1: number
): (v: number) => number {
  const span = d1 - d0
  // A degenerate domain (one month of data) would divide by zero; park
  // everything at the range midpoint rather than emitting NaN into path data.
  if (span === 0) return () => (r0 + r1) / 2
  return (v) => r0 + ((v - d0) / span) * (r1 - r0)
}

/** Largest value in a list, floored at 1 so a ratio never divides by zero. */
export function maxOrOne(values: readonly number[]): number {
  let m = 1
  for (const v of values) if (v > m) m = v
  return m
}

/**
 * Format a "YYYY-MM" bucket label for an axis tick.
 *
 * Built from the string rather than a Date so the label can never shift a month
 * under the viewer's local timezone — the backend already bucketed these in the
 * graph owner's zone, and re-interpreting them locally would undo that.
 */
export function formatMonth(month: string, withYear = true): string {
  const [y, m] = month.split("-")
  const names = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ]
  const name = names[Number(m) - 1] ?? m
  return withYear ? `${name} ’${y.slice(2)}` : name
}

/**
 * Pick evenly spaced tick indices across a month axis, capped at `maxTicks`.
 * Always includes the first month, and the last when it doesn't collide.
 */
export function monthTicks(count: number, maxTicks = 6): number[] {
  if (count <= 0) return []
  if (count <= maxTicks) return Array.from({ length: count }, (_, i) => i)
  const step = Math.ceil(count / maxTicks)
  const ticks: number[] = []
  for (let i = 0; i < count; i += step) ticks.push(i)
  const last = count - 1
  if (ticks[ticks.length - 1] !== last && last - ticks[ticks.length - 1] > 1) {
    ticks.push(last)
  }
  return ticks
}

export type Point = [number, number]

/**
 * Catmull-Rom → cubic bezier, for the river bands and density ridges.
 *
 * Smoothing matters here beyond looks: a monthly series drawn with straight
 * segments reads as a sawtooth that implies precision the monthly buckets don't
 * have. The curve is interpolating (it passes through every point), so it never
 * invents a peak that isn't in the data.
 */
export function smoothPath(points: readonly Point[]): string {
  if (points.length === 0) return ""
  if (points.length === 1) return `M${points[0][0]},${points[0][1]}`
  let d = `M${round(points[0][0])},${round(points[0][1])}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i === 0 ? 0 : i - 1]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(i + 2, points.length - 1)]
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += `C${round(c1x)},${round(c1y)} ${round(c2x)},${round(c2y)} ${round(p2[0])},${round(p2[1])}`
  }
  return d
}

/**
 * A closed ribbon between two smoothed edges — the shape of one streamgraph band.
 * `bottom` is traced in reverse, so the two edges join into a single fillable
 * outline rather than two overlapping strokes.
 */
export function bandPath(
  top: readonly Point[],
  bottom: readonly Point[]
): string {
  if (top.length === 0 || bottom.length === 0) return ""
  const back = smoothPath([...bottom].reverse())
  // Drop the reversed edge's leading "M" so it continues the same subpath.
  return `${smoothPath(top)}L${back.slice(1)}Z`
}

/** Close a smoothed top edge down to a baseline, producing a fillable area. */
export function areaPath(points: readonly Point[], baseline: number): string {
  if (points.length === 0) return ""
  const top = smoothPath(points)
  const lastX = round(points[points.length - 1][0])
  const firstX = round(points[0][0])
  return `${top}L${lastX},${round(baseline)}L${firstX},${round(baseline)}Z`
}

// Two decimals is well below a device pixel at these sizes and keeps the path
// strings (which land in the DOM) meaningfully shorter.
function round(v: number): number {
  return Math.round(v * 100) / 100
}

/**
 * Split a lane's sparse buckets into runs of CONSECUTIVE months.
 *
 * This is what makes dormancy visible. A subject drawn as one first→last capsule
 * looks continuously active even when it went quiet for a year — which is
 * precisely the flaw the lifeline view exists to fix. Each returned run is a
 * contiguous stretch, so the gaps between them are real gaps.
 */
export function activityRuns(
  buckets: readonly { m: number; n: number }[]
): { m: number; n: number }[][] {
  if (buckets.length === 0) return []
  const sorted = [...buckets].sort((a, b) => a.m - b.m)
  const runs: { m: number; n: number }[][] = []
  let current: { m: number; n: number }[] = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].m === sorted[i - 1].m + 1) current.push(sorted[i])
    else {
      runs.push(current)
      current = [sorted[i]]
    }
  }
  runs.push(current)
  return runs
}
