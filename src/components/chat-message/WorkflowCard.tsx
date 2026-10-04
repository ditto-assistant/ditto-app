import {
  ArrowRight,
  Loader2,
  Pause,
  Pencil,
  Play,
  Trash2,
  Workflow,
} from "@/components/v2/V2AppIcons"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createMemo,
  createSignal,
  ErrorBoundary,
  For,
  lazy,
  Show,
  Suspense,
} from "solid-js"
import { z } from "zod"
import { deleteAutomation } from "@/api/automations"
import { formatCron } from "@/components/automations/cronFormat"
import { Button } from "@/components/ui/button"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import {
  useAutomationsList,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { useAuth } from "@/hooks/useAuth"
import {
  useDeleteRecipe,
  useRecipesList,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { hasErrorStatus } from "@/types/errors"
import { humanizeInput, inputsToCollect, parseInput } from "./workflowInputs"

// The editor is the whole Workflows editor; load it only when Edit is pressed.
const WorkflowEditDialog = lazy(() => import("./WorkflowEditDialog"))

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
  const t = useT()
  const recipes = useRecipesList()
  const automations = useAutomationsList()
  const setEnabled = useSetAutomationEnabled()
  // Quiet: the card follows the run inline, so the hook's toast would repeat it.
  const runNow = useRunRecipeNow({ quiet: true })
  const [runId, setRunId] = createSignal("")
  const [starting, setStarting] = createSignal(false)
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const delRecipe = useDeleteRecipe()
  const [editing, setEditing] = createSignal(false)
  const [confirmingDelete, setConfirmingDelete] = createSignal(false)
  const [deleting, setDeleting] = createSignal(false)
  // The schedule went but the workflow didn't: say so, and don't delete the
  // schedule a second time on the retry.
  const [scheduleRemoved, setScheduleRemoved] = createSignal(false)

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
    // Removed from this card a moment ago: the list may not have caught up.
    scheduleRemoved()
      ? undefined
      : automations.data?.automations.find(
          (a) =>
            a.id === props.card.automationId ||
            (a.executionMode === "recipe" && a.recipeId === props.card.recipeId)
        )
  )
  const state = createMemo(() => {
    const live = schedule()
    if (live) return live.enabled ? "active" : "paused"
    if (scheduleRemoved()) return "manual"
    return props.card.state
  })
  const automationId = () =>
    schedule()?.id ?? (scheduleRemoved() ? undefined : props.card.automationId)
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

  // Inputs the workflow requires that nothing has a value for yet: asked for
  // here, because a run started without them is refused.
  const toCollect = createMemo(() =>
    inputsToCollect(saved()?.inputSchema ?? [], props.runInputs)
  )
  const [inputText, setInputText] = createSignal<Record<string, string>>({})
  const runInputs = createMemo(() => {
    const out: Record<string, unknown> = { ...props.runInputs }
    for (const p of toCollect()) {
      const v = parseInput(p, inputText()[p.name] ?? "")
      if (v !== undefined) out[p.name] = v
    }
    return out
  })
  const missingInputs = () =>
    toCollect().some((p) => runInputs()[p.name] === undefined)

  const onRun = async () => {
    if (missingInputs()) return
    setStarting(true)
    try {
      const inputs = runInputs()
      const run = await runNow.mutateAsync({
        id: props.card.recipeId,
        kgId: props.card.kgId,
        ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
      })
      setRunId(run.id)
    } catch {
      // The hook already reported the error with its reference.
    } finally {
      setStarting(false)
    }
  }

  // Editing here needs the schedule as it is now. A card that was drawn with
  // a schedule this workspace doesn't list can't be edited in place: saving
  // would add a second schedule beside the one that can't be seen.
  const canEdit = () =>
    automations.isSuccess && (!!schedule() || !automationId())

  const onDelete = async () => {
    setDeleting(true)
    try {
      // The schedule first, so a failure never leaves a schedule pointing at
      // a deleted workflow. Quietly: the workflow toast says it all.
      const id = automationId()
      if (id && !scheduleRemoved()) {
        const r = await deleteAutomation(user()!.uid, id)
        // Already gone (removed elsewhere since the card was drawn) is as good
        // as removed: carry on to the workflow.
        if (r.err && !hasErrorStatus(r.err, 404)) {
          notifyError(r.err, t, {
            operation: t(msg("Couldn't delete the workflow")),
            where: "Chat › workflow card",
          })
          return
        }
        setScheduleRemoved(true)
        void queryClient.invalidateQueries({ queryKey: ["automations"] })
      }
      await delRecipe.mutateAsync(props.card.recipeId)
    } catch {
      // The hook already reported the error with its reference.
    } finally {
      setDeleting(false)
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
          <h3 class="font-medium">{name()}</h3>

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

            <Show
              when={!confirmingDelete()}
              fallback={
                <div class="mt-3" role="group" aria-live="polite">
                  <p class="text-sm">
                    <Show
                      when={scheduleRemoved()}
                      fallback={
                        <T>
                          Delete this workflow? Its schedule and past runs are
                          deleted too. This can't be undone.
                        </T>
                      }
                    >
                      <T>
                        The schedule was removed, but the workflow wasn't
                        deleted. Try again.
                      </T>
                    </Show>
                  </p>
                  <div class="mt-2 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={deleting()}
                      onClick={onDelete}
                    >
                      <Show
                        when={deleting()}
                        fallback={
                          <>
                            <Trash2 size={14} /> <T>Delete workflow</T>
                          </>
                        }
                      >
                        <Loader2 size={14} class="animate-spin" />{" "}
                        <T>Deleting…</T>
                      </Show>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={deleting()}
                      onClick={() => setConfirmingDelete(false)}
                    >
                      <T>Keep it</T>
                    </Button>
                  </div>
                </div>
              }
            >
              <Show when={toCollect().length > 0}>
                <div class="mt-3 grid gap-2 sm:grid-cols-2">
                  <For each={toCollect()}>
                    {(p) => (
                      <label class="flex flex-col gap-1 text-xs">
                        <span class="font-medium text-foreground">
                          {humanizeInput(p.name)}
                          <span
                            class="text-destructive"
                            aria-label={t(msg("required"))}
                          >
                            {" "}
                            *
                          </span>
                        </span>
                        <input
                          class="h-8 rounded-md border border-input bg-background px-2 text-sm"
                          value={inputText()[p.name] ?? ""}
                          placeholder={p.description || undefined}
                          disabled={starting()}
                          onInput={(e) =>
                            setInputText((prev) => ({
                              ...prev,
                              [p.name]: e.currentTarget.value,
                            }))
                          }
                        />
                      </label>
                    )}
                  </For>
                </div>
              </Show>

              <div class="mt-3 flex flex-wrap gap-2" aria-live="polite">
                {/* The workflow exists, so opening it is the next step; running
                  it from here stays one click away. */}
                <Button
                  size="sm"
                  onClick={() =>
                    openWorkflowTarget({
                      recipeId: props.card.recipeId,
                      runId: runId() || undefined,
                    })
                  }
                >
                  <T>Open</T> <ArrowRight size={14} />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onRun}
                  disabled={starting() || missingInputs()}
                >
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
                {/* Edit and Delete happen here, over the chat: neither leaves
                  the conversation. */}
                <Show when={canEdit()}>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditing(true)}
                  >
                    <Pencil size={14} /> <T>Edit</T>
                  </Button>
                </Show>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 size={14} /> <T>Delete</T>
                </Button>
              </div>
            </Show>

            <Show when={runId()}>
              {(id) => (
                <InlineRunStatus recipeId={props.card.recipeId} runId={id()} />
              )}
            </Show>

            {/* Its own boundaries: loading the editor must not suspend the
                chat, and an editor that fails to load must not take the
                chat down with it. */}
            <Show when={editing()}>
              <ErrorBoundary
                fallback={
                  <div class="mt-3" role="alert">
                    <p class="text-sm">
                      <T>Couldn't open the editor. Try again in a moment.</T>
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      class="mt-2"
                      onClick={() => setEditing(false)}
                    >
                      <T>Dismiss</T>
                    </Button>
                  </div>
                }
              >
                <Suspense>
                  <WorkflowEditDialog
                    recipeId={props.card.recipeId}
                    automation={schedule()}
                    onClose={() => setEditing(false)}
                  />
                </Suspense>
              </ErrorBoundary>
            </Show>
          </Show>
        </div>
      </div>
    </div>
  )
}
