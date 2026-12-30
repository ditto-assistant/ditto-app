import type { RecipeStepSpec, RecipeWriteSpec } from "@/api/recipes"
import { stepKey } from "@/components/recipes/specCanvas"
import { keptStepLimits, type SimpleSeedStep } from "./simpleStepSpec"

/** What the simple step list makes of a workflow from the graph editor. */
export interface FlattenedGraph {
  steps: SimpleSeedStep[]
  // The list means the same as the graph: nothing below was lost.
  exact: boolean
  // Names of the steps only the graph editor can hold (a router, a fan out).
  dropped: string[]
}

const fitsList = (s: RecipeStepSpec) =>
  s.kind === "agentic" || s.kind === "script" || s.kind === "ask"

/**
 * The steps in the order they run, following every connection that goes
 * forward. Steps no connection puts in order stay as they were listed.
 */
function runOrder(spec: RecipeWriteSpec): RecipeStepSpec[] {
  const left = spec.steps.map((step, i) => ({ step, key: stepKey(step, i) }))
  const forward = (spec.edges ?? []).filter((e) => e.kind !== "loop_back")
  const ordered: RecipeStepSpec[] = []
  while (left.length > 0) {
    const waits = (key: string) =>
      forward.some((e) => e.to === key && left.some((x) => x.key === e.from))
    const next = left.findIndex((x) => !waits(x.key))
    // A circle that is not marked as a loop: take the first one listed.
    ordered.push(left.splice(Math.max(next, 0), 1)[0].step)
  }
  return ordered
}

/** Whether the connections only say "one step after another". */
function isPlainChain(spec: RecipeWriteSpec): boolean {
  const edges = spec.edges ?? []
  if (edges.length === 0) return true
  if (edges.length !== spec.steps.length - 1) return false
  if (edges.some((e) => (e.kind ?? "seq") !== "seq")) return false
  const keys = new Map(spec.steps.map((s, i) => [s, stepKey(s, i)]))
  const order = runOrder(spec).map((s) => keys.get(s))
  return order
    .slice(1)
    .every((key, i) => edges.some((e) => e.from === order[i] && e.to === key))
}

/**
 * The graph editor's workflow as simple steps. A plain chain comes through
 * whole. Branches, loops, parallel steps and control steps have no place in a
 * list: the steps that fit are kept in the order they run, and `exact` is
 * false so the person can be asked first.
 */
export function graphToSimpleSteps(spec: RecipeWriteSpec): FlattenedGraph {
  const ordered = runOrder(spec)
  const kept = ordered.filter(fitsList)
  const dropped = ordered.filter((s) => !fitsList(s)).map((s) => s.name)
  return {
    exact: dropped.length === 0 && isPlainChain(spec),
    dropped,
    steps: kept.map((s, i) => ({
      type: s.kind as SimpleSeedStep["type"],
      control: s.kind === "ask" ? s.control : undefined,
      goal: s.goal,
      script: s.script,
      backendId: s.id,
      // "Step 2" is only the place of a step nobody named; the list numbers
      // those itself, also after one is removed.
      name: !s.id && s.name === `Step ${i + 1}` ? undefined : s.name,
      autoApproveTools: s.autoApproveTools,
      allowedTools: s.allowedTools,
      model: s.model || undefined,
      outputKey: s.outputKey || undefined,
      inputMapping: s.inputMapping,
      outputSchema: s.outputSchema,
      suggestNextSteps: s.suggestNextSteps,
      onError: s.onError,
      condition: s.condition,
      limits: keptStepLimits(s),
    })),
  }
}
