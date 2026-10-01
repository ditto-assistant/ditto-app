import type { RecipeRehearsal, RehearsalHeld } from "@/api/recipeRehearsals"
import {
  type InputParam,
  RecipeSynthesisSchema,
  type RecipeWriteSpec,
} from "@/api/recipes"
import {
  scriptToolCalls,
  toolAbility,
} from "@/components/recipes/stepDescription"
import { msg, type TranslateFn } from "@/i18n"
import { synthesisToWorkflowDraft, type WorkflowDraft } from "./workflowDraft"
import { humanizeInputName, parseDefault } from "./workflowInputs"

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

/** What people call an input: its label, else its name in plain words. */
export const inputLabel = (p: Pick<InputParam, "name" | "label">): string =>
  p.label?.trim() || humanizeInputName(p.name)

/**
 * The values a try runs with: the usual values, plus what the person typed
 * for this try only (a needed input with no usual value). Returns the inputs
 * still missing instead when one is empty or doesn't fit its kind; the typed
 * values are never written to the workflow.
 */
export function tryInputs(
  params: readonly InputParam[] = [],
  typed: Readonly<Record<string, string>> = {}
):
  | { ok: true; inputs: Record<string, unknown> }
  | { ok: false; missing: InputParam[] } {
  const inputs = defaultInputs(params)
  const missing: InputParam[] = []
  for (const p of missingUsualValues(params)) {
    const parsed = parseDefault(p.type, typed[p.name] ?? "")
    if (parsed.ok && parsed.value !== undefined) inputs[p.name] = parsed.value
    else missing.push(p)
  }
  return missing.length ? { ok: false, missing } : { ok: true, inputs }
}

/** A try that settled short of what the workflow is for. */
export const fellShort = (r: Pick<RecipeRehearsal, "status">): boolean =>
  r.status === "partial" || r.status === "failed"

/** "A", "A and B", "A, B and C". */
export function andList(items: string[], t: TranslateFn): string {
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

/** A step as either editor holds it, for reading what it may use. */
interface AuthorityStep {
  type?: string
  kind?: string
  name?: string
  goal?: string
  script?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
}

const isAIStep = (s: AuthorityStep) => (s.type ?? s.kind) === "agentic"
const stepTools = (s: AuthorityStep): string[] => [
  ...(s.allowedTools ?? []),
  ...(s.script ? scriptToolCalls(s.script) : []),
]

/**
 * Whether a fix would let the workflow do more than the draft the person has
 * read: a tool no step had, an approval no step had, or an AI step free to
 * pick any tool where there was none. The backend refuses such a revision
 * before it ever tries it (§11.2, `WidensAuthority`); this is the same rule
 * on the client, so a fix that widens is never offered whatever arrives.
 */
export function repairWidensAuthority(
  before: readonly AuthorityStep[],
  after: readonly AuthorityStep[]
): boolean {
  const tools = new Set(before.flatMap(stepTools))
  const approvals = new Set(before.flatMap((s) => s.autoApproveTools ?? []))
  const hadOpenStep = before.some(
    (s) => isAIStep(s) && !(s.allowedTools ?? []).length
  )
  return after.some(
    (s) =>
      stepTools(s).some((tool) => !tools.has(tool)) ||
      (s.autoApproveTools ?? []).some((tool) => !approvals.has(tool)) ||
      (isAIStep(s) && !(s.allowedTools ?? []).length && !hadOpenStep)
  )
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

/** At most this many "what changes" lines; the rest are counted. */
const CHANGE_LINES = 4

/**
 * What a fix would change, one short line per step, for the person to read
 * before they take it: "Step 1 becomes an AI step: Find merged pull requests
 * and read their notes".
 */
export function repairChanges(
  before: readonly ComparableStep[],
  after: readonly ComparableStep[],
  t: TranslateFn
): string[] {
  const kindOf = (s: ComparableStep) => s.type ?? s.kind ?? ""
  const lines = changedStepIndexes(before, after).map((i) => {
    const step = after[i]
    const prior = before[i]
    const n = i + 1
    const name = (step.name ?? "").trim()
    if (!prior)
      return name
        ? t(msg("Adds step {{n}}: {{name}}"), { n, name })
        : t(msg("Adds step {{n}}"), { n })
    if (kindOf(prior) !== kindOf(step)) {
      if (kindOf(step) === "agentic")
        return name
          ? t(msg("Step {{n}} becomes an AI step: {{name}}"), { n, name })
          : t(msg("Step {{n}} becomes an AI step"), { n })
      if (kindOf(step) === "script")
        return t(msg("Step {{n}} becomes a code step"), { n })
    }
    return name && name !== (prior.name ?? "").trim()
      ? t(msg("Step {{n}} is rewritten: {{name}}"), { n, name })
      : t(msg("Step {{n}} is rewritten"), { n })
  })
  if (after.length < before.length)
    lines.push(
      before.length - after.length === 1
        ? t(msg("Removes the last step"))
        : t(msg("Removes the last {{count}} steps"), {
            count: before.length - after.length,
          })
    )
  if (lines.length <= CHANGE_LINES) return lines
  return [
    ...lines.slice(0, CHANGE_LINES - 1),
    t(msg("And {{count}} more changes"), {
      count: lines.length - (CHANGE_LINES - 1),
    }),
  ]
}
