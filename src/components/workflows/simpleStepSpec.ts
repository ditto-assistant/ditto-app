import type { RecipeWriteSpec } from "@/api/recipes"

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
  // The fields an AI step promises in its answer, and whether it finishes with
  // suggested next steps. A drafted step carries these; losing them on save
  // changes what the step returns.
  outputSchema?: unknown
  suggestNextSteps?: boolean
  onError?: "stop" | "continue"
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
 * `outputSchema`/`suggestNextSteps` a drafted AI step stopped answering in the
 * shape later steps read.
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
    id: s.backendId,
    name: s.name ?? `Step ${i + 1}`,
    kind: s.type,
    goal: s.type === "agentic" ? s.goal.trim() : undefined,
    script: s.type === "script" ? s.script : undefined,
    // outputKey is the name later steps read this result by, so keep the
    // step's own; only a genuinely new step gets a positional default.
    outputKey: s.outputKey || defaultKey(i),
    inputMapping: s.inputMapping ?? undefined,
    onError: s.onError ?? "stop",
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
    // "" is the backend's "use the default model"; omit rather than send it.
    model: s.model || undefined,
    // An AI step's answer shape; a code step returns whatever it returns.
    outputSchema:
      s.type === "agentic" && s.outputSchema != null
        ? s.outputSchema
        : undefined,
    suggestNextSteps:
      s.type === "agentic" && s.suggestNextSteps ? true : undefined,
  }))
}
