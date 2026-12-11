import type {
  NodeKind,
  RecipeEdgeSpec,
  RecipeStepSpec,
  RecipeWriteSpec,
  StepCondition,
} from "@/api/recipes"
import type { CanvasEdgeVM, CanvasNodeVM } from "./RecipeCanvas"

/**
 * Maps a RecipeWriteSpec — the shape the in-chat proposal card receives and the
 * Apply button POSTs — straight onto the canvas view models, with no form state
 * in between. RecipeForm has an equivalent mapping over its editable StepForm
 * model; this one exists so a spec can be RENDERED without instantiating the
 * editor, which is what makes a pure read-only graph view in chat cheap.
 *
 * Pure and presentation-only: no signals, no fetching, no mutation.
 */

// stepKey mirrors the backend's correlation rule (recipes.stepKey): an explicit
// key, else the position index. Edges reference these.
export function stepKey(step: RecipeStepSpec, index: number): string {
  return step.key?.trim() || String(index)
}

/**
 * isGraphSpec reports whether a spec is genuinely graph-shaped — i.e. it has
 * edges that are NOT just the implicit top-to-bottom chain. A linear spec reads
 * better as a numbered list than as a canvas, so the card only pays for the
 * canvas when there is real branching, parallelism, or looping to show.
 */
export function isGraphSpec(spec: RecipeWriteSpec): boolean {
  const edges = spec.edges ?? []
  if (edges.length === 0) return false
  // A plain chain — every edge "seq", each step at most one in and one out,
  // one start — reads top to bottom however the model ordered the edges.
  if (edges.some((e) => (e.kind ?? "seq") !== "seq")) return true
  if (edges.length !== spec.steps.length - 1) return true
  const outs = new Map<string, number>()
  const ins = new Map<string, number>()
  for (const e of edges) {
    outs.set(e.from, (outs.get(e.from) ?? 0) + 1)
    ins.set(e.to, (ins.get(e.to) ?? 0) + 1)
  }
  const keys = spec.steps.map(stepKey)
  const starts = keys.filter((k) => !ins.has(k))
  return (
    starts.length !== 1 ||
    [...outs.values(), ...ins.values()].some((n) => n > 1)
  )
}

// conditionLabel renders a condition/guard as a short chip label. Mirrors the
// backend's summary phrasing so the card and the run detail read alike.
const VALUELESS_OPS = new Set(["exists", "not_exists", "truthy", "falsy"])
export function conditionLabel(c: StepCondition | null | undefined): string {
  if (!c?.key?.trim()) return ""
  return VALUELESS_OPS.has(c.op)
    ? `${c.key} ${c.op}`
    : `${c.key} ${c.op} ${c.value ?? ""}`.trim()
}

// nodeSummary is the one-line description on a node card, per kind. Exported so
// a plain-list renderer (the in-chat card's linear fallback) describes control
// nodes the same way the canvas does instead of rendering them blank.
export function nodeSummary(s: RecipeStepSpec): string {
  switch (s.kind) {
    case "agentic":
      return s.goal ?? ""
    case "script": {
      const script = s.script ?? ""
      return script.split("\n").find((l) => l.trim()) ?? script
    }
    case "router":
      return "Routes to the branches wired below"
    case "decision":
      return s.goal ?? ""
    case "fanout":
      return s.control?.subGoal || "Runs a sub-goal over each item"
    case "subrecipe":
      return s.control?.recipeId
        ? `Calls workflow ${s.control.recipeId}`
        : "Calls another workflow"
    default:
      return ""
  }
}

export interface SpecCanvasModel {
  nodes: CanvasNodeVM[]
  edges: CanvasEdgeVM[]
}

/**
 * specToCanvas converts a write spec into the canvas's node/edge view models.
 * Edges whose endpoints don't resolve to a step are dropped rather than drawn
 * dangling — a malformed proposal should render as much of itself as it can
 * instead of blanking the card.
 */
export function specToCanvas(spec: RecipeWriteSpec): SpecCanvasModel {
  const steps = spec.steps ?? []
  const nodes: CanvasNodeVM[] = steps.map((s, i) => ({
    key: stepKey(s, i),
    kind: (s.kind ?? "agentic") as NodeKind,
    name: s.name?.trim() || "Untitled step",
    summary: nodeSummary(s),
    outputKey: s.outputKey?.trim() || undefined,
    ifLabel: conditionLabel(s.condition) || undefined,
    perItem: s.kind === "fanout",
  }))

  const known = new Set(nodes.map((n) => n.key))
  const edges: CanvasEdgeVM[] = (spec.edges ?? [])
    .filter((e: RecipeEdgeSpec) => known.has(e.from) && known.has(e.to))
    .map((e: RecipeEdgeSpec) => ({
      from: e.from,
      to: e.to,
      kind: e.kind ?? "seq",
      guardLabel: conditionLabel(e.guard) || undefined,
      guard: e.guard ?? null,
      maxIterations: e.maxIterations || undefined,
    }))

  return { nodes, edges }
}
