import type { EdgeKind } from "@/api/recipes"
import { canReach } from "./recipeCanvasLayout"

// A router or a decision takes at most one of its branches: they are
// mutually exclusive, never concurrent (backend routesExclusively).
export const routesExclusively = (kind: string): boolean =>
  kind === "router" || kind === "decision"

interface BranchEdge {
  from: string
  to: string
  kind: EdgeKind
}

export interface BranchPlan<E extends BranchEdge> {
  // The router the branch leaves from.
  routerKey: string
  // Whether that router is new and has to be added after `from`.
  isNew: boolean
  // Every edge except the two the caller writes: from -> router (when new)
  // and the branch itself, router -> to.
  edges: E[]
}

/**
 * planBranch works out how to branch from a step that can't pick a path itself.
 * Only routers and decisions choose between paths, so a router goes right after
 * the step and takes over its way forward: what came next is what happens when
 * the condition isn't met. A step that already leads only to a router gets the
 * branch on that one.
 *
 * `edges` are the explicit edges (a linear workflow's chain written out).
 */
export function planBranch<E extends BranchEdge>(
  edges: E[],
  from: string,
  to: string,
  isRouter: (key: string) => boolean,
  newKey: string
): BranchPlan<E> {
  // The new branch replaces a direct connection between the two steps, a loop
  // turned into a branch included.
  const kept = edges.filter((e) => !(e.from === from && e.to === to))
  const next = kept.filter((e) => e.from === from && e.kind !== "loop_back")
  // An older branch drawn straight from this step moves to the router too.
  const branches = next.filter((e) => e.kind === "branch")
  const others = next.filter((e) => e.kind !== "branch")
  const only = others.length === 1 ? others[0] : undefined

  if (
    next.length === 1 &&
    only &&
    isRouter(only.to) &&
    !canReach(kept, to, only.to)
  )
    return {
      routerKey: only.to,
      isNew: false,
      edges: kept.filter((e) => !(e.from === only.to && e.to === to)),
    }

  return {
    routerKey: newKey,
    isNew: true,
    // A step that starts several paths at once keeps them; the router is one
    // more. It could only take one of them as its way on.
    edges: kept.map((e) =>
      e === only
        ? { ...e, from: newKey, kind: "seq" as const }
        : branches.includes(e)
          ? { ...e, from: newKey }
          : e
    ),
  }
}
