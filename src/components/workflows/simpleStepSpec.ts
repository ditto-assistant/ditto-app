import type { RecipeStep, RecipeStepSpec, RecipeWriteSpec } from "@/api/recipes"

/**
 * Step settings the simple editor neither shows nor edits, kept as loaded so a
 * save writes them back unchanged. Without them a save cleared the step's
 * "only run if" condition, switched "continue on error" back to stop, dropped
 * its output schema, and reset its limits to the defaults.
 */
export type KeptStepSettings = Pick<
  RecipeStepSpec,
  | "condition"
  | "onError"
  | "outputSchema"
  | "timeoutSeconds"
  | "maxToolCalls"
  | "maxTurns"
  | "budgetMillicents"
>

export const keptStepSettings = (s: RecipeStep): KeptStepSettings => ({
  condition: s.condition,
  onError: s.onError,
  outputSchema: s.outputSchema,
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
  type: "agentic" | "script"
  goal: string
  script: string
  backendId?: string
  name?: string
  autoApproveTools?: string[]
  allowedTools?: string[]
  model?: string
  outputKey?: string
  inputMapping?: unknown
  kept?: KeptStepSettings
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
 * `kept` it lost its condition, error handling, output schema and limits.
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
    ...s.kept,
    id: s.backendId,
    name: s.name ?? `Step ${i + 1}`,
    kind: s.type,
    goal: s.type === "agentic" ? s.goal.trim() : undefined,
    script: s.type === "script" ? s.script : undefined,
    // outputKey is the name later steps read this result by, so keep the
    // step's own; only a genuinely new step gets a positional default.
    outputKey: s.outputKey || defaultKey(i),
    inputMapping: s.inputMapping ?? undefined,
    onError: s.kept?.onError ?? "stop",
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
    // "" is the backend's "use the default model"; omit rather than send it.
    model: s.model || undefined,
  }))
}
