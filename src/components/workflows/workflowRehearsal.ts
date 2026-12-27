import { NO_TOOLS } from "@/api/automations"
import { showTechnicalDetails } from "./technicalDetails"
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
import { isTypedInput, typedAnswerFromText } from "./typedInputs"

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
      model: s.model ?? "",
      outputSchema: s.outputSchema ?? null,
      suggestNextSteps: s.suggestNextSteps ?? null,
      timeoutSeconds: s.timeoutSeconds ?? null,
      maxToolCalls: s.maxToolCalls ?? null,
      maxTurns: s.maxTurns ?? null,
      budgetMillicents: s.budgetMillicents ?? null,
    })),
    edges: spec.edges ?? [],
    // `required` decides which usual values a try is started with.
    inputs: (spec.inputSchema ?? []).map((p) => [
      p.name,
      p.type,
      p.default,
      p.required,
    ]),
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
    if (isTypedInput(p)) {
      const answer = typedAnswerFromText(p, typed[p.name] ?? "")
      if (answer !== undefined) inputs[p.name] = answer
      else missing.push(p)
      continue
    }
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
// NO_TOOLS turns the whole list off, including any names saved beside it.
const stepTools = (s: AuthorityStep): string[] => [
  ...(s.allowedTools?.includes(NO_TOOLS) ? [] : (s.allowedTools ?? [])),
  ...(s.script ? scriptToolCalls(s.script) : []),
]

/**
 * Whether a fix would let the workflow do more than the draft the person has
 * read: a tool no step had, an approval no step had, or an AI step free to
 * pick any tool where there was none. An AI step with no tool list could
 * already use every tool, so an AI step that takes its place with a list has
 * fewer, not more. The backend refuses such a revision
 * before it ever tries it (§11.2, `WidensAuthority`); this is the same idea
 * on the client, a little stricter, so a fix that widens is never offered
 * whatever arrives.
 */
export function repairWidensAuthority(
  before: readonly AuthorityStep[],
  after: readonly AuthorityStep[]
): boolean {
  const tools = new Set(before.flatMap(stepTools))
  const approvals = new Set(before.flatMap((s) => s.autoApproveTools ?? []))
  const isOpen = (s: AuthorityStep) =>
    isAIStep(s) && !(s.allowedTools ?? []).length
  const hadOpenStep = before.some(isOpen)
  // The steps that replace one free to use any tool.
  const fromOpen = new Set(
    alignSteps(before, after).changed.flatMap(({ index, prior }) =>
      prior && isOpen(prior) ? [after[index]] : []
    )
  )
  const narrowsOpenStep = (s: AuthorityStep) => isAIStep(s) && fromOpen.has(s)
  return after.some(
    (s) =>
      (!narrowsOpenStep(s) && stepTools(s).some((tool) => !tools.has(tool))) ||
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
  return alignSteps(before, after).changed.map((c) => c.index)
}

/**
 * How a repair's steps line up with the steps before it. `changed` are the
 * steps in `after` that are new or different, each with the step it replaced
 * when there is one; `removed` are positions in `before` with nothing in
 * their place.
 *
 * Same length compares position by position. Otherwise the steps the repair
 * left alone anchor the comparison, so taking out a middle step reads as that
 * step removed, not as every later step rewritten.
 */
function alignSteps(
  before: readonly ComparableStep[],
  after: readonly ComparableStep[]
): { changed: { index: number; prior?: ComparableStep }[]; removed: number[] } {
  const a = before.map(stepSignature)
  const b = after.map(stepSignature)
  const changed: { index: number; prior?: ComparableStep }[] = []
  const removed: number[] = []
  if (a.length === b.length) {
    b.forEach((sig, i) => {
      if (a[i] !== sig) changed.push({ index: i, prior: before[i] })
    })
    return { changed, removed }
  }
  // Longest common subsequence of unchanged steps.
  const lcs = a.map(() => b.map(() => 0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i][j] =
        a[i] === b[j]
          ? 1 + (lcs[i + 1]?.[j + 1] ?? 0)
          : Math.max(lcs[i + 1]?.[j] ?? 0, lcs[i]?.[j + 1] ?? 0)
  // Between two anchors, steps pair up in order; what is left over on either
  // side was removed or added.
  const gap = (i0: number, i1: number, j0: number, j1: number) => {
    const paired = Math.min(i1 - i0, j1 - j0)
    for (let k = 0; k < j1 - j0; k++)
      changed.push({
        index: j0 + k,
        prior: k < paired ? before[i0 + k] : undefined,
      })
    for (let k = paired; k < i1 - i0; k++) removed.push(i0 + k)
  }
  let i = 0
  let j = 0
  let gi = 0
  let gj = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      gap(gi, i, gj, j)
      i++
      j++
      gi = i
      gj = j
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) i++
    else j++
  }
  gap(gi, a.length, gj, b.length)
  return { changed, removed }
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
  const { changed, removed } = alignSteps(before, after)
  const lines = changed.map(({ index: i, prior }) => {
    const step = after[i]
    const n = i + 1
    const name = (step.name ?? "").trim()
    if (!prior)
      return name
        ? t(msg("Adds step {{n}}: {{name}}"), { n, name })
        : t(msg("Adds step {{n}}"), { n })
    // Whether a step is run by AI or by code is a technical detail: without
    // it asked for, a step that changed kind was simply rewritten.
    if (showTechnicalDetails() && kindOf(prior) !== kindOf(step)) {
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
  // Steps taken off the end are counted together; one taken from the middle
  // is named by the number it had.
  const fromEnd = removed.every(
    (at, k) => at === before.length - removed.length + k
  )
  if (removed.length > 0 && fromEnd)
    lines.push(
      removed.length === 1
        ? t(msg("Removes the last step"))
        : t(msg("Removes the last {{count}} steps"), { count: removed.length })
    )
  else
    for (const at of removed)
      lines.push(t(msg("Removes step {{n}}"), { n: at + 1 }))
  if (lines.length <= CHANGE_LINES) return lines
  return [
    ...lines.slice(0, CHANGE_LINES - 1),
    t(msg("And {{count}} more changes"), {
      count: lines.length - (CHANGE_LINES - 1),
    }),
  ]
}
