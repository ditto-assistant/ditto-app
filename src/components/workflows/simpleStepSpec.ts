import type {
  NodeControl,
  RecipeStep,
  RecipeStepSpec,
  RecipeWriteSpec,
  StepCondition,
} from "@/api/recipes"

/**
 * A step's limits, which the simple editor neither shows nor edits: kept as
 * loaded so a save writes them back unchanged. Without them a save reset a
 * step's time, tool-call, turn and spending limits to the defaults.
 */
export type KeptStepLimits = Pick<
  RecipeStepSpec,
  "timeoutSeconds" | "maxToolCalls" | "maxTurns" | "budgetMillicents"
>

export const keptStepLimits = (
  s: Pick<RecipeStep, keyof KeptStepLimits>
): KeptStepLimits => ({
  timeoutSeconds: s.timeoutSeconds,
  maxToolCalls: s.maxToolCalls,
  maxTurns: s.maxTurns,
  budgetMillicents: s.budgetMillicents,
})

/**
 * A step as the simple workflow editor holds it: the two things it lets the
 * author change (type and body), plus everything it must carry through a save
 * untouched because it does not expose it.
 */
export interface SimpleStep {
  // "ask" is a question the workflow stops on. The editor shows it and can
  // remove it, and carries its form (control) through a save untouched.
  type: "agentic" | "script" | "ask"
  control?: NodeControl | null
  goal: string
  script: string
  backendId?: string
  name?: string
  autoApproveTools?: string[]
  allowedTools?: string[]
  model?: string
  outputKey?: string
  inputMapping?: unknown
  // The fields an AI step promises in its answer, and whether it finishes with
  // suggested next steps. A drafted or loaded step carries these; losing them
  // on save changes what the step returns. suggestNextSteps is as loaded:
  // true, false, or not said.
  outputSchema?: unknown
  suggestNextSteps?: boolean
  onError?: "stop" | "continue"
  // The step only runs when this holds (a watch tells you only when there is
  // something to tell). The editor shows it and does not change it.
  condition?: StepCondition | null
  // The loaded step's limits (see KeptStepLimits). A new step has none and
  // gets the backend's defaults.
  limits?: KeptStepLimits
}

/**
 * A step as a caller seeds the simple editor with (a template, a draft, or a
 * workflow being edited): the same as SimpleStep, with the body optional.
 */
export type SimpleSeedStep = Omit<SimpleStep, "goal" | "script"> & {
  goal?: string
  script?: string
}

/**
 * The persisted steps for the simple editor's flow.
 *
 * Every field here that the editor does not expose is a field a save can
 * silently destroy. Each one below was lost at some point: without `id` a save
 * replaced the step (new id, breaking any run suspended on it); without
 * `autoApproveTools` it disarmed the pre-authorization keeping a scheduled
 * workflow from parking; without `model` it moved a step the author had pinned
 * to a model back onto the default one; without `outputKey` it renamed the
 * variable later steps read this step's result by (`context.<outputKey>`,
 * inputMapping, condition keys, fanout sourceKey), so they silently read
 * `undefined` or, after a reorder, another step's output; without
 * `inputMapping` a step lost the names it reads earlier results by; without
 * `outputSchema`/`suggestNextSteps` an AI step stopped answering in the shape
 * later steps read, or stopped suggesting what to do next; without `limits`
 * its time, tool-call, turn and spending limits went back to the defaults;
 * without `condition` a step that ran only when there was something to say
 * ran every time.
 */
export function simpleStepsToSpec(
  steps: SimpleStep[]
): RecipeWriteSpec["steps"] {
  // A new step's positional default must not collide with a key a surviving
  // step kept: delete step 1 of step1..step3 and append, and "step3" would
  // otherwise name two steps.
  const taken = new Set(steps.map((s) => s.outputKey).filter(Boolean))
  const defaultKey = (i: number) => {
    let n = i + 1
    while (taken.has(`step${n}`)) n++
    taken.add(`step${n}`)
    return `step${n}`
  }
  return steps.map((s, i) => ({
    ...s.limits,
    id: s.backendId,
    name: s.name ?? `Step ${i + 1}`,
    kind: s.type,
    goal: s.type === "agentic" ? s.goal.trim() : undefined,
    script: s.type === "script" ? s.script : undefined,
    control: s.type === "ask" ? (s.control ?? undefined) : undefined,
    // outputKey is the name later steps read this result by, so keep the
    // step's own; only a genuinely new step gets a positional default.
    outputKey: s.outputKey || defaultKey(i),
    inputMapping: s.inputMapping ?? undefined,
    onError: s.onError ?? "stop",
    condition: s.condition ?? undefined,
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
    // "" is the backend's "use the default model"; omit rather than send it.
    model: s.model || undefined,
    // An AI step's answer shape; a code step returns whatever it returns.
    outputSchema:
      s.type === "agentic" && s.outputSchema != null
        ? s.outputSchema
        : undefined,
    suggestNextSteps: suggestNextStepsToSend(s.type, s.suggestNextSteps),
  }))
}

/**
 * suggestNextSteps as a save sends it. The backend reads three states: true
 * is on, false is off, and left out keeps what the stored step has (for a
 * step sent with its id). So what was loaded goes back as it was, said out
 * loud: an AI step that has next steps says true, one that had them turned
 * off says false, and only a step that never said is left out. Only an AI
 * step can suggest next steps, so one changed into anything else says false.
 * Neither editor has a control for it yet; this is what keeps the loaded
 * value through a save.
 */
export function suggestNextStepsToSend(
  kind: string,
  loaded: boolean | null | undefined
): boolean | undefined {
  if (typeof loaded !== "boolean") return undefined
  return kind === "agentic" ? loaded : false
}
