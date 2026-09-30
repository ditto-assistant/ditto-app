import type {
  RecipeSource,
  RecipeSynthesis,
  RecipeWriteSpec,
  SuggestedSchedule,
} from "@/api/recipes"
import type { SimpleSeedStep } from "./simpleStepSpec"

/**
 * A synthesized workflow, shaped for the editor: the full write spec for the
 * graph editor, and the same steps as simple-editor steps for a linear draft.
 * "Describe it" and "Save as workflow" both open the editor through this, so a
 * draft reads the same whichever way it was made.
 */
export interface WorkflowDraft {
  name: string
  // Branches or control nodes: only the graph editor can hold it. Declared
  // inputs do not count; the simple editor shows and saves them ("things that
  // change each time"), and they are in spec.inputSchema either way.
  needsGraph: boolean
  spec: RecipeWriteSpec
  steps: SimpleSeedStep[]
}

/** A draft waiting for the Workflows editor to open it (see workflowNavigation). */
export interface PendingWorkflowDraft {
  draft: WorkflowDraft
  // The chat turns it came from; passed through when the workflow is created.
  source?: RecipeSource
  // Tools the draft calls that the chat never used.
  toolsNotInTrace?: string[]
  // How often the chat said to do it, to prefill "When it runs".
  suggestedSchedule?: SuggestedSchedule
}

export function synthesisToWorkflowDraft(
  d: RecipeSynthesis,
  fallbackName: string
): WorkflowDraft {
  const name = d.name.trim() || fallbackName
  const needsGraph =
    d.edges.length > 0 ||
    d.steps.some((s) => s.kind !== "agentic" && s.kind !== "script")
  // autoApproveTools is kept: a step that calls a gated tool without it is
  // rejected on save (a code step cannot stop to ask). The editor shows the
  // list above Create, per step, with a way to take a tool back; pressing
  // Create is the person's consent.
  // Full write spec preserving control nodes, guards, conditions, and inputs
  // (not just name/goal/script) so a rich draft survives into the graph editor.
  const spec: RecipeWriteSpec = {
    name,
    description: d.description,
    status: "draft",
    steps: d.steps.map((s) => ({
      name: s.name,
      key: s.key,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      outputKey: s.outputKey,
      onError: s.onError,
      control: s.control,
      condition: s.condition,
      allowedTools: s.allowedTools,
      autoApproveTools: s.autoApproveTools,
      outputSchema: s.outputSchema,
      suggestNextSteps: s.suggestNextSteps,
      inputMapping: s.inputMapping ?? undefined,
    })),
    edges: d.edges.map((e) => ({
      from: e.from,
      to: e.to,
      kind: e.kind,
      guard: e.guard,
      maxIterations: e.maxIterations,
    })),
    inputSchema: d.inputSchema,
  }
  // A drafted linear flow threads data through outputKey/inputMapping and may
  // promise an answer shape, so the simple steps keep all of it.
  const steps: SimpleSeedStep[] = d.steps.map((s) => ({
    type: s.kind === "script" ? "script" : "agentic",
    goal: s.goal,
    script: s.script,
    name: s.name || undefined,
    allowedTools: s.allowedTools,
    autoApproveTools: s.autoApproveTools,
    outputKey: s.outputKey || undefined,
    inputMapping: s.inputMapping ?? undefined,
    outputSchema: s.outputSchema,
    suggestNextSteps: s.suggestNextSteps,
    onError: s.onError,
  }))
  return { name, needsGraph, spec, steps }
}
