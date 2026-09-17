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
}

/**
 * The persisted steps for the simple editor's flow.
 *
 * Every field here that the editor does not expose is a field a save can
 * silently destroy. Each one below was lost at some point: without `id` a save
 * replaced the step (new id, breaking any run suspended on it); without
 * `autoApproveTools` it disarmed the pre-authorization keeping a scheduled
 * workflow from parking; without `model` it moved a step the author had pinned
 * to a model back onto the default one.
 */
export function simpleStepsToSpec(
  steps: SimpleStep[]
): RecipeWriteSpec["steps"] {
  return steps.map((s, i) => ({
    id: s.backendId,
    name: s.name ?? `Step ${i + 1}`,
    kind: s.type,
    goal: s.type === "agentic" ? s.goal.trim() : undefined,
    script: s.type === "script" ? s.script : undefined,
    // outputKey lets later steps read earlier results; the runner threads them.
    outputKey: `step${i + 1}`,
    onError: "stop" as const,
    autoApproveTools: s.autoApproveTools,
    allowedTools: s.allowedTools,
    // "" is the backend's "use the default model"; omit rather than send it.
    model: s.model || undefined,
  }))
}
