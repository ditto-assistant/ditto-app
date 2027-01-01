import { msg, type TranslateFn } from "@/i18n"

// Reader-facing names for workflow wire values (run triggers, step kinds), so
// every workflow surface says "Started by you" / "AI step" / "Code step" rather than
// "manual" / "agentic". Return msg() keys; callers translate with t().

/** Who or what started a run, in the user's words. */
export function triggerLabel(trigger: string): string {
  switch (trigger) {
    case "scheduled":
      return msg("Scheduled")
    case "repeat":
      return msg("Repeat run")
    case "event":
      return msg("Event webhook")
    case "chat":
      return msg("Started from chat")
    default:
      return msg("Started by you")
  }
}

/**
 * Who or what started this run. A run another workflow started is stored as
 * "manual" (or "repeat", inside a repeat run), and only its parent says so.
 */
export function runTriggerLabel(run: {
  trigger: string
  parentRunId?: string
}): string {
  return run.parentRunId
    ? msg("Started by another workflow")
    : triggerLabel(run.trigger)
}

/** A step kind as a reader names it, not the executor's wire value. */
export function stepKindLabel(kind: string): string {
  switch (kind) {
    case "agentic":
      return msg("AI step")
    case "script":
      return msg("Code step")
    // A router branches on a value already in the run; a decision asks a
    // model and branches on its answer, so "Decision" names that one.
    case "router":
      return msg("Branch")
    case "decision":
      return msg("Decision")
    case "fanout":
      return msg("Parallel step")
    case "subrecipe":
      return msg("Sub-workflow")
    case "ask":
      return msg("Question")
    default:
      return kind
  }
}

// The backend's proposal outline tags each step with its wire kind: "1. Draft
// (agentic)", "Route (router): if … → …". Swap the tag for the reader's name.
const SUMMARY_KIND =
  / \((agentic|script|router|fanout|subrecipe|ask|decision)\)(?=:|$)/

/** "1. Draft (agentic)" → "1. Draft · AI step", or "1. Draft" without the kind. */
export function humanizeStepSummary(
  line: string,
  t: TranslateFn,
  // Whether to name the kind at all: it is a technical detail (see
  // technicalDetails.ts), and without it the line is just what the step does.
  showKind = true
): string {
  return line.replace(SUMMARY_KIND, (_, kind: string) =>
    showKind ? ` · ${t(stepKindLabel(kind))}` : ""
  )
}

/**
 * What a Sub-workflow step does, by the other workflow's name. Its id means
 * nothing to a person, so without a name it is just "another workflow".
 */
export function calledWorkflowText(
  recipeId: string | undefined,
  t: TranslateFn,
  workflowName?: (id: string) => string | undefined
): string {
  const name = recipeId && workflowName?.(recipeId)?.trim()
  return name
    ? t(msg("Runs workflow {{id}}"), { id: name })
    : t(msg("Runs another workflow"))
}
