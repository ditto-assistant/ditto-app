import {
  ArrowRight,
  Loader2,
  Pause,
  Play,
  Workflow,
} from "@/components/v2/V2AppIcons"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import {
  useAutomationsList,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { useRecipesList, useRunRecipeNow } from "@/hooks/useRecipes"
import { T, useT } from "@/i18n"

/**
 * WorkflowCardSchema mirrors the backend workflowCard
 * (pkg/api/v2/chatv2-workflow-card.go): a SAVED workflow, drawn by
 * show_workflow, or by create_workflow when the user asked for a workflow they
 * already have (alreadyExists). The fields are a snapshot; the card reads the
 * workflow's live state so a card drawn earlier never offers a stale button.
 */
export const WorkflowCardSchema = z.object({
  kind: z.literal("workflow_card"),
  recipeId: z.string(),
  automationId: z.string().optional(),
  name: z.string(),
  // Empty string is the user's main workspace, like recipe_run_proposal.
  kgId: z.string().default(""),
  description: z.string().optional(),
  schedule: z.string().optional(),
  state: z.enum(["active", "paused", "manual"]),
  alreadyExists: z.boolean().optional(),
})

export type WorkflowCardData = z.infer<typeof WorkflowCardSchema>

export const WorkflowCard: Component<{ card: WorkflowCardData }> = (props) => {
  const t = useT()
  const recipes = useRecipesList()
  const automations = useAutomationsList()
  const setEnabled = useSetAutomationEnabled()
  // Quiet: the card follows the run inline, so the hook's toast would repeat it.
  const runNow = useRunRecipeNow({ quiet: true })
  const [runId, setRunId] = createSignal("")
  const [starting, setStarting] = createSignal(false)

  // Deleted since the card was drawn: nothing left to run, open or pause.
  const deleted = createMemo(() => {
    const list = recipes.data?.recipes
    return !!list && !list.some((r) => r.id === props.card.recipeId)
  })
  // The live schedule when the active workspace lists it; otherwise the
  // snapshot the backend drew the card with.
  const schedule = createMemo(() =>
    automations.data?.automations.find(
      (a) =>
        a.id === props.card.automationId ||
        (a.executionMode === "recipe" && a.recipeId === props.card.recipeId)
    )
  )
  const state = createMemo(() => {
    const live = schedule()
    if (live) return live.enabled ? "active" : "paused"
    return props.card.state
  })
  const automationId = () => schedule()?.id ?? props.card.automationId

  const onRun = async () => {
    setStarting(true)
    try {
      const run = await runNow.mutateAsync({
        id: props.card.recipeId,
        kgId: props.card.kgId,
      })
      setRunId(run.id)
    } catch {
      // The hook already reported the error with its reference.
    } finally {
      setStarting(false)
    }
  }

  const onToggle = () => {
    const id = automationId()
    if (!id) return
    setEnabled.mutate({ id, enabled: state() === "paused" })
  }

  return (
    <div class="my-2 rounded-lg border border-border bg-card p-4">
      <div class="flex items-start gap-3">
        <Workflow size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class="text-xs uppercase tracking-wide text-muted-foreground">
            <Show when={props.card.alreadyExists} fallback={<T>Workflow</T>}>
              <T>You already have this workflow</T>
            </Show>
          </p>
          <h3 class="font-medium">{props.card.name}</h3>

          <Show
            when={!deleted()}
            fallback={
              <p class="mt-1 text-sm text-muted-foreground">
                <T>This workflow has been deleted.</T>
              </p>
            }
          >
            <p class="mt-1 text-sm text-muted-foreground">
              <Show when={state() === "active"}>
                <T>Active</T> · {props.card.schedule}
              </Show>
              <Show when={state() === "paused"}>
                <T>Paused</T> · <T>won't run until you resume it</T>
              </Show>
              <Show when={state() === "manual"}>
                <T>Runs when you start it</T>
              </Show>
            </p>
            <Show when={props.card.description}>
              <p class="mt-1 text-sm text-muted-foreground">
                {props.card.description}
              </p>
            </Show>

            <div class="mt-3 flex flex-wrap gap-2" aria-live="polite">
              <Button size="sm" onClick={onRun} disabled={starting()}>
                <Show
                  when={starting()}
                  fallback={
                    <>
                      <Play size={14} /> <T>Run now</T>
                    </>
                  }
                >
                  <Loader2 size={14} class="animate-spin" /> <T>Starting…</T>
                </Show>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openWorkflowTarget({
                    recipeId: props.card.recipeId,
                    runId: runId() || undefined,
                  })
                }
              >
                <T>Open</T> <ArrowRight size={14} />
              </Button>
              <Show when={state() !== "manual" && automationId()}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={setEnabled.isPending}
                  onClick={onToggle}
                >
                  <Show
                    when={state() === "paused"}
                    fallback={
                      <>
                        <Pause size={14} /> <T>Pause</T>
                      </>
                    }
                  >
                    <Play size={14} /> <T>Resume</T>
                  </Show>
                </Button>
              </Show>
            </div>

            <Show when={runId()}>
              {(id) => (
                <InlineRunStatus recipeId={props.card.recipeId} runId={id()} />
              )}
            </Show>
          </Show>
        </div>
      </div>
    </div>
  )
}
