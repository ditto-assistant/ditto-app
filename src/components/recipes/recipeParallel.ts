import type { EdgeKind } from "@/api/recipes"
import { routesExclusively } from "./recipeBranch"
import { brokenRead, type ConditionRead, inLoop } from "./recipeParallelPlan"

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
  if (aPreds.length === 0)
    // Dropped beside the step right after it: side by side is the same either
    // way round, so move that one up instead. Otherwise the target is the
    // entry, with nothing to fork from.
    return bSuccs.includes(targetKey) && bPreds.length > 0
      ? computeParallelRewire(edges, spineKeys, targetKey, draggedKey)
      : null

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

export type SidewaysDrop =
  | { ok: true }
  // never: there is nothing to do here, so the drop isn't offered.
  | { ok: false; reason: "never" }
  // conditional: it would lose or bypass a condition or a loop somebody drew.
  | { ok: false; reason: "conditional"; key: string }

/**
 * checkSidewaysDrop says whether `draggedKey` can go beside `targetKey`.
 * Moving a step rewrites the connections around both steps as plain ones, which
 * can't carry a condition, and a step pulled into or out of a loop would run a
 * different number of times. A condition also can't be checked before the step
 * it reads has run.
 *
 * `edges` are the explicit edges (a linear workflow's chain written out).
 */
export function checkSidewaysDrop(
  edges: RewireEdge[],
  draggedKey: string,
  targetKey: string,
  kindOf: (key: string) => string | undefined,
  reads: ConditionRead[] = []
): SidewaysDrop {
  const after = computeParallelRewire(edges, [], draggedKey, targetKey)
  if (!after) return { ok: false, reason: "never" }
  const forward = edges.filter((e) => e.kind !== "loop_back")
  const tied = (key: string) =>
    inLoop(edges, key) ||
    forward.some(
      (e) =>
        (e.from === key || e.to === key) &&
        (e.kind === "branch" || routesExclusively(kindOf(e.from) ?? ""))
    )
  const key = [draggedKey, targetKey].find(tied)
  if (key) return { ok: false, reason: "conditional", key }
  // A loop needs a step after it, so the last one can't be taken away.
  const looping = forward.find(
    (e) =>
      e.to === draggedKey &&
      inLoop(edges, e.from) &&
      !forward.some((o) => o.from === draggedKey) &&
      !forward.some((o) => o.from === e.from && o.to !== draggedKey)
  )
  if (looping) return { ok: false, reason: "conditional", key: looping.from }
  const broken = brokenRead(edges, after, reads)
  return broken
    ? { ok: false, reason: "conditional", key: broken.producer }
    : { ok: true }
}
