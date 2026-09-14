import type { RecipeStepSpec } from "@/api/recipes"

/**
 * The simple (non-graph) workflow editor exposes only a goal or a script per
 * step, but a step it loaded carries more than that: its persisted identity, its
 * pre-authorized tools, the `outputKey` its result is stored under, and the
 * `inputMapping` naming which earlier results it reads. Saving has to carry all
 * of it through untouched — renaming an outputKey or dropping an inputMapping
 * silently breaks every later step that threads data off it — so building the
 * persisted steps is a pure, unit-tested helper.
 */
export interface WorkflowStepValues {
  type: "agentic" | "script"
  goal: string
  script: string
  backendId?: string
  name?: string
  autoApproveTools?: string[]
  allowedTools?: string[]
  outputKey?: string
  inputMapping?: unknown
}

/**
 * toRecipeSteps builds the persisted steps of a linear workflow from the
 * editor's step list. An authored outputKey always wins; only a step without one
 * gets a generated `stepN`, chosen so it cannot collide with a key authored
 * elsewhere in the flow (a duplicate would make a later step read the wrong
 * result).
 */
export function toRecipeSteps(steps: WorkflowStepValues[]): RecipeStepSpec[] {
  const authored = new Set(
    steps.map((s) => s.outputKey?.trim()).filter((k): k is string => !!k)
  )
  const outputKey = (s: WorkflowStepValues, i: number): string => {
    const own = s.outputKey?.trim()
    if (own) return own
    let key = `step${i + 1}`
    let n = 2
    while (authored.has(key)) key = `step${i + 1}_${n++}`
    return key
  }
  return steps.map((s, i) => ({
    // Preserve identity and the settings this editor does not expose, so a
    // simple edit cannot recreate the step or strip its pre-authorized tools.
    id: s.backendId,
    name: s.name ?? `Step ${i + 1}`,
    kind: s.type,
    goal: s.type === "agentic" ? s.goal.trim() : undefined,
    script: s.type === "script" ? s.script : undefined,
    outputKey: outputKey(s, i),
    inputMapping: s.inputMapping ?? undefined,
    onError: "stop" as const,
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
  }))
}
