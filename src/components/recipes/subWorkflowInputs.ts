import type { InputParam, NodeControl, Recipe } from "@/api/recipes"

/** What a Sub-workflow step needs to know about a workflow it may call. */
export type CallableWorkflow = Pick<
  Recipe,
  | "id"
  | "name"
  | "inputSchema"
  | "status"
  | "archivedAt"
  | "runsInChat"
  | "createdAt"
>

/** Whether a run can call this workflow (backend subrecipe.go refuses others). */
export const canBeCalled = (w: CallableWorkflow): boolean =>
  w.status === "active" && !w.archivedAt && !w.runsInChat

const hasDefault = (p: InputParam) =>
  p.default !== undefined && p.default !== null

/**
 * Where an input of the called workflow gets its value: the context key chosen
 * for it, or "". With nothing chosen for any input, a run hands over
 * everything it has, so an input is filled by a step result of the same name.
 */
export function subWorkflowInputSource(
  control: NodeControl | null,
  name: string,
  resultKeys: string[]
): string {
  const map = control?.inputMap ?? {}
  if (Object.keys(map).length > 0) return map[name] ?? ""
  return resultKeys.includes(name) ? name : ""
}

/**
 * The input map after one input's source changed. What the other inputs got
 * without being chosen is written down, because choosing one ends that. An
 * emptied input that would fill itself again stays in the map as "", which a
 * run reads as no value.
 */
export function withSubWorkflowInput(
  control: NodeControl | null,
  names: string[],
  name: string,
  source: string,
  resultKeys: string[]
): Record<string, string> | undefined {
  const map: Record<string, string> = {}
  for (const n of new Set([...names, name])) {
    const value =
      n === name ? source : subWorkflowInputSource(control, n, resultKeys)
    if (value || resultKeys.includes(n)) map[n] = value
  }
  return Object.keys(map).length > 0 ? map : undefined
}

/**
 * The step's control once it calls another workflow: what was chosen for
 * inputs both workflows have stays, and how the old one's results were taken
 * over goes.
 */
export function callWorkflow(
  control: NodeControl | null,
  workflow: CallableWorkflow
): NodeControl {
  const names = new Set(workflow.inputSchema.map((p) => p.name))
  const kept = Object.entries(control?.inputMap ?? {}).filter(([name]) =>
    names.has(name)
  )
  return {
    ...control,
    recipeId: workflow.id,
    inputMap: kept.length > 0 ? Object.fromEntries(kept) : undefined,
    outputMap: undefined,
  }
}

/**
 * The control as it is saved: typed sources, a fan-out's list among them,
 * without the spaces around them. A run looks a key up exactly as saved.
 */
export function trimmedSources(
  control: NodeControl | null
): NodeControl | null {
  if (!control) return control
  const { inputMap, sourceKey } = control
  return {
    ...control,
    ...(sourceKey && { sourceKey: sourceKey.trim() }),
    ...(inputMap && {
      inputMap: Object.fromEntries(
        Object.entries(inputMap).map(([k, v]) => [k, v.trim()])
      ),
    }),
  }
}

/** Inputs the called workflow can't start without and that get no value. */
export function missingSubWorkflowInputs(
  control: NodeControl | null,
  workflow: CallableWorkflow,
  resultKeys: string[]
): InputParam[] {
  return workflow.inputSchema.filter(
    (p) =>
      p.required &&
      !hasDefault(p) &&
      // What started the run is handed over under this name too.
      !(p.name === "event" && !control?.inputMap) &&
      !subWorkflowInputSource(control, p.name, resultKeys).trim()
  )
}
