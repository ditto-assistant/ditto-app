// Fitting the memory map into the part of the stage a person can actually see.
//
// Sigma's own "reset" frames node centers inside a uniform `stagePadding`. That
// ignores everything the map draws past a node center (dot radius, the region
// territory blobs, the floating region names) and the controls that float over
// the stage (the All/Similar/Shared bar on top, the legend at the bottom; the
// narrow zoom column is left out so a phone keeps its height). On a phone the result opened too zoomed in, with the top of a
// cluster under the filter bar (DITTO-3827).

export interface FitPoint {
  /** Viewport pixels at the reference camera. */
  x: number
  y: number
  /** Pixels the drawn item extends past (x, y) on each side, at any zoom. */
  rx: number
  ry: number
}

export interface FitInsets {
  top: number
  right: number
  bottom: number
  left: number
}

export interface FitResult {
  /** Zoom factor relative to the reference camera (2 = twice as large). */
  scale: number
  /** Viewport point (at the reference camera) to move to `target`. */
  center: { x: number; y: number }
  /** Where `center` should land: the middle of the unobstructed area. */
  target: { x: number; y: number }
}

/**
 * Scale and placement that fit every point (with its pixel extent) inside the
 * viewport minus `insets`. Returns null when there is nothing to fit or no
 * room to fit it in. `maxScale` caps how far a sparse map zooms in.
 */
export function fitToSafeArea(
  points: readonly FitPoint[],
  width: number,
  height: number,
  insets: FitInsets,
  maxScale = 1
): FitResult | null {
  if (points.length === 0 || width <= 0 || height <= 0) return null
  const safeW = width - insets.left - insets.right
  const safeH = height - insets.top - insets.bottom
  if (safeW <= 0 || safeH <= 0) return null

  const pts = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
  if (pts.length === 0) return null

  // At scale s a point is drawn over [s·x − rx, s·x + rx] (likewise for y).
  // The span of all of them must fit the safe area; the span only grows with
  // s, so the largest scale that fits is found by bisection.
  const span = (scale: number, axis: "x" | "y") => {
    let lo = Infinity
    let hi = -Infinity
    for (const p of pts) {
      const v = scale * p[axis]
      const r = axis === "x" ? p.rx : p.ry
      lo = Math.min(lo, v - r)
      hi = Math.max(hi, v + r)
    }
    return { lo, hi }
  }
  const fits = (scale: number) => {
    const x = span(scale, "x")
    const y = span(scale, "y")
    return x.hi - x.lo <= safeW && y.hi - y.lo <= safeH
  }
  let scale = maxScale
  if (!fits(scale)) {
    let lo = 0
    let hi = maxScale
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
    scale = lo
  }
  if (!(scale > 0) || !fits(scale)) return null

  // Center the drawn span (not just the point centers) in the safe area.
  const x = span(scale, "x")
  const y = span(scale, "y")
  return {
    scale,
    center: { x: (x.lo + x.hi) / (2 * scale), y: (y.lo + y.hi) / (2 * scale) },
    target: { x: insets.left + safeW / 2, y: insets.top + safeH / 2 },
  }
}

/**
 * How far the floating controls reach into the stage from its top and bottom
 * edges, in pixels. Bands are capped so a short stage keeps room for the map.
 */
export function overlayInsets(stage: HTMLElement, pad: number): FitInsets {
  const box = stage.getBoundingClientRect()
  let top = 0
  let bottom = 0
  if (box.height > 0) {
    for (const node of stage.querySelectorAll<HTMLElement>(
      "[data-map-overlay='top']"
    )) {
      const r = node.getBoundingClientRect()
      if (r.height > 0) top = Math.max(top, r.bottom - box.top)
    }
    for (const node of stage.querySelectorAll<HTMLElement>(
      "[data-map-overlay='bottom']"
    )) {
      const r = node.getBoundingClientRect()
      if (r.height > 0) bottom = Math.max(bottom, box.bottom - r.top)
    }
  }
  const cap = box.height * 0.3
  return {
    top: Math.min(top, cap) + pad,
    right: pad,
    bottom: Math.min(bottom, cap) + pad,
    left: pad,
  }
}
