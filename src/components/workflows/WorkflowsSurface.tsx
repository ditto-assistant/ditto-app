import { useCreditCost } from "@/hooks/usePlanCost"
import { useCachedFeature } from "@/hooks/useFeatures"
import { activeTodoRoute } from "@/lib/todoRoute"
import { queryData } from "@/lib/queryData"
import {
  holdFocusWhileDropped,
  scheduleRestoreFocusIfDropped,
} from "@/lib/restoreFocusIfDropped"
import { SkillImportPanel } from "./SkillImportPanel"
import type { SkillImportSeed } from "./skillImport"
import { useStartGuide } from "./startGuide"
import { toolActionTitle } from "@/components/recipes/stepDescription"
import { AlertTriangle, CalendarClock, Loader2 } from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  snapshot,
  untrack,
} from "solid-js"
import {
  type Automation,
  AutomationLimitsSchema,
  type AutomationRun,
  type AutomationWriteSpec,
} from "@/api/automations"
import {
  type InputParam,
  type Recipe,
  type RecipeWriteSpec,
  type WorkflowOutputRouting,
  type WorkflowOwner,
  type WorkflowPlan,
} from "@/api/recipes"
import { msg, Plural, T, useT, Var } from "@/i18n"
import {
  useAutomation,
  useAutomationsList,
  useAutomationTools,
  useMainAutomationsList,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import {
  useDeleteRecipe,
  usePendingRecipeActions,
  useRecipe,
  useRecipesList,
  useRunRecipeNow,
  useSetRecipeArchived,
} from "@/hooks/useRecipes"
import { AutomationDetail } from "@/components/automations/AutomationDetail"
import { AutomationRunDetail } from "@/components/automations/AutomationRunDetail"
import {
  fmtShortDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { cronError, formatCron } from "@/components/automations/cronFormat"
import { RecipeDetail } from "@/components/recipes/RecipeDetail"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import type { RunSortOrder } from "@/components/recipes/runPresentation"
import {
  lastRunDecision,
  lastRunFoundNothing,
  needsApproval,
  runStateForAutomation,
  runStateForRecipe,
  type WorkflowRunState,
} from "./workflowRunState"
import { LastRunDecision } from "./LastRunDecision"
import { attentionFor, waitsForCreator } from "./workflowAttention"
import { WorkflowAttentionChip } from "./WorkflowAttentionBadges"
import {
  completionSummaryText,
  isCompletedByLimit,
  isOneTimeDone,
  isSchedulePaused,
  runsLeftLabel,
} from "./runBudget"
import {
  buildWorkflowRows,
  dispatchRecipeRun,
  type WorkflowRow,
} from "./workflowRow"
import { starterId, WorkflowStarter } from "./WorkflowStarter"
import { WorkflowTemplateGallery } from "./WorkflowTemplateGallery"
import { templateEditorSeed, type WorkflowTemplate } from "./workflowTemplates"
import { WorkflowEditor } from "./WorkflowEditor"
import {
  automationSchedule,
  automationToSpec,
  type EditorSchedule,
  recipeToWriteSpec,
  simpleSeedSteps,
} from "./workflowEditSeed"
import { recipeSchedules } from "./recipeSchedules"
import { useDeleteWorkflowDialog } from "./useDeleteWorkflowDialog"
import { useWorkflowCallersWarning } from "./useWorkflowCallersWarning"
import {
  consumeWorkflowTarget,
  pendingWorkflowTarget,
} from "./workflowNavigation"
import type { SimpleSeedStep } from "./simpleStepSpec"
import type { PendingWorkflowDraft } from "./workflowDraft"
import { SuggestedWorkflows } from "./SuggestedWorkflows"
import {
  ActionRow,
  DeleteAction,
  PrimaryAction,
  SecondaryAction,
  viewStack,
} from "./WorkflowActions"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkflowRecommendations } from "@/hooks/useWorkflowRecommendations"
import { markRecommendationsSeen } from "@/lib/workflowRecommendations"
import { applyWorkflowSuggestion } from "@/lib/workflowSuggestions"
import { setWorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { setWorkflowRecommendationStatus } from "@/api/workflowRecommendations"
import { retainedQueryData } from "./retainedQueryData"
import { RunUnavailable } from "./RunUnavailable"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { registerSettingsEscapeStep } from "@/lib/settingsEscapeStep"
import {
  readScrollPlace,
  returnToScrollPlace,
  type ScrollPlace,
} from "@/lib/scroll-place"
import { scrollPageToTop } from "@/lib/scroll-reset-guard"
import { toast } from "@/lib/toast"
import { createPressGuard } from "@/lib/pressGuard"
import { hasErrorStatus } from "@/types/errors"
import "./workflows-surface.css"

/**
 * WorkflowsSurface is the unified management surface for "Workflows" — a
 * one-time or scheduled unit of work. It merges what used to be two Settings
 * tabs (Automations + Recipes): a workflow is either an automation (a trigger
 * around an agentic goal / Code Mode script / recipe) or a standalone recipe (a
 * run-on-demand multi-step graph). Both backend primitives are unchanged; this
 * surface joins + deduplicates them (buildWorkflowRows) and dispatches to the
 * existing detail/run/form components by row kind.
 *
 * URL params are preserved so old deep links and the in-chat Apply cards keep
 * working: ?a= (automation detail), ?r= (recipe detail), shared ?run=. Creating
 * and editing every workflow — simple or graph — happens entirely on the single
 * WorkflowEditor page; there is no separate editor route.
 */
const WorkflowsSurface: Component = () => {
  const t = useT()
  const fmtCost = useCreditCost()
  const automationsQ = useAutomationsList()
  // A recipe's linked schedule is in the personal main scope, not necessarily
  // the active workspace's list (see useMainAutomationsList).
  const mainAutomationsQ = useMainAutomationsList()
  const activeGraph = useActiveGraphState()
  const showTodos = useCachedFeature("todo_boards")
  const [showArchived, setShowArchived] = createSignal(false)
  const recipesQ = useRecipesList()
  // Parked runs are the reason this surface exists in its current form: a
  // scheduled workflow can suspend for approval at any time, with nobody
  // watching, so the banner has to appear on its own.
  const approvalsInbox = usePendingRecipeActions()
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const surfaces = useSurfaceCoordinator()

  // Opening this page is what clears the nav's quiet suggestion count: every
  // open suggestion loaded while it is up counts as seen.
  const recommendations = useWorkflowRecommendations()
  createEffect(
    () => ({
      uid: authUser()?.uid,
      ids: recommendations.loaded()
        ? recommendations.recommendations().map((r) => r.id)
        : null,
    }),
    ({ uid, ids }) => {
      if (uid && ids) markRecommendationsSeen(uid, ids)
    }
  )
  // A suggestion a link asked to bring into view.
  const [focusRecommendation, setFocusRecommendation] = createSignal<
    string | null
  >(null)

  const spaceScopeKey = () => {
    const uid = authUser()?.uid
    if (!uid) return undefined
    const graph = activeGraph()
    return `${uid}:${graph.ready ? graph.kgID : `pending:${graph.alias}`}`
  }
  const retained = <D,>(query: Parameters<typeof retainedQueryData<D>>[1]) =>
    retainedQueryData(() => authUser()?.uid, query)
  const retainedSpace = <D,>(
    query: Parameters<typeof retainedQueryData<D>>[1]
  ) => retainedQueryData(spaceScopeKey, query)
  const automationsData = retainedSpace(automationsQ)
  const mainAutomationsData = retained(mainAutomationsQ)
  const activeRecipesData = retainedSpace(recipesQ)
  // A scheduled workflow's linked recipe may be archived while its paused
  // automation row is still returned by useAutomationsList. Fetch the
  // archived-inclusive recipe list whenever "Show archived" is toggled on OR
  // an automation references a recipe missing from the active list, so
  // buildWorkflowRows can attach the archived recipe before visibility filtering.
  const hasUnmatchedRecipeAutomation = createMemo(() => {
    const automations = automationsData()?.automations ?? []
    const activeRecipes = activeRecipesData()?.recipes
    if (!activeRecipes) return false
    const activeIds = new Set(activeRecipes.map((r) => r.id))
    return automations.some(
      (a) =>
        a.executionMode === "recipe" &&
        Boolean(a.recipeId) &&
        !activeIds.has(a.recipeId)
    )
  })
  const needsArchivedRecipes = () =>
    showArchived() || hasUnmatchedRecipeAutomation()
  const archivedRecipesQ = useRecipesList({
    includeArchived: () => true,
    enabled: needsArchivedRecipes,
  })
  const archivedRecipesData = retainedSpace(archivedRecipesQ)
  const recipesData = createMemo(() =>
    needsArchivedRecipes()
      ? (archivedRecipesData() ?? activeRecipesData())
      : activeRecipesData()
  )
  const approvalsData = retainedSpace(approvalsInbox.query)
  // "Show archived" is ticked and its list hasn't answered since. The rows
  // below may then leave out archived ones: there is no list yet, or the copy
  // the browser kept is older than the last workflow archived.
  const [archivedChecked, setArchivedChecked] = createSignal(false)
  // Kept while it is asked for again, so the message and its Retry stay put.
  const [archivedFailed, setArchivedFailed] = createSignal(false)
  const archivedLoading = () =>
    showArchived() &&
    !archivedChecked() &&
    !archivedFailed() &&
    (archivedRecipesData() === undefined || archivedRecipesQ.isFetching)
  let archivedToggle: HTMLInputElement | undefined
  let retriedArchived = false
  createEffect(
    () => ({
      shown: showArchived(),
      missing: archivedRecipesData() === undefined,
      fetching: archivedRecipesQ.isFetching,
      stale: archivedRecipesQ.isStale,
      error: archivedRecipesQ.isError,
      checked: archivedChecked(),
    }),
    ({ shown, missing, fetching, stale, error, checked }) => {
      if (shown && missing) setArchivedChecked(false)
      // A later poll that fails says nothing: the list was right when opened.
      const settled = !shown || (checked && !missing)
      if (!settled) {
        if (fetching) return
        if (error) {
          setArchivedFailed(true)
          return
        }
        // Stale and not fetching yet: the read is about to start.
        if (missing || stale) return
      }
      setArchivedChecked(shown)
      setArchivedFailed(false)
      // The message goes, and the Retry that was pressed with it.
      if (retriedArchived) holdFocus(() => archivedToggle)
      retriedArchived = false
    }
  )
  const retryArchived = () => {
    retriedArchived = true
    void archivedRecipesQ.refetch()
  }

  const setEnabled = useSetAutomationEnabled()
  const runAutomation = useRunAutomationNow()
  const deleteDialog = useDeleteWorkflowDialog()
  // Hide write affordances on a read-only workspace (parity with the retired
  // AutomationsSurface); the backend rejects the write anyway.
  const isWritable = useSelectedKgWritable()
  const runRecipe = useRunRecipeNow()
  const delRecipe = useDeleteRecipe()
  const callersWarning = useWorkflowCallersWarning()
  const setRecipeArchived = useSetRecipeArchived()

  // Per-user automation cap (live automations only). Shown so the limit is
  // visible before create starts failing.
  const activeAutomations = createMemo(
    () =>
      (automationsData()?.automations ?? []).filter(
        (a) => a.status === "active"
      ).length
  )

  // The limits ride on the full connected-tool catalog (including schemas).
  // Only fetch it for the near-cap warning or when the editor requests it.
  // The backend enforces one fixed maxAutomationsPerUser for every user
  // (pkg/services/automations/service.go). Keep the schema default in sync.
  // A cached server limit still wins over the pre-fetch default.
  const defaultCap = AutomationLimitsSchema.parse({}).maxAutomationsPerUser
  const tools = useAutomationTools(
    () => activeAutomations() >= defaultCap * 0.8
  )
  const toolsData = retained(tools)
  const cap = createMemo(() => toolsData()?.limits?.maxAutomationsPerUser ?? 0)

  // Keep one wrapper per logical workflow. buildWorkflowRows necessarily makes
  // fresh join objects after each successful wire response; stable wrappers let
  // Solid's keyed <For> preserve a focused row while their reactive source is
  // updated in place.
  const rowCache = new Map<string, { row: WorkflowRow }>()
  let rowCacheScope = spaceScopeKey()
  const stableRow = (next: WorkflowRow): WorkflowRow => {
    const id = next.kind === "automation" ? next.automation.id : next.recipe.id
    const key = `${next.kind}:${id}`
    const cached = rowCache.get(key)
    if (cached) return cached.row
    const source = () =>
      joinedRows().find(
        (row) => row.kind === next.kind && row.id === next.id
      ) ?? next
    const row =
      next.kind === "automation"
        ? ({
            kind: "automation",
            id: next.id,
            get updatedAt() {
              return source().updatedAt
            },
            get automation() {
              const value = source()
              return value.kind === "automation"
                ? value.automation
                : next.automation
            },
            get recipe() {
              const value = source()
              return value.kind === "automation" ? value.recipe : undefined
            },
          } as WorkflowRow)
        : ({
            kind: "recipe",
            id: next.id,
            get updatedAt() {
              return source().updatedAt
            },
            get recipe() {
              const value = source()
              return value.kind === "recipe" ? value.recipe : next.recipe
            },
          } as WorkflowRow)
    rowCache.set(key, { row })
    return row
  }

  // Merged, deduplicated rows joined with archived recipes when needed so a
  // scheduled automation pointing at an archived recipe always resolves its
  // archived state. Hide both archived standalone workflows and automations
  // backed by an archived recipe when "Show archived" is off.
  const allJoinedRows = createMemo(() =>
    buildWorkflowRows(
      automationsData()?.automations ?? [],
      recipesData()?.recipes ?? []
    )
  )
  const joinedRows = createMemo(() =>
    showArchived()
      ? allJoinedRows()
      : allJoinedRows().filter((row) => !row.recipe?.archivedAt)
  )
  const rows = createMemo<WorkflowRow[]>(() => {
    const nextScope = spaceScopeKey()
    if (nextScope !== rowCacheScope) {
      rowCacheScope = nextScope
      rowCache.clear()
    }
    const next = joinedRows().map(stableRow)
    const live = new Set(
      next.map((row) =>
        row.kind === "automation"
          ? `automation:${row.automation.id}`
          : `recipe:${row.recipe.id}`
      )
    )
    for (const key of rowCache.keys()) if (!live.has(key)) rowCache.delete(key)
    return next
  })

  const listPending = () =>
    automationsData() === undefined || recipesData() === undefined
  const listError = () =>
    (automationsData() === undefined && automationsQ.isError) ||
    (recipesData() === undefined && recipesQ.isError)
  const isEmpty = () => !listError() && !listPending() && rows().length === 0

  // Selection lives in the URL. ?a= (automation) and ?r= (recipe) use distinct
  // keys so they never clash; ?run= is shared and disambiguated by whichever of
  // ?a=/?r= accompanies it.
  const [params, setParams] = useSearchParams()
  const selectedAutomationId = () =>
    typeof params.a === "string" ? params.a : null
  const selectedRecipeId = () =>
    typeof params.r === "string" ? params.r : null
  const selectedRunId = () =>
    typeof params.run === "string" ? params.run : null
  const openAutomation = (id: string | null) =>
    setParams(
      { a: id ?? undefined, r: undefined, run: undefined },
      { replace: true }
    )
  const openRecipe = (id: string | null) =>
    setParams(
      { r: id ?? undefined, a: undefined, run: undefined },
      { replace: true }
    )
  // Run now on a row whose workflow has inputs: its page opens asking for them.
  // Held until the form closes or the page is left, so a remount of the page
  // while its queries settle keeps the form.
  let askInputsFor: string | undefined
  const collectInputs = (id: string) => {
    askInputsFor = id
    openRecipe(id)
  }
  // A row's workflow opens on its own page straight away; without one at hand,
  // the schedule's link finds the right page (see linkedPage).
  const openScheduled = (row: { automation: Automation; recipe?: Recipe }) =>
    row.recipe ? openRecipe(row.recipe.id) : openAutomation(row.automation.id)
  // Moving between the list, a workflow's page and a run is a page change:
  // start each at the top. Otherwise opening a run from a long page, or the new
  // workflow after scrolling the editor, lands mid-page with its header hidden.
  // The scroller may be an ancestor (Settings' panel), whose reset guard would
  // otherwise put the old offset back once the taller list mounts again;
  // scrollPageToTop tells it this one is intended.
  const [scrollRoot, setScrollRoot] = createSignal<HTMLDivElement>()
  let stopReturning: (() => void) | undefined
  onCleanup(() => stopReturning?.())
  const startAtTop = () => {
    stopReturning?.()
    scrollPageToTop(scrollRoot())
  }

  // The exception: coming back from a run. The workflow's page is then the one
  // the run was opened from, so it is put back as it was left: the same place,
  // and focus on the control that opened the run.
  let runOpenedFrom:
    | {
        recipeId: string | null
        automationId: string | null
        // The schedule whose run it is, when the run's address names that
        // instead of the workflow. Going back passes through its link.
        viaAutomationId?: string
        scroll: ScrollPlace
        // Which of the controls that open this run was pressed.
        opener?: { runId: string; index: number }
      }
    | undefined
  const runOpeners = (runId: string) =>
    Array.from(
      scrollRoot()?.querySelectorAll<HTMLElement>("[data-run-id]") ?? []
    ).filter((el) => el.dataset.runId === runId)
  const rememberPage = (runId: string, viaAutomationId?: string) => {
    const index = runOpeners(runId).findIndex((el) =>
      el.contains(document.activeElement)
    )
    runOpenedFrom = {
      recipeId: selectedRecipeId(),
      automationId: selectedAutomationId(),
      viaAutomationId,
      scroll: readScrollPlace(scrollRoot()),
      opener: index === -1 ? undefined : { runId, index },
    }
  }
  // The run history's order on the page it was last changed on.
  let runOrderPick: { page: string; order: RunSortOrder } | undefined
  const runOrderPage = () => selectedRecipeId() ?? selectedAutomationId() ?? ""
  const pickedRunOrder = () =>
    runOrderPick?.page === runOrderPage() ? runOrderPick.order : undefined
  const pickRunOrder = (order: RunSortOrder) => {
    runOrderPick = { page: runOrderPage(), order }
  }

  const openRun = (id: string | null) =>
    setParams({ run: id ?? undefined }, { replace: true })
  const openRunFromPage = (id: string) => {
    rememberPage(id)
    openRun(id)
  }
  // Open a recipe run from OUTSIDE the recipe's own detail view (the approvals
  // inbox). Both params are required: ?run= alone is read as an automation run,
  // so the recipe id is what makes an inbox row addressable at all.
  const openRecipeRun = (recipeId: string, runId: string) =>
    setParams({ r: recipeId, a: undefined, run: runId }, { replace: true })
  // A scheduled workflow's run. AutomationRunDetail follows a multi-step
  // workflow's dispatch through to the run that does the work.
  const openAutomationRun = (automationId: string, runId: string) =>
    setParams({ a: automationId, r: undefined, run: runId }, { replace: true })

  // Run now lands on the live run rather than leaving the person on the list
  // with only a toast: watching it work is the point of pressing it.
  const startGuide = useStartGuide()
  // A run can cost credits: one press, one run. A row stays held until its run
  // is on screen, which is a moment after the answer.
  const runStarts = createPressGuard()
  let startedRows: string[] = []
  createEffect(selectedRunId, (runId) => {
    if (!runId) return
    startedRows.forEach(runStarts.release)
    startedRows = []
  })
  const startRecipeRun = (id: string) => {
    const listed = (recipesData()?.recipes ?? []).find((r) => r.id === id)
    // A guide runs as a conversation: starting it opens the chat on it.
    if (listed?.runsInChat) {
      startGuide(listed.name)
      return
    }
    const graph = activeGraph()
    const kgId = listed?.kgId
    if (kgId === undefined && !graph.ready) {
      toast.info(t(msg("This space is still loading. Try again.")))
      return
    }
    if (!runStarts.take(id)) return
    void runRecipe
      .mutate({ id, kgId: kgId ?? graph.kgID })
      .then((run) => {
        startedRows.push(id)
        openRecipeRun(id, run.id)
      })
      .catch(() => runStarts.release(id))
  }
  const startAutomationRun = (a: Automation) => {
    if (!runStarts.take(a.id)) return
    void runAutomation
      .mutate(a.id)
      .then((run: AutomationRun) => {
        startedRows.push(a.id)
        // A multi-step workflow's trigger may already name the run it started;
        // open that directly. Otherwise the trigger's run view follows it.
        if (run.recipeRunId && a.recipeId)
          openRecipeRun(a.recipeId, run.recipeRunId)
        else openAutomationRun(a.id, run.id)
      })
      .catch(() => runStarts.release(a.id))
  }

  // A surface outside this page (an in-chat workflow card) asked to open a
  // workflow or one of its runs, or ("Save as workflow") a drafted one.
  createEffect(pendingWorkflowTarget, (target) => {
    if (!target) return
    consumeWorkflowTarget()
    closeEditor()
    if (target.fixRecipeId) {
      setParams(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
      fixWorkflow(target.fixRecipeId)
      return
    }
    if (target.recommendationId) {
      setParams(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
      setFocusRecommendation(target.recommendationId)
      return
    }
    if (target.draft) {
      setParams(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
      openDraft(target.draft)
      return
    }
    if (target.draftRecipeId) {
      setParams(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
      setWantedDraft(target.draftRecipeId)
      return
    }
    setParams(
      {
        a: target.automationId || undefined,
        r: target.automationId ? undefined : target.recipeId || undefined,
        run: target.runId || undefined,
      },
      { replace: true }
    )
  })

  // Creation AND editing both happen on one page: the WorkflowEditor (name +
  // inline steps + optional schedule + an in-place graph editor for branches).
  // "New workflow" opens it blank; a template or an existing workflow seeds it.
  // There is no separate editor route — the single page is the only editor.
  const [creatingNew, setCreatingNew] = createSignal(false)
  const [editorSeed, setEditorSeed] = createSignal<{
    name?: string
    // Carries each step's identity and the settings the simple editor does not
    // expose, so a save preserves them instead of recreating the step.
    steps?: SimpleSeedStep[]
    // A simple-editor workflow's declared inputs, saved back as given.
    inputs?: InputParam[]
    // Its description, which the simple editor does not show: saved back as
    // loaded (or as drafted) rather than cleared.
    description?: string
    owner?: WorkflowOwner | null
    outputRouting?: WorkflowOutputRouting | null
    // The plan a saved workflow's steps were assembled from, when it has one.
    plan?: WorkflowPlan
    // A branchy workflow (graph template / multi-step edit) opens the editor
    // straight into the inline graph editor, seeded with this spec.
    advancedSpec?: RecipeWriteSpec
    schedule?: EditorSchedule
    // The workflow is a guide (runs as a conversation in a chat).
    runsInChat?: boolean
    // Drafted from a chat ("Save as workflow"): linked back to it on create.
    source?: PendingWorkflowDraft["source"]
    toolsNotInTrace?: string[]
    // Opened from a chat: the page is for reviewing that draft, so no
    // template gallery above it.
    fromChat?: boolean
    // Where the draft was started and the offer it answers (on Create).
    origin?: PendingWorkflowDraft["origin"]
    // The draft row it is already kept as.
    draftId?: string
    // "Fix it": open asking what should change, already filled in.
    revisePrompt?: string
    existing?: {
      automationId?: string
      recipeId?: string
      kgId?: string
      keepAutomation?: AutomationWriteSpec
      schedulePaused?: boolean
      openedFrom?: Recipe
    }
    n: number
  } | null>(null)
  let seedNonce = 0
  createEffect(
    () =>
      [
        selectedAutomationId(),
        selectedRecipeId(),
        selectedRunId(),
        creatingNew(),
        editorSeed()?.n,
      ] as const,
    ([automationId, recipeId, runId, creating], previous) => {
      if (previous === undefined) return
      if (creating || runId || recipeId !== askInputsFor)
        askInputsFor = undefined
      const from = runOpenedFrom
      const backOnPage =
        !!from &&
        !creating &&
        !runId &&
        recipeId === from.recipeId &&
        automationId === from.automationId
      // Still on the run, or on its schedule's link on the way back.
      const away =
        !!from &&
        !creating &&
        (runId
          ? recipeId === from.recipeId || automationId === from.viaAutomationId
          : !!from.viaAutomationId && automationId === from.viaAutomationId)
      if (!away) runOpenedFrom = undefined
      startAtTop()
      if (!from || !backOnPage) {
        holdFocus(viewFocusTarget)
        return
      }
      stopReturning = returnToScrollPlace(from.scroll)
      const { opener } = from
      holdFocus(
        opener ? () => runOpeners(opener.runId)[opener.index] : viewFocusTarget
      )
    }
  )

  // Editing a multi-step workflow needs the recipe's steps (the list omits step
  // bodies), so we fetch them, then seed the editor — unless the flow branches
  // (has edges or control nodes), in which case it opens the advanced canvas.
  const [editLoad, setEditLoad] = createSignal<{
    rowKey: string
    userId: string | undefined
    automationId?: string
    keepAutomation?: AutomationWriteSpec
    schedulePaused?: boolean
    recipeId: string
    name: string
    schedule: EditorSchedule
    revisePrompt?: string
    // When Edit was pressed: the steps shown are read after this.
    askedAt: number
  } | null>(null)
  // What was typed in "Describe it" before Escape backed out of a new
  // workflow. New workflow puts it back; Cancel and Create let it go.
  let typedDescription = ""
  const [keptDescription, setKeptDescription] = createSignal("")
  const rowKey = (row: WorkflowRow) =>
    row.kind === "automation"
      ? `automation:${row.automation.id}`
      : `recipe:${row.recipe.id}`
  createEffect(
    () => authUser()?.uid,
    (_, previous) => {
      if (previous === undefined) return
      setEditLoad(null)
      setCreatingNew(false)
      setEditorSeed(null)
      typedDescription = ""
      setKeptDescription("")
    }
  )

  const editRecipeQ = useRecipe(() => editLoad()?.recipeId)
  createEffect(
    () => ({
      el: editLoad(),
      uid: authUser()?.uid,
      recipe: editRecipeQ.isSuccess
        ? snapshot(queryData(editRecipeQ))
        : undefined,
      readAt: editRecipeQ.dataUpdatedAt,
    }),
    ({ el, uid, recipe: r, readAt }) => {
      if (!el || el.userId !== uid) return
      if (!r || r.id !== el.recipeId) return
      // The editor copies this once, and a draft then saves itself over it. A
      // copy from before Edit was pressed may lack the last sitting's changes.
      if (readAt < el.askedAt) return
      // A draft has no schedule of its own yet: the one its request asked for
      // is in the plan it was built from, so reopening the draft keeps it.
      const planCron = r.plan?.cron
      const schedule: EditorSchedule | undefined =
        r.status === "draft" &&
        !el.automationId &&
        el.schedule?.runMode === "manual" &&
        typeof planCron === "string" &&
        planCron !== "" &&
        !cronError(planCron)
          ? { runMode: "cron", cronExpr: planCron }
          : el.schedule
      const steps = simpleSeedSteps(r)
      setEditLoad(null)
      if (!steps) {
        // Branches/loops → open the editor straight into its inline graph editor.
        setEditorSeed({
          name: el.automationId ? el.name : r.name,
          runsInChat: r.runsInChat === true,
          owner: r.owner ?? undefined,
          outputRouting: r.outputRouting ?? undefined,
          advancedSpec: recipeToWriteSpec(r),
          schedule,
          revisePrompt: el.revisePrompt,
          existing: {
            automationId: el.automationId,
            recipeId: el.recipeId,
            kgId: r.kgId,
            keepAutomation: el.keepAutomation,
            schedulePaused: el.schedulePaused,
            draft: r.status === "draft",
            openedFrom: r,
          },
          n: ++seedNonce,
        })
        setCreatingNew(true)
        return
      }
      setEditorSeed({
        name: el.automationId ? el.name : r.name,
        // A guide stays a guide: the editor saves this flag every time, so a
        // seed without it would turn the guide into an ordinary workflow.
        runsInChat: r.runsInChat === true,
        owner: r.owner ?? undefined,
        outputRouting: r.outputRouting ?? undefined,
        steps,
        description: r.description,
        plan: r.plan ?? undefined,
        inputs: r.inputSchema,
        schedule,
        revisePrompt: el.revisePrompt,
        existing: {
          automationId: el.automationId,
          recipeId: el.recipeId,
          kgId: r.kgId,
          keepAutomation: el.keepAutomation,
          schedulePaused: el.schedulePaused,
          draft: r.status === "draft",
          openedFrom: r,
        },
        n: ++seedNonce,
      })
      setCreatingNew(true)
    }
  )

  // Open a workflow in the single-page editor. Simple automations seed directly;
  // multi-step workflows load their steps first (see editLoad effect).
  // The pencil on a scheduled workflow's own page: the workflow editor, as
  // from the list. Only for a workflow the editor can open (one backed by a
  // recipe); a legacy single-step automation keeps its own form.
  const editSelectedAutomation = () => {
    const a = selectedAutomation()
    if (!a || a.executionMode !== "recipe" || !a.recipeId) return undefined
    return () =>
      editWorkflow({
        kind: "automation",
        id: a.id,
        updatedAt: a.updatedAt,
        automation: a,
      })
  }
  // A kept draft to open in the editor: the link in a "draft ready"
  // notification, as ?draft=<id> in the address or handed over in the app.
  // It waits for the list, since the draft may have been made a moment ago.
  const [handedDraft, setHandedDraft] = createSignal<string | null>(null)
  const setWantedDraft = setHandedDraft
  const wantedDraft = () =>
    handedDraft() ?? (typeof params.draft === "string" ? params.draft : null)
  // The list on screen may predate the draft (it was made seconds ago, on
  // this device or another). A miss asks once for a fresh list and waits for
  // it; the link is only given up on when the fresh list lacks it too.
  let refetchedFor: string | null = null
  const [freshFor, setFreshFor] = createSignal<string | null>(null)
  createEffect(
    () => ({
      id: wantedDraft(),
      failed: listError(),
      ready: !!recipesData(),
      currentRows: rows(),
      fresh: freshFor(),
    }),
    ({ id, failed, ready, currentRows, fresh }) => {
      if (!id) return
      // The list failed to load: say so and let the link go, as a pending fix
      // does, rather than hold it with nothing on the page to explain why. The
      // notification is still there to follow again.
      if (failed) {
        untrack(() => {
          refetchedFor = null
          setFreshFor(null)
          setHandedDraft(null)
          if (typeof params.draft === "string")
            setParams({ draft: undefined }, { replace: true })
        })
        toast.error(t(msg("Couldn't load your workflows. Try again.")))
        return
      }
      if (!ready) return
      const row = currentRows.find(
        (candidate) => candidate.kind === "recipe" && candidate.recipe.id === id
      )
      if (!row) {
        if (refetchedFor !== id) {
          refetchedFor = id
          // Only a list that really came back fresh can say the draft is
          // gone. A refetch that failed keeps the old list, and reading that
          // as "deleted" would be wrong: it is a load error, and says so.
          void recipesQ
            .refetch()
            .then((result) => {
              if (result.isError) throw result.error
              setFreshFor(id)
            })
            .catch(() => {
              refetchedFor = null
              setFreshFor(null)
              setHandedDraft(null)
              if (typeof params.draft === "string")
                setParams({ draft: undefined }, { replace: true })
              toast.error(t(msg("Couldn't load your workflows. Try again.")))
            })
          return
        }
        if (fresh !== id) return
      }
      untrack(() => {
        refetchedFor = null
        setFreshFor(null)
        setHandedDraft(null)
        if (typeof params.draft === "string")
          setParams({ draft: undefined }, { replace: true })
        // Deleted since: say so, as a pending fix does for a workflow that
        // is gone, instead of landing on the list with no explanation.
        if (!row || row.kind !== "recipe") {
          toast.error(t(msg("That workflow isn't in your list anymore.")))
          return
        }
        // Created since: its page is where it lives now.
        if (row.recipe.status === "draft") editWorkflow(row)
        else openRecipe(id)
      })
    }
  )

  // Reads the workflow again even when a copy is at hand: draft autosaves write
  // it without touching that copy.
  const loadForEdit = (
    load: Omit<NonNullable<ReturnType<typeof editLoad>>, "askedAt">
  ) => {
    void queryClient.invalidateQueries({ queryKey: ["recipe", load.recipeId] })
    setEditLoad({ ...load, askedAt: Date.now() })
  }

  function editWorkflow(row: WorkflowRow, revisePrompt?: string) {
    // Every selection supersedes the previous fetch, including legacy rows
    // that seed synchronously and never need a recipe request of their own.
    setEditLoad(null)
    if (row.kind === "automation") {
      const a = row.automation
      if (a.executionMode === "recipe" && a.recipeId) {
        loadForEdit({
          rowKey: rowKey(row),
          userId: authUser()?.uid,
          automationId: a.id,
          keepAutomation: automationToSpec(a),
          schedulePaused: isSchedulePaused(a),
          recipeId: a.recipeId,
          name: a.name,
          schedule: automationSchedule(a),
          revisePrompt,
        })
      } else {
        setEditorSeed({
          name: a.name,
          steps: [
            {
              type: a.executionMode === "script" ? "script" : "agentic",
              goal: a.goal,
              script: a.script,
            },
          ],
          description: a.description,
          schedule: automationSchedule(a),
          existing: { automationId: a.id, keepAutomation: automationToSpec(a) },
          n: ++seedNonce,
        })
        setCreatingNew(true)
      }
    } else {
      loadForEdit({
        rowKey: rowKey(row),
        userId: authUser()?.uid,
        recipeId: row.recipe.id,
        name: row.recipe.name,
        schedule: { runMode: "manual" },
        revisePrompt,
      })
    }
  }

  // "Fix it" on a run that found nothing: the workflow's editor, asking what
  // should change, already filled in. Its row (and so its schedule) is
  // needed first, so a fix asked for before the list has loaded waits for it.
  const [pendingFix, setPendingFix] = createSignal<{
    recipeId: string
    ask?: string
  } | null>(null)
  // `ask`: what to ask for instead (a first-run check that fell short).
  const fixWorkflow = (recipeId: string, ask?: string) =>
    setPendingFix({ recipeId, ask })
  createEffect(
    () => ({
      fix: pendingFix(),
      failed: listError(),
      pending: listPending(),
      currentRows: rows(),
    }),
    ({ fix, failed, pending, currentRows }) => {
      if (!fix) return
      // The list failed to load: it stays "pending" with no data, so say so
      // here rather than hold the tap until someone retries the list.
      if (failed) {
        setPendingFix(null)
        toast.error(t(msg("Couldn't load your workflows. Try again.")))
        return
      }
      if (pending) return
      const { recipeId, ask } = fix
      setPendingFix(null)
      const row = currentRows.find((r) =>
        r.kind === "automation"
          ? r.automation.executionMode === "recipe" &&
            r.automation.recipeId === recipeId
          : r.recipe.id === recipeId
      )
      if (!row) {
        // The list settled without this workflow (deleted elsewhere): say so
        // rather than drop the tap.
        toast.error(t(msg("That workflow isn't in your list anymore.")))
        return
      }
      setParams(
        { a: undefined, r: undefined, run: undefined },
        { replace: true }
      )
      editWorkflow(
        row,
        ask || t(msg("The last run found nothing. Make it find results."))
      )
    }
  )
  // "View runs" from the editor → the detail view (run history) for that row.
  const viewRunsFor = (existing?: {
    automationId?: string
    recipeId?: string
  }) => {
    closeEditor()
    if (existing?.recipeId) openRecipe(existing.recipeId)
    else if (existing?.automationId) openAutomation(existing.automationId)
  }

  // A workflow drafted outside this page (a chat turn's "Save as workflow"):
  // open the editor on it, unsaved, exactly as "Describe it" would fill it.
  const openDraft = (pending: PendingWorkflowDraft) => {
    setEditLoad(null)
    const { draft } = pending
    setEditorSeed({
      name: draft.name,
      ...(draft.needsGraph
        ? { advancedSpec: draft.spec }
        : {
            steps: draft.steps,
            inputs: draft.spec.inputSchema,
            description: draft.spec.description,
          }),
      source: pending.source,
      toolsNotInTrace: pending.toolsNotInTrace,
      // The chat said how often: "When it runs" starts there. With no
      // suggestion it stays "Only when I start it", whatever the name says.
      ...(pending.suggestedSchedule
        ? {
            schedule: {
              runMode: "cron" as const,
              cronExpr: pending.suggestedSchedule.cron,
              // "" → the editor fills in this browser's timezone.
              timezone: pending.suggestedSchedule.timezone,
              suggestedNote: pending.suggestedSchedule.note,
            },
          }
        : {}),
      fromChat: true,
      origin: pending.origin,
      draftId: pending.draftId,
      n: ++seedNonce,
    })
    setCreatingNew(true)
  }

  // The workflow a draft became now exists. Only now is the offer it came
  // from accepted: opening the draft never was an answer, so cancelling the
  // review leaves the chip or the suggested workflow where it was.
  const acceptOrigin = (origin: PendingWorkflowDraft["origin"]) => {
    const uid = authUser()?.uid
    if (!uid || !origin) return
    if (origin.suggestionPairId)
      void setWorkflowSuggestionStatus(
        uid,
        origin.suggestionPairId,
        "accepted"
      ).then((res) => {
        // A failed record leaves the offer open, which is what the server
        // still says.
        if (res.ok && authUser()?.uid === uid)
          applyWorkflowSuggestion(queryClient, res.ok)
      })
    if (origin.recommendationId) {
      const id = origin.recommendationId
      recommendations.forget(id)
      void setWorkflowRecommendationStatus(uid, id, "accepted").then((res) => {
        if (!res.err) return
        // Not recorded: it comes back on the next load, which is honest.
        console.warn("[workflow-recommendations] status not recorded", res.err)
        recommendations.refresh()
      })
    }
  }

  // Where focus goes back to when an editor opened by "New workflow" closes.
  // The list (and the button with it) re-renders as new nodes, so the button
  // is reached through its ref when the one that was pressed is gone.
  let editorTrigger: HTMLElement | null = null
  let newWorkflowButton: HTMLButtonElement | undefined
  const setNewWorkflowButton = (el: HTMLButtonElement) => {
    newWorkflowButton = el
  }
  // Moving between the list, a workflow's page, a run and the editor removes
  // the button that was pressed, and so does deleting a row. Focus goes to
  // what is on the page instead of falling to <body>.
  let releaseFocus: (() => void) | undefined
  let left = false
  onCleanup(() => {
    left = true
    releaseFocus?.()
  })
  const holdFocus = (target: () => HTMLElement | null | undefined) => {
    releaseFocus?.()
    // A save or delete can finish after the page is left.
    if (left) return
    releaseFocus = holdFocusWhileDropped(target, { preventScroll: true })
  }
  // A workflow's page and a run's page start with their own Back button. A
  // link to a workflow that is gone shows the list under a notice, so focus
  // goes to its Dismiss. The editor focuses its own title.
  const viewFocusTarget = () => {
    if (creatingNew()) return null
    const root = scrollRoot()
    if (selectedRunId()) return root?.querySelector<HTMLElement>("button")
    if (selectedAutomationId() || selectedRecipeId())
      return (
        root?.querySelector<HTMLElement>("[data-run-unavailable] button") ??
        root?.querySelector<HTMLElement>("button")
      )
    return newWorkflowButton
  }
  // Deleting or restoring a row removes the button that was pressed. Focus
  // goes to the row now in its place, the last row, or New workflow.
  const holdFocusOnRow = (index: number) =>
    holdFocus(() => {
      const open = scrollRoot()?.querySelectorAll<HTMLElement>(
        ".workflow-directory-open"
      )
      return open?.[Math.min(index, open.length - 1)] ?? newWorkflowButton
    })
  // The confirmation dialog waits for this and says so when it fails.
  const deleteRow = async (row: WorkflowRow, remove: () => unknown) => {
    const index = rows().indexOf(row)
    await remove()
    holdFocusOnRow(index)
  }
  const askToDelete = async (
    automation: Automation,
    run: (remove: () => Promise<unknown>) => unknown
  ) => {
    const recipeId =
      automation.executionMode === "recipe" ? automation.recipeId : ""
    let main = mainAutomationsData()?.automations
    // Deleting the workflow deletes all its schedules, so another one must be
    // known about before asking.
    if (recipeId && !main) {
      const read = await mainAutomationsQ.refetch()
      main = read.isError ? undefined : read.data?.automations
      if (!main) {
        toast.error(t(msg("Couldn't load schedules. Try again.")))
        return
      }
    }
    deleteDialog(
      {
        automation,
        recipe: recipesData()?.recipes.find((r) => r.id === recipeId),
        schedules:
          recipeSchedules(recipeId, main, automationsData()?.automations) ?? [],
      },
      run
    )
  }
  const restores = createPressGuard()
  const restoreRow = async (row: WorkflowRow, recipeId: string) => {
    if (!restores.take(recipeId)) return
    const index = rows().indexOf(row)
    try {
      await setRecipeArchived.mutate({ id: recipeId, archived: false })
    } catch {
      return
    } finally {
      restores.release(recipeId)
    }
    holdFocusOnRow(index)
  }
  const dismissUnavailable = () =>
    setParams({ a: undefined, r: undefined, run: undefined }, { replace: true })
  const leaveRun = () => openRun(null)
  const openNew = () => {
    editorTrigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    setEditLoad(null)
    setEditorSeed(null)
    setCreatingNew(true)
  }
  const closeEditor = (keepDescription = false) => {
    if (!editorSeed()?.existing)
      setKeptDescription(keepDescription ? typedDescription : "")
    typedDescription = ""
    const trigger = editorTrigger
    editorTrigger = null
    setEditLoad(null)
    setCreatingNew(false)
    setEditorSeed(null)
    if (!trigger) return
    scheduleRestoreFocusIfDropped(() =>
      trigger.isConnected ? trigger : newWorkflowButton
    )
  }
  // Escape on a run goes to its workflow, and on a workflow to the list, as
  // each page's own back button does. Registered before the editor's step,
  // which opens on top of these pages.
  createEffect(
    () =>
      selectedRunId()
        ? leaveRun
        : selectedRecipeId()
          ? () => openRecipe(null)
          : selectedAutomationId()
            ? () => openAutomation(null)
            : undefined,
    (goBack) => {
      if (!goBack) return
      return registerSettingsEscapeStep(goBack)
    }
  )
  // Escape backs out of the editor to what was under it, as Cancel does (a
  // draft still saving finishes first). The next Escape leaves Settings.
  createEffect(creatingNew, (open) => {
    if (!open) return
    return registerSettingsEscapeStep(() =>
      runAfterSurfaceLeave(() => closeEditor(true))
    )
  })
  // A template seeds the editor with its steps and, when it has one, the plan
  // they were assembled from, so it opens on its outline (templateEditorSeed).
  const [editorAnchor, setEditorAnchor] = createSignal<HTMLDivElement>()
  // Picking a template replaces the blank editor (and the starters under it)
  // with the template's. Bring its top into view so the pick visibly did
  // something.
  const revealEditor = () =>
    requestAnimationFrame(() =>
      editorAnchor()?.scrollIntoView({ behavior: "smooth", block: "start" })
    )
  // An imported skill opens like a picked template: a fresh editor on the
  // draft, nothing saved until Create.
  const openImportedSkill = (seed: SkillImportSeed) =>
    runAfterSurfaceLeave(() => {
      setEditLoad(null)
      setEditorSeed({ ...seed, n: ++seedNonce })
      setCreatingNew(true)
      revealEditor()
    })

  const pickTemplate = (t: WorkflowTemplate) =>
    runAfterSurfaceLeave(() => {
      setEditLoad(null)
      setEditorSeed({ ...templateEditorSeed(t), n: ++seedNonce })
      setCreatingNew(true)
      revealEditor()
    })

  // After Create, open the new workflow's page (its runs and Run now) rather
  // than dropping the person back on the list to hunt for it. The list refetch
  // races the navigation, so hold a short "Opening…" state until it lands.
  const [openingCreated, setOpeningCreated] = createSignal(false)
  const afterSave = (saved: {
    recipeId: string
    automationId?: string
    open?: boolean
  }) => {
    const created = !editorSeed()?.existing
    if (!created && !saved.open) {
      // The save put its result in the lists and reads them again itself.
      // Reading them here as well would hide that result until it answers.
      // Saved without its schedule: this page's address was the schedule's.
      if (selectedAutomationId() && !saved.automationId)
        openRecipe(saved.recipeId)
      return
    }
    const refetched = Promise.allSettled([
      automationsQ.refetch(),
      recipesQ.refetch(),
    ])
    setOpeningCreated(true)
    openRecipe(saved.recipeId)
    void refetched.then(() => {
      setOpeningCreated(false)
      // The selection effect resets scroll when ?r=/?a= changes, but the page
      // itself only renders once the list lands, after the router's transition
      // — by then the editor's scroll offset had come back. Start the new page
      // at its title once it has actually painted.
      requestAnimationFrame(startAtTop)
      holdFocus(viewFocusTarget)
    })
  }
  onCleanup(() => setOpeningCreated(false))

  // Selection derives from the retained, UID-scoped projections. They already
  // bridge same-user resets and clear immediately across account boundaries.
  const listedAutomation = createMemo(() => {
    const id = selectedAutomationId()
    if (!id) return null
    return automationsData()?.automations.find((x) => x.id === id) ?? null
  })
  // The backend says the workflow is gone, or not this account's. A failed
  // refetch keeps the query's old data, so a deleted workflow still in the
  // cache would otherwise open as a live page, Run now included.
  const refused = (q: { isError: boolean; error: unknown }) =>
    q.isError && (hasErrorStatus(q.error, 404) || hasErrorStatus(q.error, 403))
  // As unlistedRecipe below, for a scheduled workflow's link (?a=).
  const unlistedAutomationId = () => {
    const id = selectedAutomationId()
    if (!id || selectedRunId()) return undefined
    if (automationsData() === undefined && !automationsQ.isError)
      return undefined
    return listedAutomation() ? undefined : id
  }
  const unlistedAutomationQ = useAutomation(unlistedAutomationId)
  const unlistedAutomation = () => {
    const id = unlistedAutomationId()
    if (refused(unlistedAutomationQ)) return null
    const a = id ? queryData(unlistedAutomationQ) : undefined
    return a && a.id === id ? a : null
  }
  const unlistedAutomationPending = () =>
    !!unlistedAutomationId() && unlistedAutomationQ.isPending
  const automationUnavailable = () =>
    !!unlistedAutomationId() &&
    unlistedAutomationQ.isError &&
    !unlistedAutomation()
  const selectedAutomation = createMemo(
    () => listedAutomation() ?? unlistedAutomation()
  )
  // A schedule and the workflow it runs are one thing to a person, so both
  // open the workflow's page, which has the steps, every run and the schedule.
  // The schedule's own page is for one that has no such page: a goal or a
  // script on its own, a workflow this account can't read, or a schedule in a
  // space whose list isn't loaded here (the workflow's page wouldn't show it).
  const linkedWorkflowId = () => {
    const a = selectedRunId() ? null : selectedAutomation()
    if (!a || a.executionMode !== "recipe" || a.status === "draft")
      return undefined
    return a.recipeId || undefined
  }
  const linkedListed = () =>
    recipesData()?.recipes.some((r) => r.id === linkedWorkflowId()) ?? false
  const linkedWorkflowQ = useRecipe(() =>
    linkedListed() || (recipesData() === undefined && !recipesQ.isError)
      ? undefined
      : linkedWorkflowId()
  )
  const linkedPage = createMemo<
    { state: "none" | "pending" } | { state: "open"; id: string }
  >(() => {
    const id = linkedWorkflowId()
    if (!id) return { state: "none" }
    const schedules = recipeSchedules(
      id,
      mainAutomationsData()?.automations,
      automationsData()?.automations
    )
    if (!schedules)
      return { state: mainAutomationsQ.isError ? "none" : "pending" }
    if (!schedules.some((s) => s.id === selectedAutomationId()))
      return { state: "none" }
    if (linkedListed() || linkedWorkflowQ.isSuccess)
      return { state: "open", id }
    return { state: linkedWorkflowQ.isError ? "none" : "pending" }
  })
  createEffect(
    () => {
      const page = linkedPage()
      return page.state === "open" ? page.id : undefined
    },
    (id) => {
      if (id) openRecipe(id)
    }
  )
  const listedRecipe = createMemo(() => {
    const id = selectedRecipeId()
    if (!id) return null
    return recipesData()?.recipes.find((x) => x.id === id) ?? null
  })
  // A workflow opened by id (a chat card's "Open workflow") that this list
  // doesn't hold: another space's, or deleted. It used to fall through to the
  // list, so the button looked like it did nothing (DITTO-1227). Fetch it:
  // the backend decides whether this account may open it.
  // A listed one is asked for too (its page reads the same query): the list
  // can be out of date, and still hold a workflow that is gone.
  const openRecipeId = () => {
    const id = selectedRecipeId()
    // Wait for the list while it loads; a list that failed to load still
    // leaves the workflow itself worth asking for.
    if (!id || selectedRunId()) return undefined
    if (recipesData() === undefined && !recipesQ.isError) return undefined
    return id
  }
  const openRecipeQ = useRecipe(openRecipeId)
  const recipeRefused = () => !!openRecipeId() && refused(openRecipeQ)
  const unlistedRecipe = () => {
    const id = openRecipeId()
    if (!id || listedRecipe()) return null
    const r = queryData(openRecipeQ)
    return r && r.id === id ? r : null
  }
  const unlistedRecipePending = () =>
    !!openRecipeId() && !listedRecipe() && openRecipeQ.isPending
  const selectedRecipe = createMemo(() =>
    recipeRefused() ? null : (listedRecipe() ?? unlistedRecipe())
  )
  const recipeUnavailable = () =>
    !!openRecipeId() && openRecipeQ.isError && !selectedRecipe()
  // Its page was open when it turned out to be gone: the button that was
  // pressed went with the page.
  createEffect(
    () => ({ shown: !!selectedRecipe(), gone: recipeRefused() }),
    ({ shown, gone }, previous) => {
      if (previous?.shown && !shown && gone) holdFocus(viewFocusTarget)
    }
  )
  // A list that still holds the refused workflow is out of date.
  createEffect(
    () => recipeRefused() && !!listedRecipe(),
    (stale) => {
      if (stale) void queryClient.invalidateQueries({ queryKey: ["recipes"] })
    }
  )

  // --- facet chips ---
  const scheduleLabel = (a: Automation) =>
    a.triggerType === "event"
      ? t(msg("When an event arrives"))
      : a.triggerType === "once"
        ? a.runAt
          ? t(msg("Once at {{time}}"), {
              time: fmtShortDateTime(a.runAt),
            })
          : t(msg("Once"))
        : formatCron(a.cronExpr, a.timezone)

  const automationUsage = (a: Automation): string => {
    const parts: string[] = []
    const left = runsLeftLabel(a, t)
    if (left) parts.push(left)
    else if (a.runCount === 1) parts.push(t(msg("1 run")))
    else if (a.runCount > 1)
      parts.push(t(msg("{{count}} runs"), { count: a.runCount }))
    if (a.expiresAt && !isCompletedByLimit(a))
      parts.push(
        t(msg("ends {{date}}"), {
          date: new Date(a.expiresAt).toLocaleDateString(),
        })
      )
    if (a.budgetMillicents > 0)
      parts.push(
        t(msg("{{spent}} / {{budget}} budget"), {
          spent: fmtCost(a.spentMillicents),
          budget: fmtCost(a.budgetMillicents),
        })
      )
    else if (a.spentMillicents > 0)
      parts.push(
        t(msg("{{spent}} spent"), { spent: fmtCost(a.spentMillicents) })
      )
    return parts.join(" · ")
  }

  return (
    <section
      class="main-surface-shell"
      aria-label={t(msg("Workflows"))}
      data-main-surface="workflows"
    >
      <div class="main-surface-body">
        <div
          ref={setScrollRoot}
          class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 min-[701px]:px-8"
        >
          <div class="max-w-4xl">
            {/* Single-page creation takes precedence over everything. */}
            <Show
              when={creatingNew()}
              fallback={
                <>
                  {/* Run detail (disambiguated by ?a=/?r=), then detail, then list. */}
                  <Show
                    when={!selectedRunId()}
                    fallback={
                      <Show
                        when={selectedRecipeId()}
                        fallback={
                          <AutomationRunDetail
                            runId={selectedRunId() as string}
                            onBack={leaveRun}
                          />
                        }
                      >
                        <RecipeRunDetail
                          runId={selectedRunId() as string}
                          onBack={leaveRun}
                          onFix={fixWorkflow}
                          onOpenRun={openRun}
                        />
                      </Show>
                    }
                  >
                    <Show
                      when={
                        !selectedAutomation() &&
                        !selectedRecipe() &&
                        !unlistedRecipePending() &&
                        !unlistedAutomationPending() &&
                        !(
                          openingCreated() &&
                          (selectedAutomationId() || selectedRecipeId())
                        )
                      }
                      fallback={
                        <Show
                          when={
                            selectedRecipe() ||
                            (selectedAutomation() &&
                              linkedPage().state === "none")
                          }
                          fallback={
                            <p
                              role="status"
                              class="text-sm text-muted-foreground"
                            >
                              <T>Opening workflow…</T>
                            </p>
                          }
                        >
                          <Show
                            when={selectedRecipe()}
                            fallback={
                              <AutomationDetail
                                automation={selectedAutomation() as Automation}
                                onBack={() => openAutomation(null)}
                                onPageChange={startAtTop}
                                initialRunOrder={pickedRunOrder()}
                                onRunOrderChange={pickRunOrder}
                                onSelectRun={openRunFromPage}
                                onDelete={() =>
                                  askToDelete(
                                    selectedAutomation() as Automation,
                                    async (remove) => {
                                      await remove()
                                      openAutomation(null)
                                    }
                                  )
                                }
                                writable={isWritable()}
                                onEdit={editSelectedAutomation()}
                              />
                            }
                          >
                            <RecipeDetail
                              recipe={selectedRecipe() as Recipe}
                              schedules={recipeSchedules(
                                selectedRecipeId(),
                                mainAutomationsData()?.automations,
                                automationsData()?.automations
                              )}
                              schedulesError={mainAutomationsQ.isError}
                              onRetrySchedules={() =>
                                void mainAutomationsQ.refetch()
                              }
                              onRefreshSchedules={async () => {
                                // A schedule can sit in either scope, so both are
                                // read again. An unresolved workspace has no list
                                // to read, so Edit waits for it.
                                if (!activeGraph().ready) return undefined
                                const [main, active] = await Promise.all([
                                  mainAutomationsQ.refetch(),
                                  automationsQ.refetch(),
                                ])
                                if (
                                  main.isError ||
                                  active.isError ||
                                  !main.data ||
                                  !active.data
                                )
                                  return undefined
                                return recipeSchedules(
                                  selectedRecipeId(),
                                  main.data.automations,
                                  active.data.automations
                                )
                              }}
                              onBack={() => openRecipe(null)}
                              askInputs={askInputsFor === selectedRecipeId()}
                              onInputsClosed={() => {
                                askInputsFor = undefined
                              }}
                              onPageChange={startAtTop}
                              initialRunOrder={pickedRunOrder()}
                              onRunOrderChange={pickRunOrder}
                              onSelectRun={openRunFromPage}
                              onSelectScheduleRun={(automationId, runId) => {
                                rememberPage(runId, automationId)
                                openAutomationRun(automationId, runId)
                              }}
                              onRemoveSchedule={(schedule) =>
                                void askToDelete(schedule, async (remove) => {
                                  await remove()
                                  holdFocus(viewFocusTarget)
                                })
                              }
                              onDeleted={() => openRecipe(null)}
                              onSavedAsNew={(recipeId) =>
                                afterSave({ recipeId, open: true })
                              }
                              writable={isWritable()}
                            />
                          </Show>
                        </Show>
                      }
                    >
                      <div class={viewStack}>
                        <Show when={starterId(params.starter)} keyed>
                          {(id) => (
                            <WorkflowStarter
                              id={id}
                              personal={
                                activeGraph().status === "main" &&
                                activeGraph().canWrite
                              }
                              onOpen={(r) =>
                                setParams(
                                  {
                                    starter: undefined,
                                    r,
                                    a: undefined,
                                    run: undefined,
                                  },
                                  { replace: true }
                                )
                              }
                              onDismiss={() =>
                                setParams(
                                  { starter: undefined },
                                  { replace: true }
                                )
                              }
                            />
                          )}
                        </Show>
                        <Show when={automationUnavailable()}>
                          <div class="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                            <RunUnavailable
                              error={unlistedAutomationQ.error}
                              subject="workflow"
                              where="Workflows › open scheduled workflow"
                              onRetry={() => void unlistedAutomationQ.refetch()}
                            >
                              <SecondaryAction onClick={dismissUnavailable}>
                                <T>Dismiss</T>
                              </SecondaryAction>
                            </RunUnavailable>
                          </div>
                        </Show>
                        <Show when={recipeUnavailable()}>
                          <div class="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                            <RunUnavailable
                              error={openRecipeQ.error}
                              subject="workflow"
                              where="Workflows › open workflow"
                              onRetry={() => void openRecipeQ.refetch()}
                            >
                              <SecondaryAction onClick={dismissUnavailable}>
                                <T>Dismiss</T>
                              </SecondaryAction>
                            </RunUnavailable>
                          </div>
                        </Show>
                        {/* With no room for a readable line beside them, the
                            controls go on their own row below the text. */}
                        <div class="flex flex-wrap items-start justify-between gap-3">
                          <div class="min-w-0 flex-1 basis-64">
                            <p class="text-sm text-muted-foreground">
                              <T>
                                Work Ditto does for you — run it anytime, or on
                                a schedule.
                              </T>
                            </p>
                            {/* Only worth reading when the limit is close. */}
                            <Show
                              when={
                                cap() > 0 && activeAutomations() >= cap() * 0.8
                              }
                            >
                              <p class="mt-1 text-xs text-muted-foreground">
                                <T>
                                  <Var>{activeAutomations()}</Var> of{" "}
                                  <Var>{cap()}</Var> scheduled workflows used
                                </T>
                              </p>
                            </Show>
                          </div>
                          <div class="flex max-w-full shrink-0 flex-wrap items-center gap-3">
                            <label class="relative flex min-h-11 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground md:min-h-8">
                              {/* Beside the box, in space of its own: nothing
                                  moves as it comes and goes. */}
                              <Show when={archivedLoading()}>
                                <Loader2
                                  size={12}
                                  aria-hidden="true"
                                  data-testid="archived-loading"
                                  class="absolute right-full mr-1 animate-spin motion-reduce:animate-none"
                                />
                              </Show>
                              <input
                                ref={(el: HTMLInputElement) => {
                                  archivedToggle = el
                                }}
                                type="checkbox"
                                checked={showArchived()}
                                onChange={(e) =>
                                  setShowArchived(e.currentTarget.checked)
                                }
                              />
                              <T>Show archived</T>
                            </label>
                            <Show when={showArchived()}>
                              <span role="status" class="sr-only">
                                <Show when={archivedLoading()}>
                                  <T>Loading archived workflows…</T>
                                </Show>
                              </span>
                            </Show>
                            <Show
                              when={
                                showTodos() && activeTodoRoute(activeGraph())
                              }
                            >
                              <a
                                class="text-sm underline-offset-2 hover:underline"
                                href={activeTodoRoute(activeGraph())}
                              >
                                <T>Open to-dos</T>
                              </a>
                            </Show>
                            <Show when={!isEmpty()}>
                              <PrimaryAction
                                ref={setNewWorkflowButton}
                                class="shrink-0"
                                onClick={openNew}
                              >
                                <T>New workflow</T>
                              </PrimaryAction>
                            </Show>
                          </div>
                        </div>

                        <Show when={(approvalsData()?.actions.length ?? 0) > 0}>
                          <div class="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                            <AlertTriangle
                              size={15}
                              class="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400"
                            />
                            <div class="min-w-0">
                              <p class="font-medium text-amber-700 dark:text-amber-300">
                                <Show
                                  when={
                                    (approvalsData()?.actions.length ?? 0) > 1
                                  }
                                  fallback={
                                    <T>
                                      A workflow is waiting for your approval
                                    </T>
                                  }
                                >
                                  <T>
                                    <Var>
                                      {String(approvalsData()?.actions.length)}
                                    </Var>{" "}
                                    workflow actions are waiting for your
                                    approval
                                  </T>
                                </Show>
                              </p>
                              <p class="mt-0.5 text-xs text-muted-foreground">
                                <T>
                                  These runs are paused and will not continue
                                  until you approve or reject them.
                                </T>
                              </p>
                              <ul class="mt-1.5 flex flex-wrap gap-1.5">
                                <For
                                  each={approvalsData()?.actions.slice(0, 6)}
                                >
                                  {(a) => (
                                    <li>
                                      <button
                                        type="button"
                                        class="rounded-md border border-amber-500/40 bg-background/60 px-2 py-0.5 text-xs! text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                                        title={
                                          a.summary ||
                                          toolActionTitle(a.toolName, t)
                                        }
                                        disabled={!a.recipeId}
                                        onClick={() =>
                                          openRecipeRun(
                                            a.recipeId,
                                            a.recipeRunId
                                          )
                                        }
                                      >
                                        {toolActionTitle(a.toolName, t)}
                                        <Show when={a.summary}>
                                          <span class="block max-w-60 truncate">
                                            {a.summary}
                                          </span>
                                        </Show>
                                      </button>
                                    </li>
                                  )}
                                </For>
                                <Show
                                  when={
                                    (approvalsData()?.actions.length ?? 0) > 6
                                  }
                                >
                                  <li class="self-center text-xs text-muted-foreground">
                                    <T>
                                      +
                                      <Var>
                                        {String(
                                          (approvalsData()?.actions.length ??
                                            0) - 6
                                        )}
                                      </Var>{" "}
                                      more
                                    </T>
                                  </li>
                                </Show>
                              </ul>
                            </div>
                          </div>
                        </Show>

                        <SuggestedWorkflows
                          onDraft={(pending) => {
                            setParams(
                              { a: undefined, r: undefined, run: undefined },
                              { replace: true }
                            )
                            openDraft(pending)
                          }}
                          onOpenChat={(sessionId) =>
                            runAfterSurfaceLeave(() =>
                              surfaces.openThread(sessionId)
                            )
                          }
                          focusId={focusRecommendation}
                          onFocused={() => setFocusRecommendation(null)}
                        />

                        <Show when={archivedFailed() && !listError()}>
                          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
                            <span role="alert" class="text-destructive">
                              <T>Couldn't load archived workflows.</T>
                            </span>
                            <SecondaryAction
                              disabled={archivedRecipesQ.isFetching}
                              onClick={retryArchived}
                            >
                              <Show
                                when={archivedRecipesQ.isFetching}
                                fallback={<T>Retry</T>}
                              >
                                <T>Retrying…</T>
                              </Show>
                            </SecondaryAction>
                          </div>
                        </Show>

                        <Show
                          when={!listError()}
                          fallback={
                            <div class="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                              <span>
                                <T>Couldn't load workflows.</T>
                              </span>
                              <SecondaryAction
                                onClick={(event) => {
                                  // Retry disappears while loading. Move focus now so
                                  // the response cannot undo later keyboard navigation.
                                  if (
                                    event.detail === 0 &&
                                    document.activeElement ===
                                      event.currentTarget
                                  )
                                    archivedToggle?.focus()
                                  automationsQ.refetch()
                                  recipesQ.refetch()
                                  if (needsArchivedRecipes())
                                    archivedRecipesQ.refetch()
                                }}
                              >
                                <T>Retry</T>
                              </SecondaryAction>
                            </div>
                          }
                        >
                          <Show
                            when={!listPending()}
                            fallback={
                              <p class="text-sm text-muted-foreground">
                                <T>Loading…</T>
                              </p>
                            }
                          >
                            <Show
                              when={rows().length > 0}
                              fallback={
                                <div class="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-8 text-center">
                                  <CalendarClock class="h-7 w-7 text-muted-foreground" />
                                  <p class="text-sm text-muted-foreground">
                                    <T>
                                      No workflows yet. Create one here, or ask
                                      Ditto in chat — e.g. "Every morning at
                                      9am, summarize the memories I saved
                                      yesterday."
                                    </T>
                                  </p>
                                  <PrimaryAction
                                    ref={setNewWorkflowButton}
                                    onClick={openNew}
                                  >
                                    <T>New workflow</T>
                                  </PrimaryAction>
                                </div>
                              }
                            >
                              <div class="flex flex-col">
                                <For each={rows()}>
                                  {(row) => (
                                    <div
                                      aria-busy={
                                        editLoad()?.rowKey === rowKey(row) &&
                                        editRecipeQ.isFetching
                                          ? "true"
                                          : "false"
                                      }
                                    >
                                      <Show
                                        when={row.kind === "automation"}
                                        fallback={
                                          <RecipeRow
                                            callersWarning={callersWarning}
                                            recipe={
                                              (row as { recipe: Recipe }).recipe
                                            }
                                            onOpen={() =>
                                              openRecipe(
                                                (row as { recipe: Recipe })
                                                  .recipe.id
                                              )
                                            }
                                            onConfigure={() =>
                                              editWorkflow(row)
                                            }
                                            onCollectInputs={collectInputs}
                                            onRun={startRecipeRun}
                                            starting={runStarts.held(row.id)}
                                            restoring={restores.held(row.id)}
                                            writable={isWritable()}
                                            onRestore={(id) =>
                                              void restoreRow(row, id)
                                            }
                                            onDelete={(id) =>
                                              deleteRow(row, () =>
                                                delRecipe.mutate(id)
                                              )
                                            }
                                          />
                                        }
                                      >
                                        <AutomationRow
                                          automation={
                                            (row as { automation: Automation })
                                              .automation
                                          }
                                          recipe={
                                            (row as { recipe?: Recipe }).recipe
                                          }
                                          scheduleLabel={scheduleLabel}
                                          usage={automationUsage}
                                          onOpen={() =>
                                            openScheduled(
                                              row as {
                                                automation: Automation
                                                recipe?: Recipe
                                              }
                                            )
                                          }
                                          onOpenFinalRun={() => {
                                            const a = (
                                              row as { automation: Automation }
                                            ).automation
                                            if (
                                              a.finalRecipeRunId &&
                                              a.recipeId
                                            ) {
                                              openRecipeRun(
                                                a.recipeId,
                                                a.finalRecipeRunId
                                              )
                                            } else if (a.finalRunId) {
                                              openAutomationRun(
                                                a.id,
                                                a.finalRunId
                                              )
                                            }
                                          }}
                                          onConfigure={() => editWorkflow(row)}
                                          onRun={() =>
                                            startAutomationRun(
                                              (
                                                row as {
                                                  automation: Automation
                                                }
                                              ).automation
                                            )
                                          }
                                          starting={runStarts.held(row.id)}
                                          restoring={restores.held(
                                            (row as { automation: Automation })
                                              .automation.recipeId
                                          )}
                                          onToggle={(id, enabled) =>
                                            setEnabled.mutate({ id, enabled })
                                          }
                                          writable={isWritable()}
                                          onRestore={(recipeId) =>
                                            void restoreRow(row, recipeId)
                                          }
                                          onDelete={() =>
                                            askToDelete(
                                              (
                                                row as {
                                                  automation: Automation
                                                }
                                              ).automation,
                                              (remove) => deleteRow(row, remove)
                                            )
                                          }
                                        />
                                      </Show>
                                      <Show
                                        when={
                                          editLoad()?.rowKey === rowKey(row)
                                        }
                                      >
                                        <div class="mt-1 flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                                          <Show
                                            when={editRecipeQ.isError}
                                            fallback={
                                              <span
                                                role="status"
                                                class="text-muted-foreground"
                                              >
                                                <T>Loading workflow…</T>
                                              </span>
                                            }
                                          >
                                            <span
                                              role="alert"
                                              class="text-[var(--app-danger,var(--destructive))]"
                                            >
                                              <T>
                                                Couldn't open this workflow.
                                              </T>
                                            </span>
                                            <SecondaryAction
                                              onClick={() =>
                                                void editRecipeQ.refetch()
                                              }
                                            >
                                              <T>Retry opening workflow</T>
                                            </SecondaryAction>
                                          </Show>
                                          <SecondaryAction
                                            onClick={() => setEditLoad(null)}
                                          >
                                            <T>Cancel opening</T>
                                          </SecondaryAction>
                                        </div>
                                      </Show>
                                    </div>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </Show>
                        </Show>
                      </div>
                    </Show>
                  </Show>
                </>
              }
            >
              {/* Single-page workflow editor. A new, still blank one offers
                  the starter templates under "describe it"; picking one
                  re-seeds the editor with it. */}
              <div class={viewStack}>
                {/* Takes no room of its own above the editor. */}
                <div ref={setEditorAnchor} class="-mb-6 scroll-mt-4" />
                {/* Keyed so a picked template re-seeds a fresh editor. */}
                <Show when={`wf-${editorSeed()?.n ?? 0}`} keyed>
                  <WorkflowEditor
                    seedName={editorSeed()?.name}
                    seedSteps={editorSeed()?.steps}
                    seedInputs={editorSeed()?.inputs}
                    seedDescription={editorSeed()?.description}
                    seedPlan={editorSeed()?.plan}
                    seedAdvancedSpec={editorSeed()?.advancedSpec}
                    starters={() => (
                      <>
                        <WorkflowTemplateGallery onPick={pickTemplate} />
                        <SkillImportPanel onOpen={openImportedSkill} />
                      </>
                    )}
                    seedSchedule={editorSeed()?.schedule}
                    seedRunsInChat={editorSeed()?.runsInChat}
                    seedOwner={editorSeed()?.owner}
                    seedOutputRouting={editorSeed()?.outputRouting}
                    existing={editorSeed()?.existing}
                    source={editorSeed()?.source}
                    toolsNotInTrace={editorSeed()?.toolsNotInTrace}
                    fromChat={editorSeed()?.fromChat}
                    entry={editorSeed()?.origin?.entry}
                    seedDraftId={editorSeed()?.draftId}
                    onCreated={() => acceptOrigin(editorSeed()?.origin)}
                    revisePrompt={editorSeed()?.revisePrompt}
                    onViewRuns={() => viewRunsFor(editorSeed()?.existing)}
                    seedPrompt={editorSeed() ? undefined : keptDescription()}
                    onDescription={(text) => {
                      typedDescription = text
                    }}
                    onDone={() => closeEditor()}
                    onSaved={afterSave}
                  />
                </Show>
              </div>
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}

// --- row components (kept local; each mirrors its source surface's row) ---

// A button that goes busy under the first click of a double-click. The second
// still lands on it, rather than on the page behind, which would take focus
// and select the label.
const takesBothClicks = "select-none aria-disabled:pointer-events-auto"

// How much the workflow does, in steps. The list omits a scheduled workflow's
// steps until its recipe loads, so an unknown count shows nothing rather than a
// guess ("multi-step" on a one-step workflow was exactly such a guess).
const StructureChip: Component<{ steps?: number }> = (props) => (
  <Show when={props.steps}>
    {(n) => (
      <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
        <Plural n={n()} one="{n} step" other="{n} steps" />
      </span>
    )}
  </Show>
)

// Editing is its own action: opening a row shows the workflow's page (its runs
// and Run now), which is what a person looking for their workflow wants.
const ConfigureButton: Component<{ name: string; onClick: () => void }> = (
  props
) => {
  const t = useT()
  const label = () => t(msg("Edit {{name}}"), { name: props.name })
  return (
    <SecondaryAction
      title={label()}
      aria-label={label()}
      onClick={() => props.onClick()}
    >
      <T>Edit</T>
    </SecondaryAction>
  )
}

const DraftChip: Component = () => (
  <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
    <T>Draft</T>
  </span>
)

const ArchivedChip: Component = () => (
  <span
    class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
    data-testid="workflow-archived-chip"
  >
    <T>Archived</T>
  </span>
)

/**
 * NeedsApprovalChip marks a workflow whose run is blocked on the user. It is
 * deliberately the loudest thing on the row: a parked run makes no progress
 * until someone acts, and hundreds sat unnoticed because nothing said so.
 */
const NeedsApprovalChip: Component<{ count: number }> = (props) => (
  <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
    <Show when={props.count > 0} fallback={<T>Needs you</T>}>
      <T>
        <Var>{String(props.count)}</Var> need you
      </T>
    </Show>
  </span>
)

function validRunDate(value: string | null): string {
  if (!value) return ""
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "" : fmtShortDateTime(value)
}

// "Last run · Completed · date", or, when it finished with nothing to show,
// "Last run found nothing", never "Completed". Stated plainly, with no
// warning mark: the list can't tell a first run from a quiet week, and the
// run's own page (and the first-run alert) say when something is wrong.
const LastRunLine: Component<{
  state: WorkflowRunState
  onOpenRun?: () => void
}> = (props) => {
  const inner = () => (
    <>
      <Show
        when={lastRunDecision(props.state)}
        fallback={
          <Show
            when={lastRunFoundNothing(props.state)}
            fallback={
              <>
                <span>
                  <T>Last run</T>
                </span>
                <StatusBadge status={props.state.status} />
              </>
            }
          >
            <span data-run-outcome="empty">
              <T>Last run found nothing</T>
            </span>
          </Show>
        }
      >
        {(outcome) => <LastRunDecision outcome={outcome()} />}
      </Show>
      <Show when={validRunDate(props.state.lastRunAt)}>
        {(date) => <time datetime={props.state.lastRunAt!}>{date()}</time>}
      </Show>
    </>
  )
  return (
    <Show
      when={props.onOpenRun}
      fallback={<div class="workflow-directory-result">{inner()}</div>}
    >
      {(open) => (
        <button
          type="button"
          data-testid="workflow-last-run-link"
          class="workflow-directory-result cursor-pointer text-left hover:underline"
          onClick={() => open()()}
        >
          {inner()}
        </button>
      )}
    </Show>
  )
}

const AutomationRow: Component<{
  automation: Automation
  recipe?: Recipe
  writable: boolean
  scheduleLabel: (a: Automation) => string
  usage: (a: Automation) => string
  onOpen: () => void
  onOpenFinalRun?: () => void
  onConfigure: () => void
  onRun: (id: string) => void
  /** Run now or Restore was pressed and has not been answered yet. */
  starting: boolean
  restoring: boolean
  onToggle: (id: string, enabled: boolean) => void
  onRestore: (recipeId: string) => void
  onDelete: () => void
}> = (props) => {
  const t = useT()
  const a = () => props.automation
  // Every row has the same buttons, so each one says which workflow it is for.
  const name = () => a().name || t(msg("Untitled draft"))
  const isArchived = () => Boolean(props.recipe?.archivedAt)
  const completedByLimit = () => isCompletedByLimit(a())
  const hasFinalRun = () =>
    Boolean((a().finalRecipeRunId && a().recipeId) || a().finalRunId)
  // For a scheduled multi-step workflow this resolves to the RECIPE's run state:
  // the automation row is only the ~25ms dispatch and always reads "completed".
  const runState = () => runStateForAutomation(props.automation, props.recipe)
  return (
    <div class="workflow-directory-row">
      <div class="min-w-0 flex-1">
        <button
          type="button"
          class="workflow-directory-open w-full text-left"
          // A draft has no page yet: opening it means continuing to edit it.
          onClick={() =>
            a().status === "draft" ? props.onConfigure() : props.onOpen()
          }
        >
          <div class="workflow-directory-title">
            <CalendarClock size={15} class="text-muted-foreground" />
            <div class="workflow-directory-name">
              <span class="font-medium">{name()}</span>
              <Show when={a().status === "draft"}>
                <DraftChip />
              </Show>
              <Show when={isArchived()}>
                <ArchivedChip />
              </Show>
              <Show when={completedByLimit()}>
                <span class="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <T>Completed</T>
                </span>
              </Show>
              <StructureChip
                steps={
                  a().executionMode === "recipe"
                    ? props.recipe?.steps.length
                    : // A goal or a script on its own is one step.
                      1
                }
              />
              <Show when={needsApproval(runState())}>
                <NeedsApprovalChip count={runState().pendingActions} />
              </Show>
              {/* A system pause names its reason; the plain chip is for a pause the
                  owner chose. Showing both would say "paused" twice. */}
              <WorkflowAttentionChip automation={a()} />
              <Show
                when={
                  a().status !== "draft" &&
                  !isArchived() &&
                  !completedByLimit() &&
                  !a().enabled &&
                  !attentionFor(a())
                }
              >
                <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  <Show when={isOneTimeDone(a())} fallback={<T>paused</T>}>
                    <T>Finished</T>
                  </Show>
                </span>
              </Show>
            </div>
          </div>
          <Show when={a().description || a().goal}>
            <p class="workflow-directory-purpose text-sm text-muted-foreground">
              {a().description || a().goal}
            </p>
          </Show>
          <Show
            when={a().status === "draft"}
            fallback={
              <>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  {props.scheduleLabel(a())}
                  <Show when={a().nextRunAt && a().enabled}>
                    <T>
                      {" "}
                      · next <Var>{fmtShortDateTime(a().nextRunAt)}</Var>
                    </T>
                  </Show>
                </p>
                <Show when={completedByLimit()}>
                  <p class="mt-0.5 text-xs text-emerald-700 dark:text-emerald-300">
                    {completionSummaryText(a(), t)}
                  </p>
                </Show>
                <Show when={props.usage(a())}>
                  <p class="mt-0.5 text-xs text-muted-foreground">
                    {props.usage(a())}
                  </p>
                </Show>
              </>
            }
          >
            <p class="mt-0.5 text-xs text-muted-foreground">
              <T>Continue editing</T>
            </p>
          </Show>
        </button>
        <Show when={a().status !== "draft" && runState().status}>
          <LastRunLine
            state={runState()}
            onOpenRun={() =>
              hasFinalRun() && props.onOpenFinalRun
                ? props.onOpenFinalRun()
                : props.onOpen()
            }
          />
        </Show>
      </div>
      {/* Only its creator can change or start it; until then it is to look at. */}
      <Show when={!waitsForCreator(a())}>
        <ActionRow class="workflow-directory-actions shrink-0 gap-x-1">
          <Show
            when={!isArchived()}
            fallback={
              <Show when={props.writable && props.recipe}>
                {(archivedRecipe) => (
                  <SecondaryAction
                    title={t(msg("Restore {{title}}"), { title: name() })}
                    aria-label={t(msg("Restore {{title}}"), { title: name() })}
                    class={takesBothClicks}
                    disabled={props.restoring}
                    onClick={() => props.onRestore(archivedRecipe().id)}
                  >
                    <Show when={props.restoring} fallback={<T>Restore</T>}>
                      <T>Restoring…</T>
                    </Show>
                  </SecondaryAction>
                )}
              </Show>
            }
          >
            <Show
              when={completedByLimit() && hasFinalRun() && props.onOpenFinalRun}
            >
              <SecondaryAction
                title={t(msg("View final run: {{name}}"), { name: name() })}
                aria-label={t(msg("View final run: {{name}}"), {
                  name: name(),
                })}
                onClick={() => props.onOpenFinalRun?.()}
              >
                <T>Final run</T>
              </SecondaryAction>
            </Show>
            <Show when={a().status !== "draft"}>
              <SecondaryAction
                title={t(msg("Run now: {{name}}"), { name: name() })}
                aria-label={t(msg("Run now: {{name}}"), { name: name() })}
                onClick={() => props.onRun(a().id)}
                class={takesBothClicks}
                disabled={props.starting}
              >
                <Show when={props.starting} fallback={<T>Run now</T>}>
                  <T>Starting…</T>
                </Show>
              </SecondaryAction>
              {/* One-time and completed-by-limit workflows have no active recurring schedule to pause/resume. */}
              <Show when={a().triggerType !== "once" && !completedByLimit()}>
                <SecondaryAction
                  title={
                    a().enabled
                      ? t(msg("Pause {{name}}"), { name: name() })
                      : t(msg("Resume {{name}}"), { name: name() })
                  }
                  aria-label={
                    a().enabled
                      ? t(msg("Pause {{name}}"), { name: name() })
                      : t(msg("Resume {{name}}"), { name: name() })
                  }
                  onClick={() => props.onToggle(a().id, !a().enabled)}
                >
                  <Show when={a().enabled} fallback={<T>Resume</T>}>
                    <T>Pause</T>
                  </Show>
                </SecondaryAction>
              </Show>
            </Show>
            <ConfigureButton name={name()} onClick={props.onConfigure} />
          </Show>
          <DeleteAction
            title={t(msg("Delete {{name}}"), { name: name() })}
            aria-label={t(msg("Delete {{name}}"), { name: name() })}
            onClick={() => props.onDelete()}
          />
        </ActionRow>
      </Show>
    </div>
  )
}

const RecipeRow: Component<{
  recipe: Recipe
  writable: boolean
  /** Held by the page: a list refresh can replace this row while it asks. */
  callersWarning: (recipeId: string) => Promise<string | null>
  onOpen: () => void
  onConfigure: () => void
  onCollectInputs: (id: string) => void
  onRun: (id: string) => void
  /** Run now or Restore was pressed and has not been answered yet. */
  starting: boolean
  restoring: boolean
  onRestore: (id: string) => void
  onDelete: (id: string) => void | Promise<void>
}> = (props) => {
  const t = useT()
  const r = () => props.recipe
  // Every row has the same buttons, so each one says which workflow it is for.
  const name = () => r().name || t(msg("Untitled draft"))
  const isArchived = () => Boolean(r().archivedAt)
  // A guide has no run: starting it opens a chat, so its row says so.
  const startLabel = () =>
    r().runsInChat
      ? t(msg("Start in a chat: {{name}}"), { name: name() })
      : t(msg("Run now: {{name}}"), { name: name() })
  const { showConfirmationDialog } = useConfirmationDialog()
  // A standalone recipe rendered NO status at all, so one parked on approval
  // looked identical to an idle one.
  const recipeRunState = () => runStateForRecipe(props.recipe)
  return (
    <div class="workflow-directory-row">
      <div class="min-w-0 flex-1">
        <button
          type="button"
          class="workflow-directory-open w-full text-left"
          // A draft has no page yet: opening it means continuing to edit it.
          onClick={() =>
            r().status === "draft" ? props.onConfigure() : props.onOpen()
          }
        >
          <div class="workflow-directory-title">
            <CalendarClock size={15} class="text-muted-foreground" />
            <div class="workflow-directory-name">
              <span class="font-medium">{name()}</span>
              <Show when={r().status === "draft"}>
                <DraftChip />
              </Show>
              <Show when={isArchived()}>
                <ArchivedChip />
              </Show>
              <StructureChip steps={r().steps.length} />
              <Show when={needsApproval(recipeRunState())}>
                <NeedsApprovalChip count={recipeRunState().pendingActions} />
              </Show>
            </div>
          </div>
          <Show when={r().description}>
            <p class="workflow-directory-purpose text-sm text-muted-foreground">
              {r().description}
            </p>
          </Show>
          {/* An archived workflow already says so beside its name. */}
          <Show when={!isArchived()}>
            <p class="mt-0.5 text-xs text-muted-foreground">
              <Show
                when={r().status === "draft"}
                fallback={
                  <Show
                    when={r().runsInChat}
                    fallback={<T>Runs when you start it</T>}
                  >
                    <T>Runs in a chat when you start it</T>
                  </Show>
                }
              >
                <T>Continue editing</T>
              </Show>
            </p>
          </Show>
        </button>
        <Show when={r().status !== "draft" && recipeRunState().status}>
          <LastRunLine state={recipeRunState()} onOpenRun={props.onOpen} />
        </Show>
      </div>
      <ActionRow class="workflow-directory-actions shrink-0 gap-x-1">
        <Show
          when={!isArchived()}
          fallback={
            <Show when={props.writable}>
              <SecondaryAction
                title={t(msg("Restore {{title}}"), { title: name() })}
                aria-label={t(msg("Restore {{title}}"), { title: name() })}
                class={takesBothClicks}
                disabled={props.restoring}
                onClick={() => props.onRestore(r().id)}
              >
                <Show when={props.restoring} fallback={<T>Restore</T>}>
                  <T>Restoring…</T>
                </Show>
              </SecondaryAction>
            </Show>
          }
        >
          <Show when={r().status !== "draft"}>
            <SecondaryAction
              title={startLabel()}
              aria-label={startLabel()}
              onClick={() =>
                dispatchRecipeRun(r(), {
                  run: props.onRun,
                  collectInputs: props.onCollectInputs,
                })
              }
              class={takesBothClicks}
              disabled={props.starting}
            >
              <Show
                when={props.starting}
                fallback={
                  <Show when={r().runsInChat} fallback={<T>Run now</T>}>
                    <T>Start in a chat</T>
                  </Show>
                }
              >
                <T>Starting…</T>
              </Show>
            </SecondaryAction>
          </Show>
          <ConfigureButton name={name()} onClick={props.onConfigure} />
        </Show>
        <DeleteAction
          title={t(msg("Delete {{name}}"), { name: name() })}
          aria-label={t(msg("Delete {{name}}"), { name: name() })}
          onClick={async () => {
            const label = r().name || t(msg("this draft"))
            const id = r().id
            const onDelete = props.onDelete
            const warning = await props.callersWarning(id)
            if (warning === null) return
            showConfirmationDialog({
              title: t(msg("Delete workflow")),
              content: [t(msg("Delete {{label}}?"), { label }), warning]
                .filter(Boolean)
                .join(" "),
              confirmLabel: t(msg("Delete")),
              variant: "destructive",
              onConfirm: () => onDelete(id),
            })
          }}
        />
      </ActionRow>
    </div>
  )
}

export default WorkflowsSurface
