export interface Bubble {
  x: number
  y: number
  r: number
}

const GAP = 6
const STEP = 5

/**
 * Lays bubbles out around the middle of a box, biggest first, without overlap.
 * The same counts and box always give the same picture. `counts` are sorted
 * high to low; the result has one bubble per count, or fewer when the box is
 * too small to hold them all.
 */
export function packBubbles(
  counts: readonly number[],
  width: number,
  height: number
): Bubble[] {
  if (!counts.length || width <= 0 || height <= 0) return []
  const max = Math.max(1, counts[0])
  let largest = Math.min(width * 0.23, height * 0.2, 118)
  let placed: Bubble[] = []
  for (let attempt = 0; attempt < 24; attempt++, largest *= 0.96) {
    placed = []
    const smallest = Math.min(34, largest * 0.8)
    for (const count of counts) {
      const r = smallest + (largest - smallest) * Math.sqrt(count / max) ** 1.5
      const spot = closestSpot(placed, r, width, height)
      if (!spot) break
      placed.push(spot)
    }
    if (placed.length === counts.length) break
  }
  return placed
}

function closestSpot(
  placed: readonly Bubble[],
  r: number,
  width: number,
  height: number
): Bubble | undefined {
  let best: Bubble | undefined
  let bestScore = Infinity
  for (let x = r; x <= width - r; x += STEP) {
    for (let y = r; y <= height - r; y += STEP) {
      const score =
        ((x - width / 2) / width) ** 2 + ((y - height / 2) / height) ** 2
      if (score >= bestScore) continue
      if (placed.some((b) => Math.hypot(b.x - x, b.y - y) < b.r + r + GAP))
        continue
      best = { x, y, r }
      bestScore = score
    }
  }
  return best
}
