import { Check, Loader2 } from "lucide-solid"
import { type Component, For } from "solid-js"
import { msg, useT } from "@/i18n"

/**
 * The passes Ditto makes to turn a request into a workflow, in order. Each is
 * a real request to the backend, so the indicator moves when a pass actually
 * finishes, never on a timer.
 */
export type BuildStage = "understand" | "write" | "check"

const ORDER: BuildStage[] = ["understand", "write", "check"]

/**
 * Shows where Ditto is while it builds a workflow: which passes are done,
 * which one is running, and what is still to come. A change to an existing
 * workflow is a single pass, so it shows one line.
 */
export const WorkflowBuildProgress: Component<{
  stage: BuildStage
  /** True when an existing workflow is being changed, not built. */
  change?: boolean
}> = (props) => {
  const t = useT()
  const label = (stage: BuildStage) => {
    if (props.change) return t(msg("Updating the steps"))
    switch (stage) {
      case "understand":
        return t(msg("Understanding what you asked for"))
      case "write":
        return t(msg("Writing the steps"))
      case "check":
        return t(msg("Checking it does what you asked"))
    }
  }
  const stages = () => (props.change ? (["write"] as BuildStage[]) : ORDER)
  const state = (stage: BuildStage) => {
    const at = ORDER.indexOf(props.stage)
    const i = ORDER.indexOf(stage)
    return i < at ? "done" : i === at ? "active" : "pending"
  }
  return (
    <ol
      class="mt-2 flex flex-col gap-1 text-sm"
      role="status"
      aria-live="polite"
      aria-label={
        props.change
          ? t(msg("Updating the steps"))
          : t(msg("Building your workflow"))
      }
      data-testid="workflow-build-progress"
    >
      <For each={stages()}>
        {(stage) => (
          <li
            class={[
              "flex items-center gap-2",
              {
                "text-muted-foreground": state(stage) === "pending",
                "font-medium": state(stage) === "active",
              },
            ]}
            aria-current={state(stage) === "active" ? "step" : undefined}
            data-state={state(stage)}
          >
            <span class="flex size-4 shrink-0 items-center justify-center">
              {state(stage) === "done" ? (
                <Check size={14} class="text-primary" aria-hidden="true" />
              ) : state(stage) === "active" ? (
                <Loader2 size={14} class="animate-spin" aria-hidden="true" />
              ) : (
                <span
                  class="size-1.5 rounded-full bg-muted-foreground/50"
                  aria-hidden="true"
                />
              )}
            </span>
            <span>{label(stage)}</span>
            <span class="sr-only">
              {state(stage) === "done"
                ? t(msg("done"))
                : state(stage) === "active"
                  ? t(msg("in progress"))
                  : t(msg("not started"))}
            </span>
          </li>
        )}
      </For>
    </ol>
  )
}
