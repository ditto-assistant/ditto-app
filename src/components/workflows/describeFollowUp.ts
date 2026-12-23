import type {
  RecipeStepDraft,
  RecipeSynthesis,
  RecipeWriteSpec,
  SynthesisClarification,
  WorkflowBrief,
} from "@/api/recipes"
import type { KeptStepLimits } from "./simpleStepSpec"

type SpecStep = RecipeWriteSpec["steps"][number]

/**
 * What a described change must not lose. Ditto returns the whole workflow with
 * the change applied, as new step drafts; a step it kept comes back under the
 * same key, and these are the things about it the draft does not carry.
 */
export interface StepIdentity {
  id?: string
  model?: string
  autoApproveTools?: string[]
  limits?: KeptStepLimits
}

/** A question Ditto asked instead of drafting, and the request it is about. */
export interface PendingQuestion {
  question: string
  request: string
  answered: SynthesisClarification[]
}

/** Whether the editor holds a workflow yet, or only its blank first step. */
export function specHasContent(spec: RecipeWriteSpec | null): boolean {
  if (!spec) return false
  return spec.steps.some(
    (s) =>
      (s.goal ?? "").trim() !== "" ||
      (s.script ?? "").trim() !== "" ||
      (s.kind !== "agentic" && s.kind !== "script")
  )
}

// A step's own key, or a positional one ("step2") for a step that has none. A
// positional key never repeats one another step already has, or two steps
// would share an identity and the wrong one could get it back.
function stepKeys(steps: SpecStep[]): string[] {
  const taken = new Set(
    steps.map((s) => s.key || s.outputKey || "").filter((k) => k !== "")
  )
  return steps.map((s, i) => {
    const own = s.key || s.outputKey
    if (own) return own
    let key = `step${i + 1}`
    while (taken.has(key)) key = `${key}_`
    taken.add(key)
    return key
  })
}

/**
 * The workflow in the editor as the `current` a described change applies to,
 * plus each step's identity by key so a kept step stays the same step.
 */
export function currentForChange(spec: RecipeWriteSpec): {
  current: unknown
  identity: Map<string, StepIdentity>
} {
  const identity = new Map<string, StepIdentity>()
  const keys = stepKeys(spec.steps)
  const steps = spec.steps.map((s, i) => {
    const key = keys[i]
    identity.set(key, {
      id: s.id,
      model: s.model,
      autoApproveTools: s.autoApproveTools,
      limits: {
        timeoutSeconds: s.timeoutSeconds,
        maxToolCalls: s.maxToolCalls,
        maxTurns: s.maxTurns,
        budgetMillicents: s.budgetMillicents,
      },
    })
    const { id: _id, model: _model, ...rest } = s
    return { ...rest, key }
  })
  // A plain copy: the spec is read out of the editor's reactive store, and a
  // store proxy must not travel in a request body.
  const current: unknown = JSON.parse(
    JSON.stringify({
      name: spec.name,
      description: spec.description ?? "",
      steps,
      edges: spec.edges ?? [],
      inputSchema: spec.inputSchema ?? [],
    })
  )
  return { current, identity }
}

/** The identity a redrafted step keeps, when Ditto kept the step. */
export function identityFor(
  step: RecipeStepDraft,
  identity: Map<string, StepIdentity> | undefined
): StepIdentity {
  return (step.key ? identity?.get(step.key) : undefined) ?? {}
}

/**
 * The tools a redrafted step may run without asking. A kept step keeps the
 * ones it had, so a described change never silently takes a pre-authorization
 * away, and gains any the draft says the step now needs.
 */
export function autoApproveFor(
  drafted: string[] | undefined,
  kept: StepIdentity | undefined
): string[] | undefined {
  if (!kept?.autoApproveTools?.length) return drafted
  return [...new Set([...kept.autoApproveTools, ...(drafted ?? [])])]
}

export type DraftOutcome = "question" | "declined" | "empty" | "drafted"

/** What a reply from Ditto is: a question, a refusal with reasons, or a draft. */
export function outcomeOf(d: RecipeSynthesis): DraftOutcome {
  if (d.steps.length > 0) return "drafted"
  if (d.question) return "question"
  if (d.unmet.length > 0) return "declined"
  return "empty"
}

/** The steps a plan promises, in the words the person will read. */
export function planSteps(brief: WorkflowBrief): string[] {
  return [brief.gatherName, brief.reasonName, brief.deliverName]
    .map((s) => s.trim())
    .filter((s) => s !== "")
}

/**
 * A brief read the way a draft is, so a question or a refusal is handled the
 * same wherever it came from. A "build" brief is not a draft yet: it has no
 * steps, so it reads as "drafted" only to say "carry on and write them".
 *
 * An "ask" without a question, or a "decline" that names nothing missing, also
 * reads as "carry on": stopping there would leave the person with a blank
 * question or a refusal with no reason, and nothing to do next. Writing the
 * steps then asks, declines or drafts in its own right.
 */
export function briefOutcome(brief: WorkflowBrief): DraftOutcome {
  if (brief.outcome === "ask" && brief.question) return "question"
  if (brief.outcome === "decline" && brief.unmet.length > 0) return "declined"
  return "drafted"
}
