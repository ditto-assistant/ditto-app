/**
 * The trigger run of a scheduled multi-step workflow does no work itself: it
 * dispatches a workflow run and finishes, recording "Dispatched recipe run
 * <id>". Resolving that dispatched run id is what lets the detail view show the
 * real steps, output and cost instead of that dead-end string.
 *
 * Prefers the typed column — it survives event pruning and does not depend on
 * parsing a payload whose shape nothing enforces — and falls back to the event
 * for runs recorded before that column existed.
 */
export function resolveDispatchedRunId(
  typed: string | undefined,
  events: { eventType: string; payload?: unknown }[]
): string | null {
  if (typed) return typed
  const e = events.find((x) => x.eventType === "recipe_dispatched")
  if (!e) return null
  const id = (e.payload as { recipe_run_id?: string } | undefined)
    ?.recipe_run_id
  return id ?? null
}
