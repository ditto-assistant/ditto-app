// Radial-by-cluster layout: arrange each topic region around a large ring, with
// the region's own members packed into a tidy disc via phyllotaxis (sunflower)
// spacing. Research finds ordered/radial layouts make clusters measurably easier
// to perceive than force-directed — especially when communities overlap.
import type Graph from "graphology"

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

// Position nodes by community. `groups` maps community id -> member node ids.
// Communities are placed largest-first, evenly spaced around a ring whose radius
// scales with the number of communities; each member is packed into a disc whose
// radius scales with the community size, highest-degree members nearest center.
export function assignRadialByCluster(
  graph: Graph,
  groups: Map<number, string[]>
): void {
  const communities = [...groups.entries()].sort(
    (a, b) => b[1].length - a[1].length
  )
  const k = communities.length
  if (k === 0) return

  // Ring radius grows with the count of communities so discs don't collide.
  // A tighter factor draws the regions a little closer together (a more compact,
  // map-like whole) while still leaving a clear gap between discs.
  const ringRadius = Math.max(5, k * 1.3)

  communities.forEach(([, ids], i) => {
    const angle = (2 * Math.PI * i) / k
    const cx = k === 1 ? 0 : ringRadius * Math.cos(angle)
    const cy = k === 1 ? 0 : ringRadius * Math.sin(angle)

    // Sort members so the most-connected sit at the disc center.
    const members = [...ids].sort((a, b) => graph.degree(b) - graph.degree(a))
    // Disc radius scales with sqrt(size) for roughly even node density; a small
    // bump keeps the larger node dots from crowding inside a region.
    const discRadius = Math.max(1.5, Math.sqrt(members.length) * 1.05)
    const spacing = discRadius / Math.max(1, Math.sqrt(members.length))

    members.forEach((id, j) => {
      const r = spacing * Math.sqrt(j)
      const theta = j * GOLDEN_ANGLE
      graph.setNodeAttribute(id, "x", cx + r * Math.cos(theta))
      graph.setNodeAttribute(id, "y", cy + r * Math.sin(theta))
    })
  })
}
