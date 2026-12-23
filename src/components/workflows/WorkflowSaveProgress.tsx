import { Check, Loader2 } from "lucide-solid"
import { type Component, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"

/**
 * The writes Create (or Save) makes, in order. Each one is a request the
 * editor is waiting on, so the indicator moves when a write actually
 * finishes, never on a timer.
 *
 * - `draft`: the last autosave of the draft is still being written.
 * - `workflow`: the workflow itself.
 * - `schedule`: its schedule (written, changed or removed).
 */
export type SavePhase = "draft" | "workflow" | "schedule"

export type SaveStep = { phase: SavePhase; label: string }

/**
 * Shows where a save is: which writes are done, which one is running, and
 * which are still to come. `slow` adds a line once it has taken longer than
 * a save usually does, so a long wait is never a silent one.
 */
export const WorkflowSaveProgress: Component<{
  steps: SaveStep[]
  phase: SavePhase
  slow: boolean
  /** True when an existing workflow is being saved, not created. */
  edit?: boolean
}> = (props) => {
  const t = useT()
  const state = (phase: SavePhase) => {
    const order = props.steps.map((s) => s.phase)
    const at = order.indexOf(props.phase)
    const i = order.indexOf(phase)
    return i < at ? "done" : i === at ? "active" : "pending"
  }
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={
        props.edit
          ? t(msg("Saving your workflow"))
          : t(msg("Creating your workflow"))
      }
      data-testid="workflow-save-progress"
      class="flex flex-col gap-1 text-sm"
    >
      <ol class="flex flex-col gap-1">
        <For each={props.steps}>
          {(step) => (
            <li
              class={[
                "flex items-center gap-2",
                {
                  "text-muted-foreground": state(step.phase) === "pending",
                  "font-medium": state(step.phase) === "active",
                },
              ]}
              aria-current={state(step.phase) === "active" ? "step" : undefined}
              data-state={state(step.phase)}
              data-phase={step.phase}
            >
              <span class="flex size-4 shrink-0 items-center justify-center">
                {state(step.phase) === "done" ? (
                  <Check size={14} class="text-primary" aria-hidden="true" />
                ) : state(step.phase) === "active" ? (
                  <Loader2 size={14} class="animate-spin" aria-hidden="true" />
                ) : (
                  <span
                    class="size-1.5 rounded-full bg-muted-foreground/50"
                    aria-hidden="true"
                  />
                )}
              </span>
              <span>{step.label}</span>
              <span class="sr-only">
                {state(step.phase) === "done"
                  ? t(msg("done"))
                  : state(step.phase) === "active"
                    ? t(msg("in progress"))
                    : t(msg("not started"))}
              </span>
            </li>
          )}
        </For>
      </ol>
      <Show when={props.slow}>
        <p class="text-muted-foreground" data-testid="workflow-save-slow">
          <T>
            This is taking longer than usual. It's still going, so there's no
            need to press again.
          </T>
        </p>
      </Show>
    </div>
  )
}
