import { Component, createMemo, Show } from "solid-js"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  ACTIVE_RUN_STATUSES,
  outputToMarkdown,
  selectResultStep,
} from "@/components/recipes/runPresentation"
import { Button } from "@/components/ui/button"
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
} from "@/components/v2/V2AppIcons"
import { useRecipeRunDetail } from "@/hooks/useRecipes"
import { openWorkflowTarget } from "./workflowNavigation"
import { T } from "@/i18n"

// Long enough to read the gist in chat; the run page has the rest.
const PREVIEW_CHARS = 900

/**
 * A run's progress and result, shown where it was started (the chat card), so
 * running a workflow never has to leave the conversation. The full run page is
 * one click away.
 */
export const InlineRunStatus: Component<{
  recipeId: string
  runId: string
}> = (props) => {
  const run = useRecipeRunDetail(() => props.runId)
  const data = () => (run.isSuccess ? run.data : undefined)
  const status = () => data()?.status
  const active = () => !status() || ACTIVE_RUN_STATUSES.has(status()!)
  const steps = () => data()?.stepRuns ?? []
  const current = () =>
    steps().find(
      (s) => s.status === "running" || s.status === "awaiting_approval"
    )
  const result = createMemo(() => {
    const step = selectResultStep(steps(), false)
    const md = step ? outputToMarkdown(step.output) : ""
    return md.length > PREVIEW_CHARS ? md.slice(0, PREVIEW_CHARS) + "…" : md
  })
  const open = () =>
    openWorkflowTarget({ recipeId: props.recipeId, runId: props.runId })

  return (
    <div
      class="mt-3 rounded-md border border-border bg-muted/30 p-2.5"
      aria-live="polite"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="flex min-w-0 items-center gap-1.5 text-sm">
          <Show
            when={active()}
            fallback={
              <Show
                when={status() === "completed"}
                fallback={
                  <>
                    <AlertTriangle
                      size={14}
                      class="shrink-0 text-destructive"
                    />
                    <span class="truncate">
                      {data()?.errorMessage || <T>The run didn't finish</T>}
                    </span>
                  </>
                }
              >
                <Check size={14} class="shrink-0 text-primary" />
                <T>Done</T>
              </Show>
            }
          >
            <Loader2 size={14} class="shrink-0 animate-spin" />
            <Show
              when={status() === "awaiting_approval"}
              fallback={
                <span class="truncate">
                  <Show when={current()} fallback={<T>Running…</T>}>
                    {(s) => s().name}
                  </Show>
                </span>
              }
            >
              <T>Waiting for your approval</T>
            </Show>
          </Show>
        </span>
        <Button size="sm" variant="ghost" class="h-7 shrink-0" onClick={open}>
          <Show
            when={status() === "awaiting_approval"}
            fallback={<T>Open run</T>}
          >
            <T>Review</T>
          </Show>{" "}
          <ArrowRight size={14} />
        </Button>
      </div>
      <Show when={!active() && result()}>
        <div class="mt-2 max-h-72 overflow-y-auto text-sm">
          <MarkdownRenderer>{result()}</MarkdownRenderer>
        </div>
      </Show>
    </div>
  )
}
