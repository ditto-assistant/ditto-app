import type { RecipeRehearsal, RehearsalHeld } from "@/api/recipeRehearsals"
import {
  type InputParam,
  RecipeSynthesisSchema,
  type RecipeWriteSpec,
} from "@/api/recipes"
import { toolAbility } from "@/components/recipes/stepDescription"
import { msg, type TranslateFn } from "@/i18n"
import { synthesisToWorkflowDraft, type WorkflowDraft } from "./workflowDraft"

/**
 * What decides how a draft behaves, as a string: two drafts with the same key
 * would run the same way. The name and the schedule are left out, so renaming
 * a workflow doesn't make its last try out of date.
 */
export function rehearsalKey(spec: RecipeWriteSpec): string {
  return JSON.stringify({
    steps: spec.steps.map((s) => ({
      kind: s.kind,
      goal: s.goal ?? "",
      script: s.script ?? "",
      allowedTools: s.allowedTools ?? [],
      autoApproveTools: s.autoApproveTools ?? [],
      inputMapping: s.inputMapping ?? null,
      outputKey: s.outputKey ?? "",
      condition: s.condition ?? null,
      control: s.control ?? null,
      onError: s.onError ?? "stop",
    })),
    edges: spec.edges ?? [],
    inputs: (spec.inputSchema ?? []).map((p) => [p.name, p.type, p.default]),
  })
}

/** The usual values, as a run started now would get them. */
export function defaultInputs(
  params: readonly InputParam[] = []
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const p of params)
    if (p.default !== undefined && p.default !== null && p.default !== "")
      out[p.name] = p.default
  return out
}

/** A required input with no usual value: a try would stop on it. */
export function missingUsualValues(
  params: readonly InputParam[] = []
): InputParam[] {
  const usual = defaultInputs(params)
  return params.filter((p) => p.required && !(p.name in usual))
}

/** A try that settled short of what the workflow is for. */
export const fellShort = (r: Pick<RecipeRehearsal, "status">): boolean =>
  r.status === "partial" || r.status === "failed"

/** "A", "A and B", "A, B and C". */
function andList(items: string[], t: TranslateFn): string {
  const unique = [...new Set(items.filter(Boolean))]
  if (unique.length <= 1) return unique[0] ?? ""
  return t(msg("{{first}} and {{last}}"), {
    first: unique.slice(0, -1).join(", "),
    last: unique[unique.length - 1],
  })
}

/**
 * What the try held back, as one sentence: "Didn't actually post to Slack
 * while trying." Empty when nothing was held.
 */
export function heldSentence(
  held: readonly RehearsalHeld[],
  t: TranslateFn
): string {
  const abilities = andList(
    held.map((h) => toolAbility(h.tool, t)),
    t
  )
  if (!abilities) return ""
  return t(msg("Didn't actually {{abilities}} while trying."), { abilities })
}

/**
 * The repaired draft as the editor takes it, or null when the backend sent
 * nothing usable. It goes through the same shaping as any drafted workflow.
 */
export function repairedDraft(
  repaired: unknown,
  fallbackName: string
): WorkflowDraft | null {
  if (!repaired || typeof repaired !== "object") return null
  let plain: Record<string, unknown>
  try {
    // Plain data only: whatever the answer was built from, nothing of it
    // stays linked to it.
    plain = JSON.parse(JSON.stringify(repaired)) as Record<string, unknown>
  } catch {
    return null
  }
  const parsed = RecipeSynthesisSchema.safeParse({ ...plain, issues: null })
  if (!parsed.success || parsed.data.steps.length === 0) return null
  return synthesisToWorkflowDraft(parsed.data, fallbackName)
}

/** What a step does, for telling whether a repair changed it. */
interface ComparableStep {
  type?: string
  kind?: string
  name?: string
  goal?: string
  script?: string
  allowedTools?: string[]
}

const stepSignature = (s: ComparableStep) =>
  JSON.stringify([
    s.type ?? s.kind ?? "",
    (s.name ?? "").trim(),
    (s.goal ?? "").trim(),
    (s.script ?? "").trim(),
    [...(s.allowedTools ?? [])].sort(),
  ])

/**
 * The positions (0-based) of the steps a repair added or changed. A step the
 * repair left exactly as it was is not marked.
 */
export function changedStepIndexes(
  before: readonly ComparableStep[],
  after: readonly ComparableStep[]
): number[] {
  const out: number[] = []
  after.forEach((step, i) => {
    const prior = before[i]
    if (!prior || stepSignature(prior) !== stepSignature(step)) out.push(i)
  })
  return out
}
