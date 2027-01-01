import {
  attentionFor,
  waitsForCreator,
} from "@/components/workflows/workflowAttention"
import { latestQueryData } from "@/lib/queryData"
import { Loader2, Workflow } from "@/components/shell/AppIcons"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  Errored,
  For,
  lazy,
  Loading,
  Show,
  untrack,
} from "solid-js"
import type { JSX } from "@solidjs/web"
import { type Automation, deleteAutomation } from "@/api/automations"
import { formatCron } from "@/components/automations/cronFormat"
import { ACTIVE_RUN_STATUSES } from "@/components/recipes/runPresentation"
import { fmtShortDateTime } from "@/components/automations/automationsShared"
import { InlineRunStatus } from "@/components/workflows/InlineRunStatus"
import {
  isCompletedByLimit,
  isOneTimeDone,
  isOneTimeRunning,
  scheduleRecheckDelay,
} from "@/components/workflows/runBudget"
import {
  ActionRow,
  cardBox,
  cardTitle,
  DeleteAction,
  helperText,
  PrimaryAction,
  SecondaryAction,
  TextAction,
} from "@/components/workflows/WorkflowActions"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import {
  useAutomationsList,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import { useAuth } from "@/hooks/useAuth"
import {
  useDeleteRecipe,
  useRecipe,
  useRecipesList,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { msg, T, useT, Var } from "@/i18n"
import { isRecipeDeleted } from "@/lib/deletedRecipes"
import { notifyError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import { hasErrorStatus } from "@/types/errors"
import type { InputParam, RecipeRun } from "@/api/recipes"
import { inputLabel } from "@/components/workflows/workflowInputs"
import { useWorkflowCallersWarning } from "@/components/workflows/useWorkflowCallersWarning"
import { inputsToCollect, parseInput } from "./workflowInputs"
import { GenUIField } from "./GenUIFields"
import {
  emptyTypedDraft,
  isTypedInput,
  liveTypedDraft,
  toGenUIInput,
  typedAnswer,
  type TypedDraft,
  typedProblem,
} from "@/components/workflows/typedInputs"
import { type WorkflowCardData } from "./workflowCardProtocol"

// The editor is the whole Workflows editor; load it only when Edit is pressed.
const WorkflowEditDialog = lazy(() => import("./WorkflowEditDialog"))

// Tool-card stamps are strings. A malformed sibling list must not hide the
// primary run or turn an arbitrary string into an API path.
function overlappingRuns(raw?: string | null): string[] {
  if (!raw) return []
  try {
    const ids: unknown = JSON.parse(raw)
    return Array.isArray(ids)
      ? ids.filter(
          (id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,180}$/.test(id)
        )
      : []
  } catch {
    return []
  }
}

export const WorkflowCard: Component<{
  card: WorkflowCardData
  /** Source and limitations of a workflow imported in this chat. */
  importDetails?: JSX.Element
  importInvocation?: string
  // Set when a proposal card became this card by being applied, so the
  // heading says what just happened instead of a bare "Workflow".
  applied?: "created" | "updated"
  // The input values the proposal card collected, sent with Run now.
  runInputs?: Record<string, unknown>
  // One sentence on what an edit made from chat changed.
  change?: string
  // The workflow's updatedAt right after that edit. While the workflow still
  // carries it the card says what was changed and offers Undo; once anything
  // else has changed the workflow it is an ordinary live card again.
  appliedAt?: string
  // Puts the workflow back as it was before the edit. It gets the schedule row
  // the workflow has now, and resolves false when it could not.
  onUndo?: (currentAutomationId?: string) => Promise<boolean>
  // The tool call that drew this card, sent with Run now so the backend
  // writes the run into the stored card.
  toolCallId?: string
  // The run Run now started last, from the stored card: followed again after
  // a reload. Defaults to the card's own lastRunId.
  lastRunId?: string
}> = (props) => {
  const t = useT()
  // A saved workflow's card is history, and a chat can hold many of them. Its
  // name, schedule and buttons follow edits made here through invalidation and
  // edits made elsewhere on mount or focus; a run it started polls by itself.
  const recipes = useRecipesList({ poll: () => false })
  const isOwnSchedule = (a: Automation) =>
    a.id === props.card.automationId ||
    (a.executionMode === "recipe" && a.recipeId === props.card.recipeId)
  // A scheduled run changes the schedule with nobody pressing anything, so the
  // card reads the list again when its own next run is due, and not before.
  const automations = useAutomationsList({
    poll: (list) => {
      const own = untrack(() => list?.automations.find(isOwnSchedule))
      return own ? scheduleRecheckDelay(own, Date.now()) : false
    },
  })
  const setEnabled = useSetAutomationEnabled()
  // Quiet: the card follows the run inline, so the hook's toast would repeat it.
  const runNow = useRunRecipeNow({ quiet: true })
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const scope = () =>
    JSON.stringify([
      user()?.uid,
      props.card.kgId,
      props.card.recipeId,
      props.toolCallId,
    ])
  const storedRunId = () => props.lastRunId || props.card.lastRunId || ""
  const siblings = createMemo(() =>
    overlappingRuns(props.card.overlappingRunIds)
  )
  const [localRun, setLocalRun] = createSignal<{
    id: string
    scope: string
    previous: string
    siblings: string[]
  }>()
  // A server stamp wins, including one where this start was overtaken by a
  // newer launch in another tab and is already an older sibling.
  const unstamped = () => {
    const local = localRun()
    const latest = storedRunId()
    if (
      local?.scope !== scope() ||
      local.id === latest ||
      siblings().includes(local.id)
    )
      return
    // A delayed stamp for the previous local launch can arrive first.
    if (local.previous === latest || local.siblings.includes(latest))
      return local
  }
  const runId = () => unstamped()?.id ?? storedRunId()
  const runIds = createMemo(() => {
    const latest = runId()
    if (!latest) return []
    const older = new Set(unstamped()?.siblings ?? siblings())
    older.delete(latest)
    return [...older, latest]
  })
  const [starting, setStarting] = createSignal(false)
  const delRecipe = useDeleteRecipe()
  const [editing, setEditing] = createSignal(false)
  // The user and workflow the open question is about: it goes away when the
  // card shows another one, which Delete would act on.
  const [confirmingScope, setConfirmingScope] = createSignal("")
  const confirmingDelete = () => confirmingScope() === recipeScope()
  const callersWarning = useWorkflowCallersWarning()
  const [brokenCallers, setBrokenCallers] = createSignal("")
  const askToDelete = async () => {
    const scope = recipeScope()
    const warning = await callersWarning(props.card.recipeId)
    if (warning === null || recipeScope() !== scope) return
    setBrokenCallers(warning)
    setConfirmingScope(scope)
  }
  const [deleting, setDeleting] = createSignal(false)
  // Schedules this card deleted, or found already gone, by id. Only these are
  // hidden while the list catches up: another schedule for the same workflow
  // (a replacement) still shows, and is still deleted with the workflow.
  const [removedSchedules, setRemovedSchedules] = createSignal<string[]>([])
  // The list is being re-read after a removal. Until it lands, a replacement
  // schedule may exist unseen, so the card can't be edited as one without.
  const [rereadingSchedules, setRereadingSchedules] = createSignal(false)
  // This card deleted the workflow: it says so before the list is re-read.
  // Scoped to the current user + recipe so card reuse never carries a stale
  // deletion flag across workflows or accounts.
  const recipeScope = () => `${user()?.uid ?? ""}:${props.card.recipeId}`
  const [deletedHereScope, setDeletedHereScope] = createSignal("")
  const deletedHere = () => deletedHereScope() === recipeScope()
  const deletedBySession = () =>
    isRecipeDeleted(user()?.uid, props.card.recipeId)
  // Latches an authoritative 404 confirmation for this user + recipe so later
  // background polls of the workflows list never flicker the card back to live.
  const [confirmedDeletedScope, setConfirmedDeletedScope] = createSignal("")

  // The workflow in the active workspace's list, when listed.
  const listed = createMemo(() =>
    latestQueryData(recipes)?.recipes.find((r) => r.id === props.card.recipeId)
  )
  // Latch verification once the active workspace's list has settled fresh
  // without this workflow. Keeping useRecipe enabled across subsequent 30s
  // list polls avoids both dropping a fetched cross-space recipe's live
  // inputSchema while the list refetches and re-triggering a terminal 403.
  const [probingScope, setProbingScope] = createSignal("")
  const listSettledAbsent = createMemo(
    () =>
      recipes.isSuccess && !recipes.isFetching && !recipes.isStale && !listed()
  )
  createEffect(
    () => ({
      scope: recipeScope(),
      listed: !!listed(),
      absent: listSettledAbsent(),
    }),
    ({ scope, listed: isListed, absent }) => {
      if (isListed) {
        setProbingScope((prev) => (prev === scope ? "" : prev))
        return
      }
      if (absent) setProbingScope(scope)
    }
  )
  // The live schedule when the active workspace lists it; otherwise the
  // snapshot the backend drew the card with.
  const schedule = createMemo(() => {
    // Removed from this card a moment ago: the list may not have caught up.
    const removed = removedSchedules()
    return latestQueryData(automations)?.automations.find(
      (a) => !removed.includes(a.id) && isOwnSchedule(a)
    )
  })
  // Then only its creator can load, change or start the workflow: the card shows
  // why it is paused and opens the page, nothing else.
  const creatorInactive = () => {
    const live = schedule()
    return live !== undefined && waitsForCreator(live)
  }
  // Absence from the active workspace's cached list is NOT proof of deletion:
  // the list can be stale or refetching right after Save/Import, or this card
  // can belong to another workspace. Only once the list has settled fresh
  // without the workflow do we verify via GET /recipes/{id}; only an
  // authoritative 404 (or an explicit delete event) marks the card deleted.
  const verifyRecipeId = createMemo(() => {
    const scope = recipeScope()
    if (
      deletedHere() ||
      deletedBySession() ||
      confirmedDeletedScope() === scope ||
      listed() ||
      creatorInactive()
    )
      return undefined
    return probingScope() === scope || listSettledAbsent()
      ? props.card.recipeId
      : undefined
  })
  const recipeQuery = useRecipe(verifyRecipeId)
  const fetchedRecipe = createMemo(() => {
    const r = latestQueryData(recipeQuery)
    return r && r.id === props.card.recipeId ? r : undefined
  })
  // If a workflow that was present in the list disappears on a later fresh
  // refresh (e.g. deleted in another tab), invalidate any cached single-recipe
  // entry so the 404 verification asks the server instead of trusting cache.
  let lastListedScope = ""
  createEffect(
    () => ({
      scope: recipeScope(),
      id: props.card.recipeId,
      ready: recipes.isSuccess && !recipes.isFetching && !recipes.isStale,
      present: !!listed(),
    }),
    ({ scope, id, ready, present }) => {
      if (!ready) return
      if (present) {
        lastListedScope = scope
        setConfirmedDeletedScope((prev) => (prev === scope ? "" : prev))
        return
      }
      if (lastListedScope === scope) {
        lastListedScope = ""
        void queryClient.invalidateQueries({ queryKey: ["recipe", id] })
      }
    }
  )
  const verifiedNotFound = createMemo(
    () =>
      !!verifyRecipeId() &&
      !recipeQuery.isFetching &&
      recipeQuery.isError &&
      hasErrorStatus(recipeQuery.error, 404)
  )
  createEffect(
    () => ({
      scope: recipeScope(),
      notFound: verifiedNotFound(),
    }),
    ({ scope, notFound }) => {
      if (notFound) setConfirmedDeletedScope(scope)
    }
  )

  // Deleted since the card was drawn: nothing left to run, open or pause.
  const deleted = createMemo(
    () =>
      deletedHere() ||
      deletedBySession() ||
      (!listed() &&
        !creatorInactive() &&
        (confirmedDeletedScope() === recipeScope() || verifiedNotFound()))
  )
  // The saved workflow as it is now; a rename or a new description since the
  // card was drawn shows here, the snapshot only until the workflow has loaded.
  const saved = createMemo(() => listed() ?? fetchedRecipe())
  const name = () => saved()?.name || props.card.name
  const description = () =>
    saved() ? saved()!.description : props.card.description
  // The schedule went but the workflow didn't: say so, and don't delete the
  // schedule a second time on the retry.
  const scheduleRemoved = () => removedSchedules().length > 0 && !schedule()
  // Judged again on every read: a run that is never recorded runs out of time
  // without the schedule changing.
  const oneTimeRunning = createMemo(() => {
    const live = schedule()
    return (
      !!live &&
      isOneTimeRunning(
        live,
        Math.max(automations.dataUpdatedAt ?? 0, Date.now())
      )
    )
  })
  const state = createMemo(() => {
    const live = schedule()
    if (live) {
      if (live.enabled) return "active"
      // Turned off by the server because it was done, not by a person.
      if (isCompletedByLimit(live)) return "completed"
      if (isOneTimeDone(live)) return "finished"
      return oneTimeRunning() ? "active" : "paused"
    }
    if (scheduleRemoved()) return "manual"
    return props.card.state
  })
  // The snapshot's id stands in only until this card has removed a schedule.
  // After that the list is the only word on what is live: a retry must not
  // delete a schedule by an id the card never saw listed.
  const automationId = () =>
    schedule()?.id ??
    (removedSchedules().length === 0 ? props.card.automationId : undefined)
  // When it runs, from the live schedule when there is one: an edit made on
  // the workflow's page since the card was drawn must show here too.
  const when = createMemo(() => {
    const live = schedule()
    if (!live) return props.card.schedule
    if (live.triggerType === "event") return t(msg("When an event arrives"))
    if (live.triggerType === "once")
      return live.runAt ? fmtShortDateTime(live.runAt) : props.card.schedule
    return formatCron(live.cronExpr, live.timezone)
  })

  // Inputs the workflow requires that nothing has a value for yet: asked for
  // here, because a run started without them is refused.
  const toCollect = createMemo(() =>
    inputsToCollect(saved()?.inputSchema ?? [], props.runInputs)
  )
  const [inputText, setInputText] = createSignal<Record<string, string>>({})
  // An input that is a choice, a date or long text is asked with the form
  // field a card asks with, and holds its answer here.
  const [drafts, setDrafts] = createSignal<Record<string, TypedDraft>>({})
  const draftFor = (p: InputParam): TypedDraft =>
    liveTypedDraft(p, drafts()[p.name] ?? emptyTypedDraft)
  const setDraft = (p: InputParam, patch: Partial<TypedDraft>) =>
    setDrafts((d) => ({
      ...d,
      [p.name]: {
        ...liveTypedDraft(p, d[p.name] ?? emptyTypedDraft),
        ...patch,
      },
    }))
  // Why a field's answer cannot be used, said under it: Run stays off until
  // it is fixed, and a disabled button explains nothing. Nothing given yet is
  // not said; the field already shows it is required.
  const typedError = (p: InputParam): string | undefined => {
    switch (typedProblem(p, draftFor(p), true)) {
      case "otherEmpty":
        return t(msg("Say what the other answer is, or pick a listed one."))
      case "tooLow":
        return t(msg("Use {{min}} or more."), { min: p.min ?? 0 })
      case "tooHigh":
        return t(msg("Use {{max}} or less."), { max: p.max ?? 0 })
      default:
        return undefined
    }
  }
  const runInputs = createMemo(() => {
    const out: Record<string, unknown> = { ...props.runInputs }
    for (const p of toCollect()) {
      const v = isTypedInput(p)
        ? typedProblem(p, draftFor(p), true)
          ? undefined
          : typedAnswer(p, draftFor(p))
        : parseInput(p, inputText()[p.name] ?? "")
      if (v !== undefined) out[p.name] = v
    }
    return out
  })
  const missingInputs = () =>
    toCollect().some((p) => runInputs()[p.name] === undefined)

  const onRun = async () => {
    if (starting() || missingInputs()) return
    const source = scope()
    const previous = runIds()
    setStarting(true)
    try {
      const inputs = runInputs()
      const run = await runNow.mutate({
        id: props.card.recipeId,
        kgId: props.card.kgId,
        ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
        savedCardToolCallId: props.toolCallId,
      })
      if (source !== scope()) return
      // Keep already-mounted questions and their drafts until the updated
      // card arrives. A just-started run may still be loading its first poll.
      const active = previous.filter((id) => {
        const cached = queryClient.getQueryData<RecipeRun>([
          "recipe-run",
          id,
          user()?.uid,
        ])
        return cached
          ? ACTIVE_RUN_STATUSES.has(cached.status)
          : runIds().includes(id)
      })
      setLocalRun({
        id: run.id,
        previous: storedRunId(),
        scope: source,
        siblings: active,
      })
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
    automations.isSuccess &&
    !rereadingSchedules() &&
    (!!schedule() || !automationId())

  const onDelete = async () => {
    setDeleting(true)
    try {
      // The schedule first, so a failure never leaves a schedule pointing at
      // a deleted workflow. Quietly: the workflow toast says it all.
      const uid = user()?.uid
      if (!uid) {
        // Signed out since the card was drawn: nothing was deleted, say so.
        notifyError(new Error("workflow card: delete without a user"), t, {
          operation: t(msg("Couldn't delete the workflow")),
          where: "Chat › workflow card",
        })
        return
      }
      const id = automationId()
      if (id) {
        const r = await deleteAutomation(uid, id)
        // Already gone (removed elsewhere since the card was drawn) is as good
        // as removed: carry on to the workflow.
        if (r.err && !hasErrorStatus(r.err, 404)) {
          notifyError(r.err, t, {
            operation: t(msg("Couldn't delete the workflow")),
            where: "Chat › workflow card",
          })
          return
        }
        setRemovedSchedules((ids) => [...ids, id])
        setRereadingSchedules(true)
        void queryClient
          .invalidateQueries({ queryKey: ["automations"] })
          .finally(() => setRereadingSchedules(false))
      }
      await delRecipe.mutate(props.card.recipeId)
      setDeletedHereScope(recipeScope())
    } catch {
      // The hook already reported the error with its reference.
    } finally {
      setDeleting(false)
    }
  }

  // A schedule that is done, or on its only run, has nothing left to pause.
  const canToggle = () =>
    !oneTimeRunning() && (state() === "active" || state() === "paused")
  const onToggle = () => {
    const id = automationId()
    if (!id) return
    setEnabled.mutate({ id, enabled: state() === "paused" })
  }

  // Whether the edit this card reports is still the last thing that happened
  // to the workflow. Until the list has loaded it is taken to be.
  const editStands = () => {
    if (!props.appliedAt) return true
    const now = saved()?.updatedAt
    return !now || Date.parse(now) === Date.parse(props.appliedAt)
  }
  const [undoing, setUndoing] = createSignal(false)
  const [undone, setUndone] = createSignal(false)
  const canUndo = () =>
    !!props.onUndo &&
    !!props.appliedAt &&
    !!saved() &&
    editStands() &&
    !undone()
  const undo = async () => {
    if (!props.onUndo || undoing()) return
    setUndoing(true)
    try {
      if (await props.onUndo(automationId())) setUndone(true)
    } finally {
      setUndoing(false)
    }
  }

  return (
    <div class={cn("my-2 wrap-anywhere", cardBox)}>
      <div class="flex items-start gap-3">
        <Workflow size={18} class="mt-0.5 text-muted-foreground" />
        <div class="min-w-0 flex-1">
          <p class={cn(helperText, "flex flex-wrap items-center gap-x-3")}>
            <Show
              when={props.applied && editStands() && !undone()}
              fallback={
                <Show
                  when={undone()}
                  fallback={
                    <Show
                      when={props.card.alreadyExists}
                      fallback={<T>Workflow</T>}
                    >
                      <T>You already have this workflow</T>
                    </Show>
                  }
                >
                  <span role="status">
                    <T>Change undone</T>
                  </span>
                </Show>
              }
            >
              {props.applied === "updated" ? (
                <T>Workflow updated</T>
              ) : (
                <T>Workflow saved</T>
              )}
            </Show>
            <Show when={canUndo()}>
              <TextAction
                data-workflow-undo
                disabled={undoing()}
                onClick={() => void undo()}
              >
                <Show when={undoing()} fallback={<T>Undo</T>}>
                  <T>Undoing…</T>
                </Show>
              </TextAction>
            </Show>
          </p>
          <h3 class={cardTitle}>{name()}</h3>
          {props.importDetails}
          <Show when={props.change && editStands() && !undone()}>
            <p class="mt-1 text-sm" data-workflow-change>
              {props.change}
            </p>
          </Show>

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
                <Show
                  when={!creatorInactive()}
                  fallback={t(attentionFor(schedule()!)!.summary)}
                >
                  <T>Paused</T> · <T>won't run until you resume it</T>
                </Show>
              </Show>
              <Show when={state() === "finished"}>
                <T>Finished</T> · {when()}
              </Show>
              <Show when={state() === "completed"}>
                <T>Completed</T> · {when()}
              </Show>
              <Show when={state() === "manual"}>
                <Show
                  when={props.importInvocation && name() === props.card.name}
                  fallback={<T>Runs when you start it</T>}
                >
                  <T>
                    Say “<Var>{props.importInvocation}</Var>”
                  </T>
                </Show>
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
                    <Show when={brokenCallers()}> {brokenCallers()}</Show>
                  </p>
                  <ActionRow class="mt-2">
                    <DeleteAction disabled={deleting()} onClick={onDelete}>
                      <Show when={deleting()} fallback={<T>Delete workflow</T>}>
                        <T>Deleting…</T>
                      </Show>
                    </DeleteAction>
                    <SecondaryAction
                      disabled={deleting()}
                      onClick={() => setConfirmingScope("")}
                    >
                      <T>Keep it</T>
                    </SecondaryAction>
                  </ActionRow>
                </div>
              }
            >
              <Show when={toCollect().length > 0}>
                <div class="mt-3 grid gap-2 sm:grid-cols-2">
                  <For each={toCollect()}>
                    {(p) => (
                      <Show
                        when={!isTypedInput(p)}
                        fallback={
                          <div class="sm:col-span-2">
                            <GenUIField
                              input={toGenUIInput(p, { required: true })}
                              values={draftFor(p).values}
                              otherText={draftFor(p).otherText}
                              error={typedError(p)}
                              disabled={starting()}
                              onChange={(values) => setDraft(p, { values })}
                              onOtherChange={(otherText) =>
                                setDraft(p, { otherText })
                              }
                            />
                          </div>
                        }
                      >
                        <label class="flex flex-col gap-1 text-xs">
                          <span class="font-medium text-foreground">
                            {inputLabel(p)}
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
                      </Show>
                    )}
                  </For>
                </div>
              </Show>

              <ActionRow class="mt-3" aria-live="polite">
                {/* The workflow exists, so opening it is the next step; running
                    it from here stays one click away. */}
                <PrimaryAction
                  onClick={() =>
                    openWorkflowTarget(
                      creatorInactive()
                        ? { automationId: schedule()!.id }
                        : {
                            recipeId: props.card.recipeId,
                            runId: runId() || undefined,
                          }
                    )
                  }
                >
                  <T>Open</T>
                </PrimaryAction>
                <Show when={!creatorInactive()}>
                  <SecondaryAction
                    onClick={onRun}
                    disabled={starting() || missingInputs()}
                  >
                    <Show when={starting()} fallback={<T>Run now</T>}>
                      <Loader2
                        size={14}
                        class="animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />{" "}
                      <T>Starting…</T>
                    </Show>
                  </SecondaryAction>
                  <Show when={canToggle() && automationId()}>
                    <SecondaryAction
                      disabled={setEnabled.isPending}
                      onClick={onToggle}
                    >
                      <Show when={state() === "paused"} fallback={<T>Pause</T>}>
                        <T>Resume</T>
                      </Show>
                    </SecondaryAction>
                  </Show>
                  {/* Edit and Delete happen here, over the chat: neither leaves
                      the conversation. */}
                  <Show when={canEdit()}>
                    <SecondaryAction onClick={() => setEditing(true)}>
                      <T>Edit</T>
                    </SecondaryAction>
                  </Show>
                  <DeleteAction onClick={askToDelete}>
                    <T>Delete</T>
                  </DeleteAction>
                </Show>
              </ActionRow>
            </Show>

            <For each={runIds()}>
              {(id) => (
                <InlineRunStatus recipeId={props.card.recipeId} runId={id} />
              )}
            </For>

            {/* Its own boundaries: loading the editor must not suspend the
                chat, and an editor that fails to load must not take the
                chat down with it. */}
            <Show when={editing()}>
              <Errored
                fallback={
                  <div class="mt-3" role="alert">
                    <p class="text-sm">
                      <T>Couldn't open the editor. Try again in a moment.</T>
                    </p>
                    <SecondaryAction
                      class="mt-2"
                      onClick={() => setEditing(false)}
                    >
                      <T>Dismiss</T>
                    </SecondaryAction>
                  </div>
                }
              >
                <Loading>
                  <WorkflowEditDialog
                    recipeId={props.card.recipeId}
                    automation={schedule()}
                    onClose={() => setEditing(false)}
                  />
                </Loading>
              </Errored>
            </Show>
          </Show>
        </div>
      </div>
    </div>
  )
}
