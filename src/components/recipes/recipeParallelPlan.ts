import type { EdgeKind } from "@/api/recipes"
import { msg, type useT } from "@/i18n"
import { routesExclusively } from "./recipeBranch"
import { canReach } from "./recipeCanvasLayout"

type TranslateFn = ReturnType<typeof useT>

interface ParallelEdge {
  from: string
  to: string
  kind: EdgeKind
}

export type ParallelPlan<E extends ParallelEdge> =
  | {
      ok: true
      edges: E[]
      // Steps `to` used to wait for and no longer does.
      freedFrom: string[]
      // Steps after `from` that `to` now runs beside.
      alongside: string[]
    }
  | {
      ok: false
      // never: a connection of this kind can't exist here (it would close a
      // cycle, or `from` picks a single path).
      // alone: nothing after `from` could run at the same time as `to`.
      // conditional: it would cut a condition or a loop somebody drew.
      reason: "never" | "alone" | "conditional"
    }

// A condition on `step`, or on a way on from it, that checks what `producer`
// returns.
export interface ConditionRead {
  step: string
  producer: string
}

// The first condition whose answer would no longer be ready when it is checked.
export const brokenRead = (
  before: ParallelEdge[],
  after: ParallelEdge[],
  reads: ConditionRead[]
): ConditionRead | undefined =>
  reads.find(
    (r) =>
      canReach(before, r.producer, r.step) &&
      !canReach(after, r.producer, r.step)
  )

// Whether a step runs again when a loop does.
export const inLoop = (edges: ParallelEdge[], key: string): boolean =>
  edges.some(
    (e) =>
      e.kind === "loop_back" &&
      canReach(edges, e.to, key) &&
      canReach(edges, key, e.from)
  )

/**
 * planParallel works out how to make `to` start right after `from`, at the same
 * time as the other steps that follow `from`.
 *
 * A run waits for every connection into a step, whatever its kind, so a
 * "parallel" connection alone changes nothing while `to` also follows one of
 * those other steps. Those connections are cut, and the step each came from
 * goes on to whatever follows `to` instead, so the paths still join there.
 * Connections from elsewhere, and the ones after `to`, stay.
 *
 * `edges` are the explicit edges (a linear workflow's chain written out).
 */
export function planParallel<E extends ParallelEdge>(
  edges: E[],
  from: string,
  to: string,
  kindOf: (key: string) => string | undefined,
  makeEdge: (from: string, to: string, kind: EdgeKind) => E,
  reads: ConditionRead[] = []
): ParallelPlan<E> {
  const picksOne = (key: string) => routesExclusively(kindOf(key) ?? "")
  // The new connection replaces a direct one between the two steps.
  const rest = edges.filter((e) => !(e.from === from && e.to === to))
  const forward = (e: E) => e.kind !== "loop_back"
  if (picksOne(from) || canReach(rest, to, from))
    return { ok: false, reason: "never" }

  const alongside = rest
    .filter((e) => e.from === from && forward(e) && !canReach(rest, to, e.to))
    .map((e) => e.to)
  if (alongside.length === 0) return { ok: false, reason: "alone" }

  const cut = rest.filter(
    (e) => e.to === to && forward(e) && canReach(rest, from, e.from)
  )
  const freedFrom = cut.map((e) => e.from)
  const after = rest.filter((e) => e.from === to && forward(e))

  if (cut.length > 0) {
    if (
      picksOne(to) ||
      [...cut, ...after].some((e) => e.kind === "branch") ||
      freedFrom.some(picksOne) ||
      [from, to, ...freedFrom].some((key) => inLoop(rest, key))
    )
      return { ok: false, reason: "conditional" }
  }

  const next = rest
    .filter((e) => !cut.includes(e))
    .map((e) =>
      e.from === from && e.kind === "seq" && alongside.includes(e.to)
        ? { ...e, kind: "parallel" as const }
        : e
    )
  next.push(makeEdge(from, to, "parallel"))
  for (const key of freedFrom) {
    // One that leads to another freed step joins through that one.
    if (freedFrom.some((k) => k !== key && canReach(next, key, k))) continue
    for (const { to: join } of after)
      if (!canReach(next, key, join)) next.push(makeEdge(key, join, "seq"))
  }
  if (brokenRead(edges, next, reads))
    return { ok: false, reason: "conditional" }
  return { ok: true, edges: next, freedFrom, alongside }
}

function nameList(names: string[]): string {
  try {
    return new Intl.ListFormat(undefined, {
      style: "long",
      type: "conjunction",
    }).format(names)
  } catch {
    return names.join(", ")
  }
}

export const tiedNote = (to: string, t: TranslateFn): string =>
  t(
    msg(
      "{{to}} is tied to a condition or a loop. Change its connections first."
    ),
    { to }
  )

// What choosing Parallel does, or why it can't be chosen.
export function parallelNote<E extends ParallelEdge>(
  plan: ParallelPlan<E>,
  from: string,
  to: string,
  nameOf: (key: string) => string,
  t: TranslateFn
): string {
  const names = { from: nameOf(from), to: nameOf(to) }
  if (!plan.ok) {
    if (plan.reason === "alone")
      return t(
        msg("No other step after {{from}} can run at the same time."),
        names
      )
    if (plan.reason === "conditional") return tiedNote(names.to, t)
    return ""
  }
  return plan.freedFrom.length > 0
    ? t(
        msg(
          "{{to}} starts right after {{from}}, without waiting for {{others}}."
        ),
        { ...names, others: nameList(plan.freedFrom.map(nameOf)) }
      )
    : t(
        msg(
          "{{to}} starts right after {{from}}, at the same time as {{others}}."
        ),
        { ...names, others: nameList(plan.alongside.map(nameOf)) }
      )
}
