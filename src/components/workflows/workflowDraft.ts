import type {
  RecipeSource,
  RecipeSynthesis,
  RecipeWriteSpec,
  SuggestedSchedule,
} from "@/api/recipes"
import type { WorkflowEntry } from "@/lib/workflowEvents"
import { type SimpleSeedStep, suggestNextStepsToSend } from "./simpleStepSpec"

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

/**
 * How long drafting may take before the app stops waiting. A compile is
 * usually quick, but a complex workflow can take several minutes. Keep an
 * explicit ceiling and let the person cancel while a durable job is unavailable.
 */
export const DRAFT_TIMEOUT_MS = 5 * 60_000

/**
 * Where a draft was started, and the offer it answers. Opening a draft never
 * consumes the offer: the chip or the suggested workflow is marked accepted
 * only when the workflow is actually created, so cancelling leaves it there.
 */
export interface WorkflowDraftOrigin {
  entry: WorkflowEntry
  // The chat turn whose "save this as a workflow?" offer this answers.
  suggestionPairId?: string
  // The suggested workflow (Workflows › Suggested for you) this answers.
  recommendationId?: string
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
  origin?: WorkflowDraftOrigin
  // The draft is already kept as a draft workflow (it finished while the
  // person was elsewhere): the editor continues that row instead of
  // autosaving a second one.
  draftId?: string
}

export function synthesisToWorkflowDraft(
  d: RecipeSynthesis,
  fallbackName: string
): WorkflowDraft {
  const name = d.name.trim() || fallbackName
  const needsGraph =
    d.edges.length > 0 ||
    // A step that only runs when a condition holds is still one step in a
    // straight list: the simple editor carries its condition through a save.
    // So is a question step, which it shows as a card (QuestionStepCard).
    d.steps.some(
      (s) => s.kind !== "agentic" && s.kind !== "script" && s.kind !== "ask"
    )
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
      // As drafted, said out loud: true when on, false when off.
      suggestNextSteps: suggestNextStepsToSend(s.kind, s.suggestNextSteps),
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
    type: s.kind === "script" || s.kind === "ask" ? s.kind : "agentic",
    control: s.kind === "ask" ? s.control : undefined,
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
    condition: s.condition,
  }))
  return { name, needsGraph, spec, steps }
}
