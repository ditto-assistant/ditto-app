import { Loader2, Workflow } from "@/components/v2/V2AppIcons"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { formatCron } from "@/components/automations/cronFormat"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import {
  ActionRow,
  cardBox,
  cardTitle,
  helperText,
  PrimaryAction,
  SecondaryAction,
} from "@/components/workflows/WorkflowActions"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import {
  useAutomationsList,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { useRecipesList, useRunRecipeNow } from "@/hooks/useRecipes"
import { T } from "@/i18n"
import { cn } from "@/lib/utils"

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

export const WorkflowCard: Component<{
  card: WorkflowCardData
  // Set when a proposal card became this card by being applied, so the
  // heading says what just happened instead of a bare "Workflow".
  applied?: "created" | "updated"
  // The input values the proposal card collected, sent with Run now.
  runInputs?: Record<string, unknown>
}> = (props) => {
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
  // The saved workflow as it is now; a rename or a new description since the
  // card was drawn shows here, the snapshot only until the list has loaded.
  const saved = createMemo(() =>
    recipes.data?.recipes.find((r) => r.id === props.card.recipeId)
  )
  const name = () => saved()?.name || props.card.name
  const description = () =>
    saved() ? saved()!.description : props.card.description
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
  // When it runs, from the live schedule when there is one: an edit made on
  // the workflow's page since the card was drawn must show here too.
  const when = createMemo(() => {
    const live = schedule()
    if (!live) return props.card.schedule
    if (live.triggerType === "once")
      return live.runAt
        ? new Date(live.runAt).toLocaleString()
        : props.card.schedule
    return formatCron(live.cronExpr, live.timezone)
  })

  const onRun = async () => {
    setStarting(true)
    try {
      const run = await runNow.mutateAsync({
        id: props.card.recipeId,
        kgId: props.card.kgId,
        ...(props.runInputs && Object.keys(props.runInputs).length > 0
          ? { inputs: props.runInputs }
          : {}),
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
    <div class={cn("my-2", cardBox)}>
      <div class="flex items-start gap-3">
        <Workflow size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class={helperText}>
            <Show
              when={props.applied}
              fallback={
                <Show
                  when={props.card.alreadyExists}
                  fallback={<T>Workflow</T>}
                >
                  <T>You already have this workflow</T>
                </Show>
              }
            >
              {props.applied === "updated" ? (
                <T>Workflow updated</T>
              ) : (
                <T>Workflow created</T>
              )}
            </Show>
          </p>
          <h3 class={cardTitle}>{name()}</h3>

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
                <T>Active</T> · {when()}
              </Show>
              <Show when={state() === "paused"}>
                <T>Paused</T> · <T>won't run until you resume it</T>
              </Show>
              <Show when={state() === "manual"}>
                <T>Runs when you start it</T>
              </Show>
            </p>
            <Show when={description()}>
              <p class="mt-1 text-sm text-muted-foreground">{description()}</p>
            </Show>

            <ActionRow class="mt-3" aria-live="polite">
              {/* The workflow exists, so opening it is the next step; running
                  it from here stays one click away. */}
              <PrimaryAction
                onClick={() =>
                  openWorkflowTarget({
                    recipeId: props.card.recipeId,
                    runId: runId() || undefined,
                  })
                }
              >
                <T>Open</T>
              </PrimaryAction>
              <SecondaryAction onClick={onRun} disabled={starting()}>
                <Show when={starting()} fallback={<T>Run now</T>}>
                  <Loader2
                    size={14}
                    class="animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />{" "}
                  <T>Starting…</T>
                </Show>
              </SecondaryAction>
              <Show when={state() !== "manual" && automationId()}>
                <SecondaryAction
                  disabled={setEnabled.isPending}
                  onClick={onToggle}
                >
                  <Show when={state() === "paused"} fallback={<T>Pause</T>}>
                    <T>Resume</T>
                  </Show>
                </SecondaryAction>
              </Show>
            </ActionRow>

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
