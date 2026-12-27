import { type Component, createMemo, Show } from "solid-js"
import type { RecipeRun, WorkflowNotifyPolicy } from "@/api/recipes"
import { useRecipeRuns } from "@/hooks/useRecipes"
import { msg, useT } from "@/i18n"
import { helperText } from "./WorkflowActions"

const REPLAYED_RUNS = 10

type ReplayedRun = Pick<
  RecipeRun,
  "createdAt" | "needsYou" | "status" | "trigger"
>

/**
 * What an interrupt setting would have done with a workflow's recent runs.
 * Mirrors the backend: only runs that start on their own are held back, and
 * the first failure of a streak interrupts under every setting. Null until two
 * runs have been judged.
 */
export function replayInterrupts(
  runs: readonly ReplayedRun[],
  when: WorkflowNotifyPolicy["when"]
): { runs: number; interrupts: number } | null {
  const ordered = [...runs].sort(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
  )
  const interrupted: boolean[] = []
  let failing = false
  for (const run of ordered) {
    if (run.status !== "failed" && run.status !== "completed") continue
    const failed = run.status === "failed"
    const firstFailure = failed && !failing
    failing = failed
    if (run.trigger !== "scheduled" && run.trigger !== "event") continue
    if (failed) interrupted.push(firstFailure)
    // A run nobody judged says nothing about any setting.
    else if (typeof run.needsYou === "boolean")
      interrupted.push(when === "every" || (when === "matters" && run.needsYou))
  }
  const recent = interrupted.slice(-REPLAYED_RUNS)
  if (recent.length < 2) return null
  return { runs: recent.length, interrupts: recent.filter(Boolean).length }
}

export const InterruptReplay: Component<{
  recipeId: string
  when: WorkflowNotifyPolicy["when"]
}> = (props) => {
  const t = useT()
  const history = useRecipeRuns(() => props.recipeId)
  const replay = createMemo(() =>
    history.isSuccess
      ? replayInterrupts(history.data?.runs ?? [], props.when)
      : null
  )
  return (
    <Show when={replay()}>
      {(r) => (
        <p class={helperText} data-testid="workflow-notify-replay">
          {t(
            msg(
              "With this setting, {{interrupts}} of your last {{runs}} runs would have interrupted you."
            ),
            { interrupts: r().interrupts, runs: r().runs }
          )}
        </p>
      )}
    </Show>
  )
}
