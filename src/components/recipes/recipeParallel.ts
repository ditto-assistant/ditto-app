import type { EdgeKind } from "@/api/recipes"

export interface RewireEdge {
  from: string
  to: string
  kind: EdgeKind
}

/**
 * computeParallelRewire returns the new edge set that makes `draggedKey` a
 * PARALLEL step of `targetKey`'s row: the dragged node forks from the target's
 * forward predecessor(s) and rejoins at its forward successor(s), so both run
 * concurrently and reconverge downstream (the layout then renders them side by
 * side on one row).
 *
 * It also detaches the dragged node from its current forward position, stitching
 * its old predecessors straight to its old successors so nothing is orphaned.
 * loop_back edges are left untouched. Returns null when the move is a no-op:
 * dragging onto itself, or onto the entry node (no predecessor to fork from,
 * which would create a second entry the validator rejects).
 *
 * Pure over a minimal edge shape so it can be unit-tested; the caller maps the
 * result back onto its richer edge form (preserving guards on surviving edges).
 */
export function computeParallelRewire(
  edges: RewireEdge[],
  spineKeys: string[],
  draggedKey: string,
  targetKey: string
): RewireEdge[] | null {
  if (draggedKey === targetKey) return null
  const fwd = (e: RewireEdge) => e.kind !== "loop_back"

  // Materialize the implicit linear spine so parallel wiring is explicit.
  let next: RewireEdge[] = edges.length
    ? edges.map((e) => ({ ...e }))
    : spineKeys.slice(0, -1).map((k, i) => ({
        from: k,
        to: spineKeys[i + 1],
        kind: "seq" as const,
      }))
  const has = (from: string, to: string) =>
    next.some((e) => e.from === from && e.to === to)

  // 1. Detach the dragged node's forward edges.
  const bPreds = next
    .filter((e) => e.to === draggedKey && fwd(e))
    .map((e) => e.from)
  const bSuccs = next
    .filter((e) => e.from === draggedKey && fwd(e))
    .map((e) => e.to)
  next = next.filter(
    (e) => !(fwd(e) && (e.from === draggedKey || e.to === draggedKey))
  )

  // The target's forward predecessors — the fork point the dragged node joins.
  const aPreds = next
    .filter((e) => e.to === targetKey && fwd(e))
    .map((e) => e.from)
  if (aPreds.length === 0) return null // target is the entry — can't fork

  // Re-stitch the dragged node's OLD neighbors so nothing is orphaned — but skip
  // a predecessor that already forks into the parallel group (it reaches those
  // successors through the group), which would otherwise leave a spurious
  // bypass edge when the dragged node was already parallel to the target.
  for (const p of bPreds)
    for (const s of bSuccs)
      if (p !== s && !aPreds.includes(p) && !has(p, s))
        next.push({ from: p, to: s, kind: "seq" })
  const aSuccs = next
    .filter((e) => e.from === targetKey && fwd(e))
    .map((e) => e.to)
  for (const p of aPreds) {
    const shared = next.find(
      (e) => e.from === p && e.to === targetKey && fwd(e)
    )
    if (shared) shared.kind = "parallel"
    if (!has(p, draggedKey))
      next.push({ from: p, to: draggedKey, kind: "parallel" })
  }
  for (const s of aSuccs)
    if (draggedKey !== s && !has(draggedKey, s))
      next.push({ from: draggedKey, to: s, kind: "seq" })

  return next
}
