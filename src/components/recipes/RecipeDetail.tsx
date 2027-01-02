import { useCreditCost } from "@/hooks/usePlanCost"
import { registerSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { downloadSkill, guideSkill } from "@/lib/skillMarkdown"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useAutomationTools } from "@/hooks/useAutomations"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { toast } from "@/lib/toast"
import { notifyError } from "@/lib/errors"
import { hasErrorStatus } from "@/types/errors"
import { stepDescription } from "@/components/recipes/stepDescription"
import { ChevronRight } from "lucide-solid"
import type { Automation } from "@/api/automations"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  onSettled,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import {
  emptyRunTone,
  failedStepsLabel,
  isFirstCompletedRun,
  runInputLines,
  runInputSummary,
  type RunSortOrder,
  runTime,
  sortRuns,
} from "./runPresentation"
import {
  decisionOutcome,
  foundNothing,
  type InputParam,
  type Recipe,
  type RecipeRun,
  type StepCondition,
} from "@/api/recipes"
import { Input } from "@/components/ui/input"
import {
  useDeleteRecipe,
  usePreauthorizeRecipeStep,
  useRecipe,
  useRecipeRuns,
  useRunRecipeNow,
  useSetRecipeArchived,
} from "@/hooks/useRecipes"
import { msg, Plural, T, useT, Var } from "@/i18n"
import {
  fmtDateTime,
  fmtShortDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { ConnectAppButton } from "@/components/workflows/ConnectAppButton"
import { GoalText } from "@/components/workflows/GoalText"
import {
  humanizeInputName,
  inputLabel,
  unknownInputRefs,
} from "@/components/workflows/workflowInputs"
import { RunHistorySort } from "@/components/workflows/RunHistorySort"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import {
  ActionRow,
  BackAction,
  cardBox,
  DeleteAction,
  fieldControl,
  fieldLabel,
  fieldStack,
  helperText,
  insetBox,
  itemTitle,
  PrimaryAction,
  SecondaryAction,
  sectionHeading,
  sectionStack,
  viewStack,
  viewTitle,
} from "@/components/workflows/WorkflowActions"
import {
  missingApps,
  stepToolNames,
  usesConnectableApp,
} from "@/components/workflows/workflowConnections"
import { useStartGuide } from "@/components/workflows/startGuide"
import { GenUIField } from "@/components/chat-message/GenUIFields"
import {
  isTypedInput,
  liveTypedDraft,
  toGenUIInput,
  typedAnswer,
  type TypedDraft,
  typedDraftFrom,
  typedProblem,
} from "@/components/workflows/typedInputs"
import { latestQueryData } from "@/lib/queryData"
import { cn } from "@/lib/utils"
import { showTechnicalDetails } from "@/components/workflows/technicalDetails"
import {
  calledWorkflowText,
  runTriggerLabel,
  stepKindLabel,
} from "./recipeLabels"
import { createWorkflowDirectory, knownWorkflow } from "./workflowDirectory"
import { WorkflowEditor } from "@/components/workflows/WorkflowEditor"
import { isOneTimeDone } from "@/components/workflows/runBudget"
import { waitsForCreator } from "@/components/workflows/workflowAttention"
import { WorkflowSchedules } from "@/components/workflows/WorkflowSchedules"
import { WorkflowStatusCard } from "@/components/workflows/WorkflowStatusCard"
import { deleteWorkflowText } from "@/components/workflows/deleteWorkflowText"
import { useWorkflowCallersWarning } from "@/components/workflows/useWorkflowCallersWarning"
import { workflowEditSeed } from "@/components/workflows/workflowEditSeed"
import { RecipeIssues } from "./RecipeIssues"
import { RecipeWarnings } from "./RecipeWarnings"
import { CONDITION_OP_LABELS } from "./conditionText"
import {
  RecipeCanvas,
  recipeToCanvasEdges,
  recipeToCanvasNodes,
} from "./RecipeCanvas"

/**
 * RecipeDetail shows one recipe's steps and run history, with Run now / Edit /
 * Delete. Selecting a run opens RecipeRunDetail (via onSelectRun).
 */
// conditionSummary renders a step's run-only-if gate as a compact one-liner,
// e.g. `if spec ≠ "SKIP" → skip step` or `if gathered.count > 0 → stop run`.
function conditionSummary(
  c: StepCondition,
  t: ReturnType<typeof useT>
): string {
  const glyphs: Record<string, string> = {
    equals: "=",
    not_equals: "≠",
    contains: msg("contains"),
    not_contains: msg("lacks"),
    exists: msg("exists"),
    not_exists: msg("missing"),
    gt: ">",
    lt: "<",
    truthy: CONDITION_OP_LABELS.truthy,
    falsy: CONDITION_OP_LABELS.falsy,
  }
  const op = t(glyphs[c.op] ?? c.op)
  const value = c.value ? ` "${c.value}"` : ""
  const otherwise =
    c.otherwise === "stop"
      ? t(msg("stop run"))
      : c.otherwise === "skip_run"
        ? t(msg("skip run quietly"))
        : t(msg("skip step"))
  return t(msg("if {{key}} {{condition}} · else {{otherwise}}"), {
    key: c.key,
    condition: `${op}${value}`,
    otherwise,
  })
}

export const RecipeDetail: Component<{
  recipe: Recipe
  // Undefined means the automation list has not loaded. Editing while it is
  // unknown could mistake an existing schedule for a new one.
  schedules?: Automation[]
  schedulesError?: boolean
  onRetrySchedules?: () => void
  // Reads the schedules again before Edit seeds from them. undefined = the read
  // failed, so the editor does not open.
  onRefreshSchedules?: () => Promise<Automation[] | undefined>
  onBack: () => void
  onSelectRun: (runId: string) => void
  // The run history's order when the page opens, and each change to it, so
  // coming back from a run finds the list as it was.
  initialRunOrder?: RunSortOrder
  onRunOrderChange?: (order: RunSortOrder) => void
  // A schedule's own run, for one that never started a run of the workflow.
  onSelectScheduleRun?: (automationId: string, runId: string) => void
  // Asks first, then removes one of several schedules.
  onRemoveSchedule?: (schedule: Automation) => void
  onDeleted: () => void
  // The editor opened over this page, or closed back to it.
  onPageChange?: () => void
  onArchived?: () => void
  // The workflow was deleted elsewhere, and the edits made here were kept as
  // this new one.
  onSavedAsNew?: (recipeId: string) => void
  // Opened by Run now elsewhere: the page starts with its inputs form open.
  askInputs?: boolean
  onInputsClosed?: () => void
  writable?: boolean
}> = (props) => {
  const t = useT()
  const fmtCost = useCreditCost()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [editing, setEditing] = createSignal(false)
  // The page and its editor swap in place, so each starts at its top.
  createEffect(editing, (_, previous) => {
    if (previous !== undefined) props.onPageChange?.()
  })
  const [showInputs, setShowInputs] = createSignal(
    untrack(() => props.askInputs ?? false)
  )
  createEffect(showInputs, (open) => {
    if (!open) props.onInputsClosed?.()
  })
  // The full recipe the form edits — snapshotted at Edit-click time so the form
  // is NEVER seeded from the partial list row (which omits steps/edges/inputs);
  // seeding from that and saving would wipe the whole graph.
  const [editSnapshot, setEditSnapshot] = createSignal<Recipe | null>(null)
  const [editSchedule, setEditSchedule] = createSignal<Automation>()
  // The recipe whose last fresh read still found several schedules. The cached
  // count alone may be stale, so the message waits for this when a read exists.
  const [ambiguousFor, setAmbiguousFor] = createSignal<string>()
  // The workflow this page is for. Opened from cached data, the page is made
  // while the selection behind `props.recipe` is still being applied, and a
  // memo that also reads a query with `latest()` then gets the selection from
  // before it: none. That crashed the page (DITTO-5361), so fall back to the
  // workflow it was opened with.
  const openedWith = untrack(() => props.recipe)
  const row = (): Recipe =>
    (props.recipe as Recipe | null | undefined) ?? openedWith
  // For work that waited on a request: the page closed, or shows another one.
  const leftPageOf = (id: string) =>
    (props.recipe as Recipe | null | undefined)?.id !== id
  // The list omits steps/edges, so fetch the full recipe for the flow graph and
  // step bodies — falling back to the list row for read-only display only
  // (never for editing). InputSchema is present on list rows so the list-level
  // run affordance can route parameterized workflows here first.
  const detail = useRecipe(() => row().id)
  const recipe = () => (detail.isSuccess ? detail.data : row())
  const startGuide = useStartGuide()
  // A guide is a workflow that runs as a conversation. That is what decides
  // how this page reads, not whether its instructions are in hand: the list
  // row this opens from says it is a guide but has no steps yet.
  const [exportError, setExportError] = createSignal("")
  const exportableGuide = () =>
    detail.isSuccess ? guideSkill(detail.data) : null
  const isGuide = () => recipe()?.runsInChat === true
  // A guide's one step holds what Ditto follows in the conversation.
  const guideInstructions = () =>
    isGuide()
      ? ((recipe().steps ?? [])
          .find((s) => s.kind === "agentic")
          ?.goal?.trim() ?? "")
      : ""
  const runs = useRecipeRuns(() => row().id, { watch: true })
  const activeGraph = useActiveGraphState()
  // Deleted elsewhere: the page says so itself.
  const runNow = useRunRecipeNow({ quietGone: true })
  const del = useDeleteRecipe()
  const callersWarning = useWorkflowCallersWarning()
  const setArchived = useSetRecipeArchived({ quietGone: true })
  const preauthorize = usePreauthorizeRecipeStep()
  // It runs in the name of someone who isn't active: the server lets nobody
  // else change or start it.
  const waiting = () => (props.schedules ?? []).some(waitsForCreator)
  const isWritable = () => (props.writable ?? true) && !waiting()
  const isArchived = () => Boolean(recipe().archivedAt)

  // An app can be disconnected after the workflow was saved. Runs then leave
  // its tools out without saying so, so the step says what is missing.
  // Runs use the owner's apps, so only the owner is told: anyone else's
  // catalog says nothing about this workflow. The catalog is large, so it is
  // read only when a step names an app.
  const auth = useAuth()
  // Write access must not decide the request. It is read with `latest()`, and
  // a query mounted while the access list refetches (a cold load of a workflow
  // link) then builds its options on that provisional read. Solid serves them
  // as `undefined`, and the query crashes the page (DITTO-4313).
  const readsApps = createMemo(
    () =>
      recipe().userId === auth.user()?.uid &&
      !isArchived() &&
      !isGuide() &&
      usesConnectableApp((recipe().steps ?? []).flatMap(stepToolNames))
  )
  const toolCatalog = useAutomationTools(readsApps)
  const missingAppsFor = (step: Recipe["steps"][number]) => {
    if (!readsApps() || !isWritable()) return []
    // An empty catalog is one that has not loaded, not a lost app. Reading the
    // last answer keeps a slow catalog refresh from holding up the page.
    const tools = latestQueryData(toolCatalog)?.tools ?? []
    return tools.length > 0
      ? missingApps(
          stepToolNames(step),
          tools.map((tool) => tool.name)
        )
      : []
  }

  // Guarded: an unguarded runs.data read in render scope would suspend the whole
  // surface while the first fetch is pending. A later poll that is under way or
  // failed leaves the last answer up.
  const runsList = () => latestQueryData(runs)?.runs ?? []
  // What the Status card sums up: when it changes, the card reads again.
  const statusBasis = createMemo(() =>
    // Not `isSuccess`: a poll that failed once must not lose the comparison.
    latestQueryData(runs) && props.schedules
      ? JSON.stringify([
          runsList().map((r) => [r.id, r.status]),
          props.schedules.map((s) => [s.id, s.updatedAt]),
        ])
      : undefined
  )
  const scheduleDone = () =>
    !!props.schedules?.length && props.schedules.every(isOneTimeDone)
  // Known, not assumed: the list is also empty while it loads or has failed.
  const guideHasNoRuns = () => runs.isSuccess && runsList().length === 0
  // One list, newest first unless the person picks another order.
  // The pick belongs to one workflow: this page can stay for the next one.
  const [pickedOrder, setPickedOrder] = createSignal<{
    id: string
    order: RunSortOrder
  }>()
  const runOrder = (): RunSortOrder => {
    const picked = pickedOrder()
    return picked?.id === row().id
      ? picked.order
      : (props.initialRunOrder ?? "newest")
  }
  const pickRunOrder = (order: RunSortOrder) => {
    setPickedOrder({ id: row().id, order })
    props.onRunOrderChange?.(order)
  }
  const sortedRuns = createMemo(() => sortRuns(runsList(), runOrder()))

  const inputParams = () => recipe().inputSchema ?? []
  const inputSummary = (run: RecipeRun | undefined) =>
    run ? runInputSummary(runInputLines(run, inputParams(), t)) : ""
  // Inputs a step still reads that the workflow no longer has: it runs, but
  // gets nothing in their place.
  const missingInputsFor = (s: Recipe["steps"][number]) =>
    unknownInputRefs(
      {
        type:
          s.kind === "script"
            ? "script"
            : s.kind === "agentic" || s.kind === "decision"
              ? "agentic"
              : "ask",
        goal: s.goal,
        script: s.script,
        inputMapping: s.inputMapping,
        condition: s.condition,
      },
      inputParams().map((p) => p.name)
    ).map(humanizeInputName)
  // The workflows this one calls, so that its steps can name them.
  const calledIds = createMemo(() =>
    (recipe().steps ?? []).flatMap((s) =>
      s.kind === "subrecipe" && s.control?.recipeId ? [s.control.recipeId] : []
    )
  )
  const directory = createWorkflowDirectory(calledIds)
  const workflowName = (id: string) => knownWorkflow(directory.find(id))?.name
  const canvasNodes = createMemo(() =>
    recipeToCanvasNodes(recipe(), t, workflowName)
  )
  const canvasEdges = createMemo(() => recipeToCanvasEdges(recipe(), t))
  // The flow diagram earns its space only when the workflow branches, loops
  // or runs steps side by side; a straight line is fully told by the list.
  const branches = createMemo(() => {
    const seen = new Set<string>()
    for (const e of canvasEdges()) {
      if ((e.kind ?? "seq") !== "seq") return true
      if (seen.has("o" + e.from) || seen.has("i" + e.to)) return true
      seen.add("o" + e.from)
      seen.add("i" + e.to)
    }
    return false
  })

  // One Edit read at a time. A second click while the first is in flight must
  // not reopen the editor after the person has closed it.
  let editStarting = false
  // `scheduleId`: the one of several schedules to edit the workflow with.
  const startEdit = async (scheduleId?: string) => {
    if (editStarting) return
    editStarting = true
    try {
      // The fully-loaded recipe. The form is never seeded from the partial list
      // row, which lacks steps and edges.
      const full = detail.isSuccess ? detail.data : undefined
      if (!props.schedules || !full) return
      // Taken before the reads below, which are async: the selection may move
      // while they are in flight.
      const recipeId = row().id
      // The cached list can predate a schedule made elsewhere, so its count and
      // its emptiness both prove nothing. Decide from a fresh read. Likewise
      // the workflow: the copy at hand can be older than the name on this page,
      // and saving it would undo what was changed since (DITTO-5237).
      const [read, schedules] = await Promise.all([
        detail.refetch(),
        props.onRefreshSchedules ? props.onRefreshSchedules() : props.schedules,
      ])
      if (leftPageOf(recipeId)) return
      if (read.isError) {
        // Deleted elsewhere: the page says so itself.
        if (!hasErrorStatus(read.error, 404))
          notifyError(read.error, t, {
            operation: t(msg("Couldn't load this workflow")),
            where: "Workflows › edit",
          })
        return
      }
      const loaded = read.data ? snapshot(read.data) : undefined
      if (!schedules || loaded?.id !== recipeId) return
      const picked = schedules.find((s) => s.id === scheduleId)
      // The one picked is gone: the refreshed list shows what is left.
      if (scheduleId && !picked) {
        toast.info(t(msg("This schedule was already removed.")))
        return
      }
      // A read that still finds several schedules says so beside Edit.
      const ambiguous = !picked && schedules.length > 1
      setAmbiguousFor(ambiguous ? recipeId : undefined)
      if (ambiguous) return
      setEditSnapshot(loaded)
      setEditSchedule(picked ?? schedules[0])
      setEditing(true)
    } finally {
      editStarting = false
    }
  }
  // Closing the editor removes the button that was pressed. Focus goes back to
  // Edit, which mounts again with this page, instead of falling to <body>.
  let editButton: HTMLButtonElement | undefined
  let releaseFocus: (() => void) | undefined
  onCleanup(() => releaseFocus?.())
  const stopEdit = () => {
    setEditing(false)
    setEditSnapshot(null)
    setEditSchedule(undefined)
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(() => editButton, {
      preventScroll: true,
    })
  }

  // Closing the form removes the control that had focus. It goes back to Run
  // now, which the form was opened from.
  let runButton: HTMLButtonElement | undefined
  const closeInputs = () => {
    setShowInputs(false)
    releaseFocus?.()
    releaseFocus = holdFocusWhileDropped(() => runButton, {
      preventScroll: true,
    })
  }
  // A run can cost credits, and `isPending` turns true a moment after the
  // press: a second press in between must not start another.
  let runStarting = false
  const startRun = (inputs?: Record<string, unknown>) => {
    if (runStarting) return
    const graph = activeGraph()
    const kgId = recipe().kgId ?? row().kgId
    if (kgId === undefined && !graph.ready) {
      toast.info(t(msg("This space is still loading. Try again.")))
      return
    }
    runStarting = true
    runNow
      .mutate({
        id: row().id,
        kgId: kgId ?? graph.kgID,
        inputs,
      })
      .then((run) => {
        setShowInputs(false)
        // Land on the live run: watching it work is why Run now was pressed.
        props.onSelectRun(run.id)
      })
      // The form stays, with what was typed, so it can be tried again.
      .catch(() => undefined)
      .finally(() => {
        runStarting = false
      })
  }

  // Escape closes the form as Cancel does, before it leaves this page.
  createEffect(
    () => showInputs() && !editing(),
    (open) => {
      if (!open) return
      return registerSettingsEscapeStep(closeInputs)
    }
  )

  // Escape closes the editor as Cancel does, back to this page (DITTO-4480).
  createEffect(editing, (open) => {
    if (!open) return
    return registerSettingsEscapeStep(() => runAfterSurfaceLeave(stopEdit))
  })

  return (
    <Show
      when={!editing()}
      fallback={
        <Show when={editSnapshot()}>
          {(snapshot) => {
            // A one-time seed: the editor is built from the values at Edit-click
            // time, so the reads must not subscribe this callback to later changes.
            const seed = untrack(() =>
              workflowEditSeed(snapshot(), editSchedule())
            )
            return (
              <WorkflowEditor
                seedName={seed.name}
                seedSteps={seed.steps}
                seedInputs={seed.inputs}
                seedDescription={seed.description}
                seedPlan={seed.plan}
                seedAdvancedSpec={seed.advancedSpec}
                seedSchedule={seed.schedule}
                seedRunsInChat={seed.runsInChat}
                seedOwner={seed.owner}
                seedOutputRouting={seed.outputRouting}
                existing={seed.existing}
                onSaved={(saved) => {
                  if (saved.open) props.onSavedAsNew?.(saved.recipeId)
                }}
                onDone={stopEdit}
              />
            )
          }}
        </Show>
      }
    >
      <div class={viewStack}>
        <BackAction onClick={props.onBack}>
          <T>Back to workflows</T>
        </BackAction>

        <Show when={exportError()}>
          <p role="alert" class="text-sm text-destructive">
            {exportError()}
          </p>
        </Show>
        {/* On a phone the actions sit under the title, so a long name has
          the full width. It always shows whole, as on the run page. */}
        <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h3 class={cn(viewTitle, "min-w-0 [overflow-wrap:anywhere]")}>
                {row().name}
              </h3>
              <Show when={isArchived()}>
                <span
                  class="shrink-0 rounded bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
                  data-testid="recipe-archived-badge"
                >
                  <T>Archived</T>
                </span>
              </Show>
            </div>
            <Show when={row().description}>
              <p class="mt-1 text-sm text-muted-foreground">
                {row().description}
              </p>
            </Show>
            <p class={cn("mt-1", helperText)}>
              <Plural
                n={(recipe().steps ?? []).length}
                one="{n} step"
                other="{n} steps"
              />
            </p>
          </div>
          {/* Run now is the page's one filled button. While its inputs
              are being asked for, the form's Run is, so this one goes quiet.
              When archived, Restore replaces Run now. */}
          <ActionRow class="shrink-0">
            <Show
              when={!isArchived()}
              fallback={
                <Show when={isWritable()}>
                  <PrimaryAction
                    disabled={setArchived.isPending}
                    onClick={() => {
                      const id = row().id
                      void setArchived
                        .mutate({ id, archived: false })
                        .catch(() => undefined)
                    }}
                  >
                    <T>Restore</T>
                  </PrimaryAction>
                </Show>
              }
            >
              <Show
                when={showInputs() || waiting()}
                fallback={
                  <Show
                    when={recipe()?.runsInChat}
                    fallback={
                      <PrimaryAction
                        ref={(el: HTMLButtonElement) => {
                          runButton = el
                        }}
                        onClick={() =>
                          inputParams().length > 0
                            ? setShowInputs(true)
                            : startRun()
                        }
                        disabled={runNow.isPending}
                      >
                        <T>Run now</T>
                      </PrimaryAction>
                    }
                  >
                    {/* A guide runs as a conversation: there is no run to
                        start here, so the button opens the chat on it. */}
                    <PrimaryAction
                      onClick={() => startGuide(recipe()?.name ?? "")}
                    >
                      <T>Start in a chat</T>
                    </PrimaryAction>
                  </Show>
                }
              >
                <Show when={!waiting()}>
                  <SecondaryAction
                    aria-expanded="true"
                    onClick={closeInputs}
                    disabled={runNow.isPending}
                  >
                    <T>Run now</T>
                  </SecondaryAction>
                </Show>
              </Show>
              <Show when={isWritable()}>
                <SecondaryAction
                  ref={(el: HTMLButtonElement) => {
                    editButton = el
                  }}
                  // Disabled until the full recipe has loaded — editing a partial
                  // list row (no steps/edges) and saving would wipe the graph.
                  disabled={
                    !detail.isSuccess ||
                    !props.schedules ||
                    // A cached count above one may be stale. With a fresh read
                    // available, Edit tries it and the fresh count decides.
                    (props.schedules.length > 1 && !props.onRefreshSchedules)
                  }
                  onClick={() => void startEdit()}
                >
                  <T>Edit</T>
                </SecondaryAction>
                <Show
                  when={
                    props.schedules &&
                    (props.onRefreshSchedules
                      ? ambiguousFor() === row().id
                      : props.schedules.length > 1)
                  }
                >
                  <p class={helperText}>
                    <T>
                      This workflow has multiple schedules. Edit it from the
                      schedule you want to change.
                    </T>
                  </p>
                </Show>
                <Show when={!props.schedules}>
                  <Show
                    when={props.schedulesError}
                    fallback={
                      <p class={helperText} role="status">
                        <T>Loading schedules…</T>
                      </p>
                    }
                  >
                    <p class={helperText} role="alert">
                      <T>Couldn't load schedules. Try again.</T>
                    </p>
                    <SecondaryAction onClick={() => props.onRetrySchedules?.()}>
                      <T>Try again</T>
                    </SecondaryAction>
                  </Show>
                </Show>
              </Show>
            </Show>
            <Show when={isGuide()}>
              <SecondaryAction
                disabled={!exportableGuide()}
                onClick={() => {
                  const skill = exportableGuide()
                  if (!skill) return
                  try {
                    downloadSkill(skill)
                    setExportError("")
                  } catch (error) {
                    setExportError(
                      error instanceof Error
                        ? error.message
                        : "Couldn’t download the guide."
                    )
                  }
                }}
              >
                <T>Download SKILL.md</T>
              </SecondaryAction>
            </Show>
            <Show when={isWritable() && !isArchived()}>
              <SecondaryAction
                disabled={setArchived.isPending}
                onClick={() => {
                  const id = row().id
                  setShowInputs(false)
                  void setArchived
                    .mutate({ id, archived: true })
                    .then(() => {
                      props.onArchived?.()
                    })
                    .catch(() => undefined)
                }}
              >
                <T>Archive</T>
              </SecondaryAction>
            </Show>
            <Show when={isWritable()}>
              <DeleteAction
                title={t(msg("Delete"))}
                aria-label={t(msg("Delete workflow"))}
                onClick={async () => {
                  const id = row().id
                  const warning = await callersWarning(id)
                  if (warning === null || leftPageOf(id)) return
                  showConfirmationDialog({
                    title: t(msg("Delete workflow")),
                    content: deleteWorkflowText(
                      t,
                      row().name,
                      props.schedules?.length ?? 0,
                      warning
                    ),
                    confirmLabel: t(msg("Delete")),
                    variant: "destructive",
                    onConfirm: async () => {
                      await del.mutate(id)
                      props.onDeleted()
                    },
                  })
                }}
              />
            </Show>
          </ActionRow>
        </div>

        {/* What Run now asks for, when the workflow has inputs. Right under the
            button that opens it, whatever the page has to report below. */}
        <Show when={showInputs() && !isArchived()}>
          <RunInputsForm
            params={inputParams()}
            pending={runNow.isPending}
            onRun={startRun}
            onCancel={closeInputs}
          />
        </Show>

        <Show when={isArchived()}>
          <div
            role="status"
            data-testid="recipe-archived-notice"
            class={cn(insetBox, "text-sm text-muted-foreground")}
          >
            <Show
              when={isWritable()}
              fallback={
                <T>
                  This workflow is archived. Ditto keeps its run history, and it
                  cannot run while archived.
                </T>
              }
            >
              <T>
                This workflow is archived. Restore it to run it again. Ditto
                keeps its run history, and linked schedules stay paused until
                you turn them back on.
              </T>
            </Show>
          </div>
        </Show>

        {/* What is certain to fail, and the one click that fixes it. */}
        <RecipeIssues
          issues={recipe().issues ?? []}
          pending={preauthorize.isPending}
          onAllow={(issue) =>
            preauthorize.mutate({
              recipeId: row().id,
              stepId: issue.stepId,
              tools: issue.tools,
            })
          }
        />
        {/* What could be steered into acting without asking. */}
        <RecipeWarnings warnings={recipe().warnings ?? []} />

        {/* Single aggregated status view: owner, delivery/wake, schedule, last run & waiting approvals */}
        <Show when={!isGuide()}>
          <WorkflowStatusCard
            recipeId={row().id}
            onSelectRun={props.onSelectRun}
            basis={statusBasis()}
            latestRun={runsList()[0]}
            inputsFor={(runId) =>
              inputSummary(runsList().find((run) => run.id === runId))
            }
            scheduleDone={scheduleDone()}
          />
        </Show>

        <WorkflowSchedules
          schedules={props.schedules ?? []}
          // Not `isWritable`: one schedule that waits for its creator leaves
          // the others free to pause or remove. Edit opens the whole workflow,
          // which does wait.
          writable={(props.writable ?? true) && !isArchived()}
          onSelectRun={props.onSelectRun}
          onSelectScheduleRun={props.onSelectScheduleRun}
          onEdit={
            waiting() ? undefined : (schedule) => void startEdit(schedule.id)
          }
          onRemove={props.onRemoveSchedule}
        />

        {/* Flow — the same canvas as the editor, read-only (linear draws as a
            simple vertical spine). One step has no flow to draw; the Steps list
            below already shows it. */}
        <Show when={calledIds().length > 0}>
          <directory.Source />
        </Show>
        <Show when={branches()}>
          <section class={sectionStack}>
            <h4 class={sectionHeading}>
              <T>Flow</T>
            </h4>
            <RecipeCanvas
              nodes={canvasNodes()}
              edges={canvasEdges()}
              readOnly
            />
          </section>
        </Show>

        {/* A guide is its instructions: shown as written, not as a step
            squeezed onto two lines. */}
        <Show when={isGuide()}>
          <section class={sectionStack} data-testid="guide-instructions">
            <h4 class={sectionHeading}>
              <T>What Ditto follows</T>
            </h4>
            <Show
              when={guideInstructions()}
              fallback={
                // The list row has no steps: say so while they load, rather
                // than show the page of an ordinary workflow meanwhile.
                <Show
                  when={detail.isError}
                  fallback={
                    <Show when={detail.isPending}>
                      <p class={helperText}>
                        <T>Loading…</T>
                      </p>
                    </Show>
                  }
                >
                  <p class="text-xs text-destructive" role="alert">
                    <T>Couldn't load this guide's instructions.</T>
                  </p>
                </Show>
              }
            >
              {(text) => (
                <div
                  class={cn(
                    "max-h-96 overflow-y-auto text-sm leading-relaxed [&_.markdown-content>:first-child]:!mt-0 [&_.markdown-content>:last-child]:!mb-0",
                    cardBox
                  )}
                >
                  <MarkdownRenderer>{text()}</MarkdownRenderer>
                </div>
              )}
            </Show>
            <p class={helperText}>
              {/* Runs from before it became a guide are listed below. That
                  there are none is only said once that is known. */}
              <Show
                when={guideHasNoRuns()}
                fallback={
                  <T>
                    It runs as a conversation. Start it from any chat by typing
                    @ and its name.
                  </T>
                }
              >
                <T>
                  It runs as a conversation, so there are no runs to list here.
                  Start it from any chat by typing @ and its name.
                </T>
              </Show>
            </p>
          </section>
        </Show>

        {/* Steps overview */}
        <section class={cn(sectionStack, isGuide() && "hidden")}>
          <h4 class={sectionHeading}>
            <T>Steps</T>
          </h4>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <For each={recipe().steps ?? []}>
              {(s, i) => (
                <div class={cn("flex items-start gap-2", cardBox)}>
                  <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                    {i() + 1}
                  </span>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <span class={cn("truncate", itemTitle)}>{s.name}</span>
                      <Show when={showTechnicalDetails()}>
                        <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
                          {t(stepKindLabel(s.kind))}
                        </span>
                      </Show>
                    </div>
                    <Show when={s.condition}>
                      {(c) => (
                        <p class="mt-1 text-xs text-amber-600 dark:text-amber-400">
                          {conditionSummary(c(), t)}
                        </p>
                      )}
                    </Show>
                    <p class={cn("mt-1 line-clamp-2", helperText)}>
                      <Show
                        when={s.kind === "agentic" || s.kind === "decision"}
                        fallback={
                          s.kind === "subrecipe"
                            ? calledWorkflowText(
                                s.control?.recipeId,
                                t,
                                workflowName
                              )
                            : stepDescription(s, t)
                        }
                      >
                        <GoalText
                          text={stepDescription(s, t)}
                          inputs={inputParams()}
                          earlier={(recipe().steps ?? []).slice(0, i())}
                        />
                      </Show>
                    </p>
                    <Show when={missingInputsFor(s).length}>
                      <p class="mt-1 text-xs text-amber-700 dark:text-amber-400">
                        {t(
                          msg(
                            "Mentions an input that no longer exists: {{names}}"
                          ),
                          { names: missingInputsFor(s).join(", ") }
                        )}
                      </p>
                    </Show>
                    {/* Keyed by app: a catalog refresh mid-connect must not
                        remount the button that is waiting on it. */}
                    <For
                      each={missingAppsFor(s)}
                      keyed={(requirement) => requirement.app}
                    >
                      {(requirement) => (
                        <p
                          class="mt-2 text-sm"
                          data-connect-app={requirement().app}
                        >
                          <ConnectAppButton
                            requirement={requirement()}
                            look="text"
                          />{" "}
                          <span class="text-muted-foreground">
                            <T>so this step can use it.</T>
                          </span>
                        </p>
                      )}
                    </For>
                  </div>
                </div>
              )}
            </For>
          </div>
        </section>

        {/* Run history. A guide starts no runs, so it has the section only
            for runs it already had (it was an ordinary workflow before), or
            to say that they could not be loaded. Nearly every guide has
            none, so the section stays out of the way while that loads. */}
        <section
          class={cn(
            sectionStack,
            isGuide() && (runs.isPending || guideHasNoRuns()) && "hidden"
          )}
        >
          <div class="flex items-center justify-between gap-3">
            <h4 class={sectionHeading} id="run-history-heading">
              <T>Run history</T>
            </h4>
            <Show when={runsList().length > 1}>
              <RunHistorySort value={runOrder()} onChange={pickRunOrder} />
            </Show>
          </div>
          {/* isPending must be checked BEFORE reading runs.data: a cold or
              re-keyed query suspends on the .data read and blanks the whole
              Settings surface to its LazyShow skeleton (scroll reset). */}
          <Show
            when={runsList().length > 0}
            fallback={
              <Show
                when={runs.isError}
                fallback={
                  <Show
                    when={runs.isPending}
                    fallback={
                      <p class={helperText}>
                        <Show
                          when={!isArchived()}
                          fallback={<T>No runs yet.</T>}
                        >
                          <T>
                            No runs yet. Click “Run now”, or ask Ditto in chat
                            to run this workflow.
                          </T>
                        </Show>
                      </p>
                    }
                  >
                    <p class={helperText}>
                      <T>Loading runs…</T>
                    </p>
                  </Show>
                }
              >
                <p class="text-xs text-destructive">
                  <T>Couldn't load run history.</T>
                </p>
              </Show>
            }
          >
            {/* One run per row, in one list: easier to scan down than a
                grid, and the order reads top to bottom. */}
            <ul
              class="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
              aria-labelledby="run-history-heading"
              data-testid="run-history-list"
            >
              <For each={sortedRuns()} keyed={(run) => run.id}>
                {(r) => (
                  <li>
                    <button
                      type="button"
                      class="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
                      data-run-id={r().id}
                      onClick={() => props.onSelectRun(r().id)}
                    >
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {/* A run whose decision step had no usable answer,
                              or decided nothing needed doing, says which:
                              neither is "found nothing". */}
                          <Show when={decisionOutcome(r())}>
                            {(outcome) => (
                              <span
                                class={cn(
                                  "shrink-0 rounded px-1.5 py-0.5 text-xs",
                                  outcome() === "unusable"
                                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                    : "bg-muted text-muted-foreground"
                                )}
                                data-run-decision={outcome()}
                              >
                                <Show
                                  when={outcome() === "unusable"}
                                  fallback={<T>Nothing needed doing</T>}
                                >
                                  <T>No usable decision</T>
                                </Show>
                              </span>
                            )}
                          </Show>
                          <Show
                            when={foundNothing(r()) && !decisionOutcome(r())}
                            fallback={
                              <Show when={!decisionOutcome(r())}>
                                <StatusBadge status={r().status} />
                              </Show>
                            }
                          >
                            <span
                              class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
                              data-run-outcome="empty"
                            >
                              {/* A later run with nothing to show is not a
                                  fault: only the first reads as one. */}
                              <Show
                                when={
                                  emptyRunTone(
                                    r(),
                                    isFirstCompletedRun(r(), runsList())
                                  ) === "fault"
                                }
                                fallback={<T>Nothing new</T>}
                              >
                                <T>Found nothing</T>
                              </Show>
                            </span>
                          </Show>
                          {/* It carried on past a failed step, which
                              "Completed" alone would hide. */}
                          <Show when={failedStepsLabel(r(), t)}>
                            {(label) => (
                              <span
                                class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-700 dark:text-amber-300"
                                data-run-failed-steps
                              >
                                {label()}
                              </span>
                            )}
                          </Show>
                          <span class="max-w-full truncate text-xs text-muted-foreground">
                            {t(runTriggerLabel(r()))} ·{" "}
                            <time
                              datetime={runTime(r())}
                              title={fmtDateTime(runTime(r()))}
                            >
                              {fmtShortDateTime(runTime(r()))}
                            </time>
                          </span>
                        </div>
                        <Show when={inputSummary(r())}>
                          {(summary) => (
                            <p
                              class="mt-1 truncate text-sm"
                              data-testid="run-history-inputs"
                            >
                              {summary()}
                            </p>
                          )}
                        </Show>
                        <p class={cn("mt-1", helperText)}>
                          {fmtCost(r().costMillicents)} ·{" "}
                          <T>
                            <Var>
                              {(
                                r().inputTokens + r().outputTokens
                              ).toLocaleString()}
                            </Var>{" "}
                            tokens
                          </T>
                        </p>
                      </div>
                      <ChevronRight
                        size={15}
                        class="shrink-0 text-muted-foreground"
                      />
                    </button>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
      </div>
    </Show>
  )
}

/** An input the workflow has a usual value for. */
function hasUsualValue(p: InputParam): boolean {
  return p.default !== undefined && p.default !== null && p.default !== ""
}

/** A usual value as the field shows it: plain words, lists as "a, b". */
function usualText(p: InputParam): string {
  const v = p.default
  if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null))
    return v.map(String).join(", ")
  if (typeof v === "object" && v !== null) return JSON.stringify(v)
  return String(v)
}

/** Whether a plain field's text gives no answer: blank, or only commas. */
function isBlankText(p: InputParam, raw: string): boolean {
  return p.type === "array" ? /^[\s,]*$/.test(raw) : raw.trim() === ""
}

/**
 * Whether the form asks for the input with a chat card's field. A number never
 * is: a browser's number box hides text that isn't a number, so the form could
 * not say what is wrong with it.
 */
function usesCardField(p: InputParam): boolean {
  return isTypedInput(p) && p.type !== "number"
}

/**
 * RunInputsForm renders a typed form from the recipe's declared input_schema so a
 * manual run fills the same contract a scheduled/chat trigger does. Each field
 * shows the input's label; values are keyed by its name and coerced to the
 * declared type before being sent.
 */
export const RunInputsForm: Component<{
  params: InputParam[]
  pending: boolean
  onRun: (inputs: Record<string, unknown>) => void
  onCancel: () => void
}> = (props) => {
  const t = useT()
  const formId = createUniqueId()
  // Each field starts at its usual value, so a run as usual is one click. Only
  // text the person changed is kept here (see `drafts` below).
  const [values, setValues] = createSignal<Record<string, string>>({})
  const textFor = (p: InputParam): string =>
    values()[p.name] ?? (hasUsualValue(p) ? usualText(p) : "")
  const setText = (p: InputParam, text: string) =>
    setValues((v) => ({ ...v, [p.name]: text }))

  const coerce = (p: InputParam, raw: string): unknown => {
    // Left blank: the usual value if there is one (the field says so), else
    // nothing, so a needed input still counts as missing.
    if (isBlankText(p, raw)) return hasUsualValue(p) ? p.default : undefined
    // Left as shown: the usual value itself, not the text the field showed it
    // as (a list item with a comma would split in two).
    if (hasUsualValue(p) && raw === usualText(p)) return p.default
    switch (p.type) {
      case "number":
        return Number(raw)
      case "boolean":
        return raw === "true"
      case "array":
        // A list of plain words reads as "a, b, c"; JSON still works.
        if (!raw.trim().startsWith("["))
          return raw
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        try {
          return JSON.parse(raw)
        } catch {
          return raw
        }
      case "object":
        try {
          return JSON.parse(raw)
        } catch {
          return raw
        }
      default:
        return raw
    }
  }

  // An input that says how it is answered (a choice, a date, long text) is
  // asked with the same field a chat card uses, and holds its answer here.
  // Only an answer the person changed is kept: one they left alone follows the
  // input's usual value, which can arrive (or change) after this form mounts,
  // when the fetched workflow replaces the list row it opened from.
  const [drafts, setDrafts] = createSignal<Record<string, TypedDraft>>({})
  const draftFor = (p: InputParam): TypedDraft =>
    liveTypedDraft(p, drafts()[p.name] ?? typedDraftFrom(p, p.default))
  // Merge from the updater's draft: Solid 2 defers writes, so two patches in
  // one tick (choice + other text) would otherwise both start from the old read.
  const setDraft = (p: InputParam, patch: Partial<TypedDraft>) =>
    setDrafts((d) => ({
      ...d,
      [p.name]: {
        ...liveTypedDraft(p, d[p.name] ?? typedDraftFrom(p, p.default)),
        ...patch,
      },
    }))
  const needed = (p: InputParam) => p.required && !hasUsualValue(p)
  const tooLow = (p: InputParam) =>
    t(msg("Use {{min}} or more."), { min: p.min ?? 0 })
  const tooHigh = (p: InputParam) =>
    t(msg("Use {{max}} or less."), { max: p.max ?? 0 })
  const fieldError = (p: InputParam): string | undefined => {
    if (!usesCardField(p)) {
      // Sent as it is, text that isn't a number would count as no answer and
      // the run would use the usual value without a word.
      if (p.type !== "number" || isBlankText(p, textFor(p))) return undefined
      const n = Number(textFor(p))
      if (!Number.isFinite(n))
        return t(msg("Use a number here, like 10 or 2.5."))
      if (p.min !== undefined && n < p.min) return tooLow(p)
      if (p.max !== undefined && n > p.max) return tooHigh(p)
      return undefined
    }
    switch (typedProblem(p, draftFor(p), needed(p))) {
      case "otherEmpty":
        return t(msg("Say what the other answer is, or pick a listed one."))
      case "tooLow":
        return tooLow(p)
      case "tooHigh":
        return tooHigh(p)
      default:
        // Nothing given yet is said once, under the form.
        return undefined
    }
  }

  /** The usual value in the words the field uses for it. */
  const usualWords = (p: InputParam): string => {
    if (typeof p.default === "boolean")
      return p.default ? t(msg("Yes")) : t(msg("No"))
    // The date box shows a day the browser's own way, so this does too.
    if (p.kind === "date" && typeof p.default === "string") {
      const day = new Date(`${p.default}T00:00:00Z`)
      return Number.isNaN(day.getTime())
        ? p.default
        : day.toLocaleDateString(undefined, { timeZone: "UTC" })
    }
    if (!p.options?.length) return usualText(p)
    const label = (v: unknown) =>
      p.options?.find((o) => o.value === v)?.label?.trim() || String(v)
    return Array.isArray(p.default)
      ? p.default.map(label).join(", ")
      : label(p.default)
  }
  // A blank answer runs with the usual value, as it does for a scheduled run
  // or one started in chat. The form says so, or a cleared answer would seem
  // to come back by itself.
  const blankNote = (p: InputParam): string | undefined => {
    if (!hasUsualValue(p) || fieldError(p) !== undefined) return undefined
    const blank = usesCardField(p)
      ? typedAnswer(p, draftFor(p)) === undefined
      : isBlankText(p, textFor(p))
    if (!blank) return undefined
    return t(msg("Left blank, this run uses the usual value: {{value}}"), {
      value: usualWords(p),
    })
  }

  // Values actually sent: anything left blank is omitted so the backend applies
  // the declared default.
  const resolved = createMemo(() => {
    const out: Record<string, unknown> = {}
    for (const p of props.params) {
      const v = usesCardField(p)
        ? typedAnswer(p, draftFor(p))
        : coerce(p, textFor(p))
      if (v !== undefined && v !== "") out[p.name] = v
    }
    return out
  })
  const hasFieldErrors = createMemo(() =>
    props.params.some((p) => fieldError(p) !== undefined)
  )

  // A required param with no value AND no default would be rejected by the
  // backend (SeedInputs enforces required). Catch it here so the user sees which
  // field is missing instead of a generic failed-run toast.
  const missingRequired = createMemo(() =>
    props.params
      .filter(
        (p) =>
          p.required && !hasUsualValue(p) && resolved()[p.name] === undefined
      )
      .map((p) => inputLabel(p))
  )

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    if (props.pending || missingRequired().length > 0 || hasFieldErrors())
      return
    props.onRun(resolved())
  }

  // The form opens to be filled in, so typing starts in its first field. A
  // usual value is selected: typing replaces it.
  let fields: HTMLDivElement | undefined
  onSettled(() => {
    const first = fields?.querySelector<HTMLElement>(
      "input, select, textarea, button"
    )
    first?.focus()
    if (first instanceof HTMLInputElement) first.select()
  })

  return (
    // `novalidate`: the form says itself what is missing or out of range.
    <form
      class={cn(cardBox, "workflow-run-inputs")}
      novalidate
      onSubmit={submit}
      onKeyDown={(event) => {
        // The Return that pressed Run now, still held down when the first
        // field takes focus, must not start a run.
        if (
          event.repeat &&
          event.key === "Enter" &&
          !(event.target instanceof HTMLTextAreaElement)
        )
          event.preventDefault()
      }}
    >
      <h4 class={cn(sectionHeading, "mb-3")}>
        <T>Inputs</T>
      </h4>
      <div ref={(el) => (fields = el)} class="flex flex-col gap-3">
        {/* By name: the fetched workflow replaces the list row this can open
            from, and the field being typed in must stay. */}
        <For each={props.params} keyed={(p) => p.name}>
          {(p) => {
            const id = () => `${formId}-${p().name}`
            const describedBy = () =>
              [
                fieldError(p()) ? `${id()}-error` : "",
                p().description ? `${id()}-help` : "",
                blankNote(p()) ? `${id()}-note` : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined
            return (
              <Show
                when={!usesCardField(p())}
                fallback={
                  <GenUIField
                    input={toGenUIInput(p(), { required: needed(p()) })}
                    values={draftFor(p()).values}
                    otherText={draftFor(p()).otherText}
                    error={fieldError(p())}
                    note={blankNote(p())}
                    requiredText={t(msg("(needed)"))}
                    disabled={props.pending}
                    onChange={(values) => setDraft(p(), { values })}
                    onOtherChange={(otherText) => setDraft(p(), { otherText })}
                  />
                }
              >
                <div class={fieldStack}>
                  <label for={id()} class={fieldLabel}>
                    {inputLabel(p())}
                    {/* Only an input with nothing to start from asks for one. */}
                    <Show when={needed(p())}>
                      <span class="ml-1 font-normal text-muted-foreground">
                        <T>(needed)</T>
                      </span>
                    </Show>
                  </label>
                  <Show
                    when={p().type === "boolean"}
                    fallback={
                      <Input
                        id={id()}
                        class="min-h-11 md:min-h-9"
                        placeholder={
                          p().type === "object"
                            ? "JSON"
                            : p().type === "array"
                              ? t(msg("Separate with commas"))
                              : ""
                        }
                        value={textFor(p())}
                        aria-invalid={fieldError(p()) ? "true" : undefined}
                        aria-describedby={describedBy()}
                        onInput={(e) => setText(p(), e.currentTarget.value)}
                      />
                    }
                  >
                    <select
                      id={id()}
                      data-slot="input"
                      class={fieldControl}
                      value={textFor(p())}
                      aria-describedby={describedBy()}
                      onChange={(e) => setText(p(), e.currentTarget.value)}
                    >
                      {/* With nothing to start from, it starts unanswered. */}
                      <Show when={!hasUsualValue(p())}>
                        <option
                          class="bg-background text-foreground"
                          value=""
                          selected={textFor(p()) === ""}
                        >
                          {t(msg("Choose…"))}
                        </option>
                      </Show>
                      <option
                        class="bg-background text-foreground"
                        value="false"
                        selected={textFor(p()) === "false"}
                      >
                        {t(msg("No"))}
                      </option>
                      <option
                        class="bg-background text-foreground"
                        value="true"
                        selected={textFor(p()) === "true"}
                      >
                        {t(msg("Yes"))}
                      </option>
                    </select>
                  </Show>
                  {/* Label, control, then the helper: the same order as every
                  other workflow form. */}
                  <Show when={p().description}>
                    <span id={`${id()}-help`} class={helperText}>
                      {p().description}
                    </span>
                  </Show>
                  <Show when={blankNote(p())}>
                    <span
                      id={`${id()}-note`}
                      class={cn(helperText, "break-words")}
                    >
                      {blankNote(p())}
                    </span>
                  </Show>
                  <Show when={fieldError(p())}>
                    <span
                      id={`${id()}-error`}
                      class="text-xs font-semibold text-destructive"
                      role="alert"
                    >
                      {fieldError(p())}
                    </span>
                  </Show>
                </div>
              </Show>
            )
          }}
        </For>
      </div>
      <Show when={missingRequired().length > 0}>
        <p class={cn("mt-3", helperText)} role="status">
          <T>
            Fill in <Var>{missingRequired().join(", ")}</Var> to run.
          </T>
        </p>
      </Show>
      <ActionRow class="mt-3">
        <PrimaryAction
          type="submit"
          disabled={
            props.pending || missingRequired().length > 0 || hasFieldErrors()
          }
        >
          <T>Run</T>
        </PrimaryAction>
        <SecondaryAction type="button" onClick={props.onCancel}>
          <T>Cancel</T>
        </SecondaryAction>
      </ActionRow>
    </form>
  )
}
