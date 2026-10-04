import { toolActionTitle } from "@/components/recipes/stepDescription"
import { AlertTriangle, CalendarClock, ChevronRight } from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import type {
  Automation,
  AutomationRun,
  AutomationWriteSpec,
} from "@/api/automations"
import {
  type InputParam,
  PERSONAL_MAIN_RECIPE_KG_ID,
  type Recipe,
  type RecipeWriteSpec,
  type WorkflowPlan,
} from "@/api/recipes"
import { msg, Plural, T, useT, Var } from "@/i18n"
import {
  useAutomationsList,
  useAutomationTools,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
} from "@/hooks/useAutomations"
import {
  useDeleteRecipe,
  usePendingRecipeActions,
  useRecipe,
  useRecipesList,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { AutomationDetail } from "@/components/automations/AutomationDetail"
import { AutomationRunDetail } from "@/components/automations/AutomationRunDetail"
import {
  fmtCost,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { formatCron } from "@/components/automations/cronFormat"
import { RecipeDetail } from "@/components/recipes/RecipeDetail"
import { useSelectedKgWritable } from "@/hooks/useAccessibleKnowledgeGraphs"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import {
  lastRunFoundNothing,
  needsApproval,
  runStateForAutomation,
  runStateForRecipe,
  type WorkflowRunState,
} from "./workflowRunState"
import { attentionFor } from "./workflowAttention"
import { WorkflowAttentionChip } from "./WorkflowAttentionBadges"
import {
  buildWorkflowRows,
  dispatchRecipeRun,
  type WorkflowRow,
} from "./workflowRow"
import { WorkflowTemplateGallery } from "./WorkflowTemplateGallery"
import { isSimpleTemplate, type WorkflowTemplate } from "./workflowTemplates"
import { WorkflowEditor } from "./WorkflowEditor"
import {
  consumeWorkflowTarget,
  pendingWorkflowTarget,
} from "./workflowNavigation"
import { keptStepLimits, type SimpleSeedStep } from "./simpleStepSpec"
import type { PendingWorkflowDraft } from "./workflowDraft"
import { SuggestedWorkflows } from "./SuggestedWorkflows"
import {
  ActionRow,
  DeleteAction,
  PrimaryAction,
  SecondaryAction,
  viewStack,
} from "./WorkflowActions"
import { useAuth } from "@/hooks/useAuth"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useWorkflowRecommendations } from "@/hooks/useWorkflowRecommendations"
import { markRecommendationsSeen } from "@/lib/workflowRecommendations"
import { applyWorkflowSuggestion } from "@/lib/workflowSuggestions"
import { setWorkflowSuggestionStatus } from "@/api/workflowSuggestions"
import { setWorkflowRecommendationStatus } from "@/api/workflowRecommendations"
import { hasErrorStatus } from "@/types/errors"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { scrollPageToTop } from "@/lib/scroll-reset-guard"
import { toast } from "sonner-solid"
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
  const automationsQ = useAutomationsList()
  const recipesQ = useRecipesList()
  // Parked runs are the reason this surface exists in its current form: a
  // scheduled workflow can suspend for approval at any time, with nobody
  // watching, so the banner has to appear on its own.
  const approvalsInbox = usePendingRecipeActions()
  const tools = useAutomationTools()
  const { user: authUser } = useAuth()
  const queryClient = useQueryClient()
  const surfaces = useSurfaceCoordinator()

  // Opening this page is what clears the nav's quiet suggestion count: every
  // open suggestion loaded while it is up counts as seen.
  const recommendations = useWorkflowRecommendations()
  createEffect(() => {
    const uid = authUser()?.uid
    if (!uid || !recommendations.loaded()) return
    markRecommendationsSeen(
      uid,
      recommendations.recommendations().map((r) => r.id)
    )
  })
  // A suggestion the chat home's starter prompt asked to bring into view.
  const [focusRecommendation, setFocusRecommendation] = createSignal<
    string | null
  >(null)
  // The suggestion that starter prompt led to: a draft made from it started
  // there, which the draft and created events record.
  const [starterRecommendation, setStarterRecommendation] = createSignal<
    string | null
  >(null)

  // Query resources are read by effects so background resets cannot register
  // the Settings Suspense boundary. Keep the last successful value while a
  // same-user reset fetches; a settled empty response remains authoritative.
  function retained<D>(query: {
    isSuccess: boolean
    data?: D
    error?: unknown
  }) {
    const [value, setValue] = createSignal<D>()
    let uid = authUser()?.uid
    let lastData: D | undefined
    let dataUID = uid
    createEffect(() => {
      const nextUID = authUser()?.uid
      const error = query.error
      const data = query.isSuccess && nextUID ? query.data : undefined
      if (!nextUID || nextUID !== uid) {
        uid = nextUID
        setValue(undefined)
      }
      if (!nextUID) return
      if (hasErrorStatus(error, 401) || hasErrorStatus(error, 403)) {
        setValue(undefined)
        return
      }
      if (data === undefined || (data === lastData && nextUID !== dataUID))
        return
      lastData = data
      dataUID = nextUID
      setValue(() => data)
    })
    return value
  }
  const automationsData = retained(automationsQ)
  const recipesData = retained(recipesQ)
  const approvalsData = retained(approvalsInbox.query)
  const toolsData = retained(tools)

  const setEnabled = useSetAutomationEnabled()
  const runAutomation = useRunAutomationNow()
  const delAutomation = useDeleteAutomation()
  // Hide write affordances on a read-only workspace (parity with the retired
  // AutomationsSurface); the backend rejects the write anyway.
  const isWritable = useSelectedKgWritable()
  const runRecipe = useRunRecipeNow()
  const delRecipe = useDeleteRecipe()

  // Per-user automation cap (live automations only). Shown so the limit is
  // visible before create starts failing.
  const cap = createMemo(() => toolsData()?.limits?.maxAutomationsPerUser ?? 0)
  const activeAutomations = createMemo(
    () =>
      (automationsData()?.automations ?? []).filter(
        (a) => a.status === "active"
      ).length
  )

  // Keep one wrapper per logical workflow. buildWorkflowRows necessarily makes
  // fresh join objects after each successful wire response; stable wrappers let
  // Solid's keyed <For> preserve a focused row while their reactive source is
  // updated in place.
  const rowCache = new Map<
    string,
    { row: WorkflowRow; update: (row: WorkflowRow) => void }
  >()
  let rowCacheUID = authUser()?.uid
  const stableRow = (next: WorkflowRow): WorkflowRow => {
    const id = next.kind === "automation" ? next.automation.id : next.recipe.id
    const key = `${next.kind}:${id}`
    const cached = rowCache.get(key)
    if (cached) {
      cached.update(next)
      return cached.row
    }
    const [source, setSource] = createSignal(next)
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
    rowCache.set(key, { row, update: setSource })
    return row
  }

  // Merged, deduplicated rows. A scheduled recipe collapses into its automation
  // row, and the retained inputs keep this computation out of reset suspense.
  const rows = createMemo<WorkflowRow[]>(() => {
    const nextUID = authUser()?.uid
    if (nextUID !== rowCacheUID) {
      rowCacheUID = nextUID
      rowCache.clear()
    }
    const automations = automationsData()?.automations ?? []
    const recipes = recipesData()?.recipes ?? []
    const next = buildWorkflowRows(automations, recipes).map(stableRow)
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
  // Moving between the list, a workflow's page and a run is a page change:
  // start each at the top. Otherwise opening a run from a long page, or the new
  // workflow after scrolling the editor, lands mid-page with its header hidden.
  // The scroller may be an ancestor (Settings' panel), whose reset guard would
  // otherwise put the old offset back once the taller list mounts again;
  // scrollPageToTop tells it this one is intended.
  const [scrollRoot, setScrollRoot] = createSignal<HTMLDivElement>()
  createEffect(
    on(
      () => [
        selectedAutomationId(),
        selectedRecipeId(),
        selectedRunId(),
        // Opening the editor (a draft from chat included) is a page too.
        creatingNew(),
        editorSeed()?.n,
      ],
      () => scrollPageToTop(scrollRoot()),
      { defer: true }
    )
  )
  const openRun = (id: string | null) =>
    setParams({ run: id ?? undefined }, { replace: true })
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
  const startRecipeRun = (id: string) =>
    runRecipe.mutate(
      { id, kgId: PERSONAL_MAIN_RECIPE_KG_ID },
      { onSuccess: (run) => openRecipeRun(id, run.id) }
    )
  const startAutomationRun = (a: Automation) =>
    runAutomation.mutate(a.id, {
      onSuccess: (run: AutomationRun) => {
        // A multi-step workflow's trigger may already name the run it started;
        // open that directly. Otherwise the trigger's run view follows it.
        if (run.recipeRunId && a.recipeId)
          openRecipeRun(a.recipeId, run.recipeRunId)
        else openAutomationRun(a.id, run.id)
      },
    })

  // A surface outside this page (an in-chat workflow card) asked to open a
  // workflow or one of its runs, or ("Save as workflow") a drafted one.
  createEffect(() => {
    const target = pendingWorkflowTarget()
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
      if (target.fromStarter) setStarterRecommendation(target.recommendationId)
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
  type EditorSchedule = {
    runMode: "manual" | "once" | "cron"
    cronExpr?: string
    runAt?: string
    timezone?: string
    // Prefilled from what the chat said ("Mondays at 9:00").
    suggestedNote?: string
  }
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
    // The plan a saved workflow's steps were assembled from, when it has one.
    plan?: WorkflowPlan
    // A branchy workflow (graph template / multi-step edit) opens the editor
    // straight into the inline graph editor, seeded with this spec.
    advancedSpec?: RecipeWriteSpec
    schedule?: EditorSchedule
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
      keepAutomation?: AutomationWriteSpec
    }
    n: number
  } | null>(null)
  let seedNonce = 0

  // A live recipe's full graph → a write spec the editor's inline graph editor
  // seeds from (step keys = ids so edges round-trip through an edit unchanged).
  const recipeToWriteSpec = (r: Recipe): RecipeWriteSpec => ({
    name: r.name,
    description: r.description,
    steps: r.steps.map((s) => ({
      name: s.name,
      // Round-trip the persisted id so an edit REWRITES each step in place
      // rather than replacing it. A replaced step gets a new id, which
      // invalidates the frontier of any run suspended on it.
      id: s.id,
      key: s.id,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      model: s.model,
      allowedTools: s.allowedTools,
      autoApproveTools: s.autoApproveTools,
      inputMapping: s.inputMapping,
      outputKey: s.outputKey,
      // What the step answers with: a schema of its own, or suggested next
      // steps. Neither has a control in the editor, so both ride through.
      outputSchema: s.outputSchema,
      suggestNextSteps: s.suggestNextSteps,
      control: s.control,
      condition: s.condition,
      onError: s.onError,
    })),
    edges: r.edges.map((e) => ({
      from: e.fromStepId,
      to: e.toStepId,
      kind: e.kind,
      guard: e.guard,
      ordinal: e.ordinal,
      maxIterations: e.maxIterations,
    })),
    inputSchema: r.inputSchema,
  })

  // Editing a multi-step workflow needs the recipe's steps (the list omits step
  // bodies), so we fetch them, then seed the editor — unless the flow branches
  // (has edges or control nodes), in which case it opens the advanced canvas.
  const [editLoad, setEditLoad] = createSignal<{
    rowKey: string
    userId: string | undefined
    automationId?: string
    keepAutomation?: AutomationWriteSpec
    recipeId: string
    name: string
    schedule: EditorSchedule
    revisePrompt?: string
  } | null>(null)
  const rowKey = (row: WorkflowRow) =>
    row.kind === "automation"
      ? `automation:${row.automation.id}`
      : `recipe:${row.recipe.id}`
  createEffect(
    on(
      () => authUser()?.uid,
      () => {
        setEditLoad(null)
        setCreatingNew(false)
        setEditorSeed(null)
      },
      { defer: true }
    )
  )

  // The existing schedule row's full spec, so a simple-editor save preserves its
  // budget/tools/limits (fields the editor doesn't surface).
  const automationToSpec = (a: Automation): AutomationWriteSpec => ({
    name: a.name,
    description: a.description,
    triggerType: a.triggerType,
    cronExpr: a.cronExpr,
    timezone: a.timezone,
    runAt: a.runAt,
    executionMode: a.executionMode,
    goal: a.goal,
    script: a.script,
    recipeId: a.recipeId,
    model: a.model,
    allowedTools: a.allowedTools,
    autoApproveTools: a.autoApproveTools,
    maxCostMillicents: a.maxCostMillicents,
    timeoutSeconds: a.timeoutSeconds,
    maxToolCalls: a.maxToolCalls,
    maxTurns: a.maxTurns,
    budgetMillicents: a.budgetMillicents,
    maxRuns: a.maxRuns,
    disableOnFailureCount: a.disableOnFailureCount,
    startAt: a.startAt,
    expiresAt: a.expiresAt,
    concurrencyPolicy: a.concurrencyPolicy,
  })
  const editRecipeQ = useRecipe(() => editLoad()?.recipeId)
  createEffect(() => {
    const el = editLoad()
    if (!el || el.userId !== authUser()?.uid || !editRecipeQ.isSuccess) return
    const r = editRecipeQ.data
    if (!r || r.id !== el.recipeId) return
    const linear =
      (r.edges?.length ?? 0) === 0 &&
      r.steps.every(
        (s) => (s.kind === "agentic" || s.kind === "script") && !s.condition
      )
    setEditLoad(null)
    if (!linear) {
      // Branches/loops → open the editor straight into its inline graph editor.
      setEditorSeed({
        name: el.name,
        advancedSpec: recipeToWriteSpec(r),
        schedule: el.schedule,
        revisePrompt: el.revisePrompt,
        existing: {
          automationId: el.automationId,
          recipeId: el.recipeId,
          keepAutomation: el.keepAutomation,
        },
        n: ++seedNonce,
      })
      setCreatingNew(true)
      return
    }
    setEditorSeed({
      name: el.name,
      steps: r.steps.map((s) => ({
        type: s.kind === "script" ? "script" : ("agentic" as const),
        goal: s.goal,
        script: s.script,
        backendId: s.id,
        name: s.name,
        autoApproveTools: s.autoApproveTools,
        allowedTools: s.allowedTools,
        model: s.model,
        outputKey: s.outputKey,
        inputMapping: s.inputMapping,
        outputSchema: s.outputSchema,
        suggestNextSteps: s.suggestNextSteps,
        onError: s.onError,
        limits: keptStepLimits(s),
      })),
      description: r.description,
      plan: r.plan ?? undefined,
      inputs: r.inputSchema,
      schedule: el.schedule,
      revisePrompt: el.revisePrompt,
      existing: {
        automationId: el.automationId,
        recipeId: el.recipeId,
        keepAutomation: el.keepAutomation,
      },
      n: ++seedNonce,
    })
    setCreatingNew(true)
  })

  // <input type=datetime-local> local wall-clock from an ISO string.
  const toLocalInput = (iso?: string | null): string => {
    if (!iso) return ""
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  const automationSchedule = (a: Automation): EditorSchedule =>
    a.triggerType === "cron"
      ? { runMode: "cron", cronExpr: a.cronExpr, timezone: a.timezone }
      : { runMode: "once", runAt: toLocalInput(a.runAt), timezone: a.timezone }

  // Open a workflow in the single-page editor. Simple automations seed directly;
  // multi-step workflows load their steps first (see editLoad effect).
  const editWorkflow = (row: WorkflowRow, revisePrompt?: string) => {
    // Every selection supersedes the previous fetch, including legacy rows
    // that seed synchronously and never need a recipe request of their own.
    setEditLoad(null)
    if (row.kind === "automation") {
      const a = row.automation
      if (a.executionMode === "recipe" && a.recipeId) {
        setEditLoad({
          rowKey: rowKey(row),
          userId: authUser()?.uid,
          automationId: a.id,
          keepAutomation: automationToSpec(a),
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
      setEditLoad({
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
  createEffect(() => {
    const fix = pendingFix()
    if (!fix) return
    // The list failed to load: it stays "pending" with no data, so say so
    // here rather than hold the tap until someone retries the list.
    if (listError()) {
      setPendingFix(null)
      toast.error(t(msg("Couldn't load your workflows. Try again.")))
      return
    }
    if (listPending()) return
    const { recipeId, ask } = fix
    setPendingFix(null)
    const row = rows().find((r) =>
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
    setParams({ a: undefined, r: undefined, run: undefined }, { replace: true })
    editWorkflow(
      row,
      ask || t(msg("The last run found nothing. Make it find results."))
    )
  })
  // "View runs" from the editor → the detail view (run history) for that row.
  const viewRunsFor = (existing?: {
    automationId?: string
    recipeId?: string
  }) => {
    closeEditor()
    if (existing?.automationId) openAutomation(existing.automationId)
    else if (existing?.recipeId) openRecipe(existing.recipeId)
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

  const openNew = () => {
    setEditLoad(null)
    setEditorSeed(null)
    setCreatingNew(true)
  }
  const closeEditor = () => {
    setEditLoad(null)
    setCreatingNew(false)
    setEditorSeed(null)
  }
  // A one-step ("simple") template seeds the editor's step list. A multi-step
  // ("graph") template is inherently a graph (branches/loops), so it opens the
  // editor straight into its inline graph editor, pre-built.
  const [editorAnchor, setEditorAnchor] = createSignal<HTMLDivElement>()
  // Picking a template swaps the editor below the gallery. Bring it into view so
  // the pick visibly did something, instead of leaving the person looking at
  // the (now collapsed) gallery.
  const revealEditor = () =>
    requestAnimationFrame(() =>
      editorAnchor()?.scrollIntoView({ behavior: "smooth", block: "start" })
    )
  const pickTemplate = (t: WorkflowTemplate) =>
    runAfterSurfaceLeave(() => {
      setEditLoad(null)
      // The template promises "every morning" / "every Monday"; keep it.
      const schedule = t.schedule
        ? { runMode: "cron" as const, cronExpr: t.schedule.cronExpr }
        : undefined
      const spec = t.spec as RecipeWriteSpec
      if (isSimpleTemplate(t)) {
        const step = spec.steps[0]
        setEditorSeed({
          name: spec.name,
          steps: [
            {
              type: step.kind === "script" ? "script" : "agentic",
              goal: step.goal ?? "",
              script: step.script ?? "",
              // A template's tool list keeps an agentic step fast (it is sent
              // only these schemas) and lets a script call what it pre-approved.
              allowedTools: step.allowedTools ?? [],
              autoApproveTools: step.autoApproveTools ?? [],
              // What the template's step answers with.
              outputSchema: step.outputSchema,
              suggestNextSteps: step.suggestNextSteps,
            },
          ],
          schedule,
          n: ++seedNonce,
        })
      } else {
        // Several steps, a graph, or declared inputs: open the full editor with
        // the spec exactly as the catalog has it.
        setEditorSeed({
          name: spec.name,
          advancedSpec: spec,
          schedule,
          n: ++seedNonce,
        })
      }
      setCreatingNew(true)
      revealEditor()
    })

  // After Create, open the new workflow's page (its runs and Run now) rather
  // than dropping the person back on the list to hunt for it. The list refetch
  // races the navigation, so hold a short "Opening…" state until it lands.
  const [openingCreated, setOpeningCreated] = createSignal(false)
  const afterSave = (saved: { recipeId: string; automationId?: string }) => {
    const created = !editorSeed()?.existing
    const refetched = Promise.allSettled([
      automationsQ.refetch(),
      recipesQ.refetch(),
    ])
    if (!created) return
    setOpeningCreated(true)
    if (saved.automationId) openAutomation(saved.automationId)
    else openRecipe(saved.recipeId)
    void refetched.then(() => {
      setOpeningCreated(false)
      // The selection effect resets scroll when ?r=/?a= changes, but the page
      // itself only renders once the list lands, after the router's transition
      // — by then the editor's scroll offset had come back. Start the new page
      // at its title once it has actually painted.
      requestAnimationFrame(() => scrollPageToTop(scrollRoot()))
    })
  }
  onCleanup(() => setOpeningCreated(false))

  // Selection derives from the retained, UID-scoped projections. They already
  // bridge same-user resets and clear immediately across account boundaries.
  const selectedAutomation = createMemo(() => {
    const id = selectedAutomationId()
    if (!id) return null
    return automationsData()?.automations.find((x) => x.id === id) ?? null
  })
  const selectedRecipe = createMemo(() => {
    const id = selectedRecipeId()
    if (!id) return null
    return recipesData()?.recipes.find((x) => x.id === id) ?? null
  })

  // --- facet chips ---
  const scheduleLabel = (a: Automation) =>
    a.triggerType === "once"
      ? a.runAt
        ? t(msg("Once at {{time}}"), {
            time: new Date(a.runAt).toLocaleString(),
          })
        : t(msg("Once"))
      : formatCron(a.cronExpr, a.timezone)

  const automationUsage = (a: Automation): string => {
    const parts: string[] = []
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
    if (a.maxRuns > 0)
      parts.push(
        t(msg("{{count}} / {{max}} runs"), {
          count: a.runCount,
          max: a.maxRuns,
        })
      )
    else if (a.runCount === 1) parts.push(t(msg("1 run")))
    else if (a.runCount > 1)
      parts.push(t(msg("{{count}} runs"), { count: a.runCount }))
    if (a.expiresAt)
      parts.push(
        t(msg("expires {{date}}"), {
          date: new Date(a.expiresAt).toLocaleDateString(),
        })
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
          class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6"
        >
          <div class="mx-auto max-w-4xl">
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
                            onBack={() => openRun(null)}
                          />
                        }
                      >
                        <RecipeRunDetail
                          runId={selectedRunId() as string}
                          onBack={() => openRun(null)}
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
                        !(
                          openingCreated() &&
                          (selectedAutomationId() || selectedRecipeId())
                        )
                      }
                      fallback={
                        <Show
                          when={selectedAutomation() || selectedRecipe()}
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
                                onSelectRun={openRun}
                                onDeleted={() => openAutomation(null)}
                                writable={isWritable()}
                              />
                            }
                          >
                            <RecipeDetail
                              recipe={selectedRecipe() as Recipe}
                              onBack={() => openRecipe(null)}
                              onSelectRun={openRun}
                              onDeleted={() => openRecipe(null)}
                            />
                          </Show>
                        </Show>
                      }
                    >
                      <div class={viewStack}>
                        <div class="flex items-start justify-between gap-3">
                          <div class="min-w-0">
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
                          <Show when={!isEmpty()}>
                            <PrimaryAction class="shrink-0" onClick={openNew}>
                              <T>New workflow</T>
                            </PrimaryAction>
                          </Show>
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
                                        title={a.toolName}
                                        disabled={!a.recipeId}
                                        onClick={() =>
                                          openRecipeRun(
                                            a.recipeId,
                                            a.recipeRunId
                                          )
                                        }
                                      >
                                        {toolActionTitle(a.toolName, t)}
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
                          starterId={starterRecommendation}
                          onFocused={() => setFocusRecommendation(null)}
                        />

                        <Show
                          when={!listError()}
                          fallback={
                            <div class="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                              <span>
                                <T>Couldn't load workflows.</T>
                              </span>
                              <SecondaryAction
                                onClick={() => {
                                  automationsQ.refetch()
                                  recipesQ.refetch()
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
                                  <PrimaryAction onClick={openNew}>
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
                                      }
                                    >
                                      <Show
                                        when={row.kind === "automation"}
                                        fallback={
                                          <RecipeRow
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
                                            onCollectInputs={openRecipe}
                                            onRun={startRecipeRun}
                                            onDelete={(id) =>
                                              delRecipe.mutate(id)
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
                                            openAutomation(
                                              (
                                                row as {
                                                  automation: Automation
                                                }
                                              ).automation.id
                                            )
                                          }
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
                                          onToggle={(id, enabled) =>
                                            setEnabled.mutate({ id, enabled })
                                          }
                                          onDelete={(id) =>
                                            delAutomation.mutate(id)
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
                                              class="text-[var(--v2-danger,var(--destructive))]"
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
              {/* Single-page workflow editor. The template gallery seeds it;
                  graph templates open its inline graph editor. */}
              <div class={viewStack}>
                <Show
                  when={!editorSeed()?.fromChat && !editorSeed()?.revisePrompt}
                >
                  <WorkflowTemplateGallery onPick={pickTemplate} />
                </Show>
                {/* Takes no room of its own between the gallery and the editor. */}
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
                    seedSchedule={editorSeed()?.schedule}
                    existing={editorSeed()?.existing}
                    source={editorSeed()?.source}
                    toolsNotInTrace={editorSeed()?.toolsNotInTrace}
                    fromChat={editorSeed()?.fromChat}
                    entry={editorSeed()?.origin?.entry}
                    seedDraftId={editorSeed()?.draftId}
                    onCreated={() => acceptOrigin(editorSeed()?.origin)}
                    revisePrompt={editorSeed()?.revisePrompt}
                    onViewRuns={() => viewRunsFor(editorSeed()?.existing)}
                    onDone={closeEditor}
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
const ConfigureButton: Component<{ onClick: () => void }> = (props) => {
  const t = useT()
  return (
    <SecondaryAction
      title={t(msg("Configure workflow"))}
      aria-label={t(msg("Configure workflow"))}
      onClick={() => props.onClick()}
    >
      <T>Configure</T>
    </SecondaryAction>
  )
}

const DraftChip: Component = () => (
  <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
    <T>Draft</T>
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
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString()
}

// "Last run · Completed · date", or, when it finished with nothing to show,
// "Last run found nothing", never "Completed". Stated plainly, with no
// warning mark: the list can't tell a first run from a quiet week, and the
// run's own page (and the first-run alert) say when something is wrong.
const LastRunLine: Component<{ state: WorkflowRunState }> = (props) => (
  <div class="workflow-directory-result">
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
    <Show when={validRunDate(props.state.lastRunAt)}>
      {(date) => <time dateTime={props.state.lastRunAt!}>{date()}</time>}
    </Show>
  </div>
)

const AutomationRow: Component<{
  automation: Automation
  recipe?: Recipe
  scheduleLabel: (a: Automation) => string
  usage: (a: Automation) => string
  onOpen: () => void
  onConfigure: () => void
  onRun: (id: string) => void
  onToggle: (id: string, enabled: boolean) => void
  onDelete: (id: string) => void
}> = (props) => {
  const t = useT()
  const a = () => props.automation
  // For a scheduled multi-step workflow this resolves to the RECIPE's run state:
  // the automation row is only the ~25ms dispatch and always reads "completed".
  const runState = () => runStateForAutomation(props.automation, props.recipe)
  return (
    <div class="workflow-directory-row">
      <button
        type="button"
        class="workflow-directory-open min-w-0 flex-1 text-left"
        // A draft has no page yet: opening it means continuing to edit it.
        onClick={() =>
          a().status === "draft" ? props.onConfigure() : props.onOpen()
        }
      >
        <div class="workflow-directory-title flex items-center gap-2">
          <CalendarClock size={15} class="text-muted-foreground" />
          <span class="truncate font-medium">
            {a().name || <T>Untitled draft</T>}
          </span>
          <Show when={a().status === "draft"}>
            <DraftChip />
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
            when={a().status !== "draft" && !a().enabled && !attentionFor(a())}
          >
            <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              <T>paused</T>
            </span>
          </Show>
          <ChevronRight size={14} class="text-muted-foreground" />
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
                    · next{" "}
                    <Var>
                      {new Date(a().nextRunAt as string).toLocaleString()}
                    </Var>
                  </T>
                </Show>
              </p>
              <Show when={runState().status}>
                <LastRunLine state={runState()} />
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
      <ActionRow class="workflow-directory-actions shrink-0 gap-x-1">
        <Show when={a().status !== "draft"}>
          <SecondaryAction
            title={t(msg("Run now"))}
            aria-label={t(msg("Run now"))}
            onClick={() => props.onRun(a().id)}
          >
            <T>Run now</T>
          </SecondaryAction>
          {/* One-time workflows fire once — pause/resume is meaningless. */}
          <Show when={a().triggerType !== "once"}>
            <SecondaryAction
              title={
                a().enabled
                  ? t(msg("Pause workflow"))
                  : t(msg("Resume workflow"))
              }
              aria-label={
                a().enabled
                  ? t(msg("Pause workflow"))
                  : t(msg("Resume workflow"))
              }
              onClick={() => props.onToggle(a().id, !a().enabled)}
            >
              <Show when={a().enabled} fallback={<T>Resume</T>}>
                <T>Pause</T>
              </Show>
            </SecondaryAction>
          </Show>
        </Show>
        <ConfigureButton onClick={props.onConfigure} />
        <DeleteAction
          title={t(msg("Delete"))}
          aria-label={
            a().status === "draft"
              ? t(msg("Delete draft"))
              : t(msg("Delete workflow"))
          }
          onClick={() => {
            const label =
              a().status === "draft"
                ? t(msg("this draft"))
                : t(msg('workflow "{{name}}"'), { name: a().name })
            if (confirm(t(msg("Delete {{label}}?"), { label })))
              props.onDelete(a().id)
          }}
        />
      </ActionRow>
    </div>
  )
}

const RecipeRow: Component<{
  recipe: Recipe
  onOpen: () => void
  onConfigure: () => void
  onCollectInputs: (id: string) => void
  onRun: (id: string) => void
  onDelete: (id: string) => void
}> = (props) => {
  const t = useT()
  const r = () => props.recipe
  // A standalone recipe rendered NO status at all, so one parked on approval
  // looked identical to an idle one.
  const recipeRunState = () => runStateForRecipe(props.recipe)
  return (
    <div class="workflow-directory-row">
      <button
        type="button"
        class="workflow-directory-open min-w-0 flex-1 text-left"
        // A draft has no page yet: opening it means continuing to edit it.
        onClick={() =>
          r().status === "draft" ? props.onConfigure() : props.onOpen()
        }
      >
        <div class="workflow-directory-title flex items-center gap-2">
          <CalendarClock size={15} class="text-muted-foreground" />
          <span class="truncate font-medium">
            {r().name || <T>Untitled draft</T>}
          </span>
          <Show when={r().status === "draft"}>
            <DraftChip />
          </Show>
          <StructureChip steps={r().steps.length} />
          <Show when={needsApproval(recipeRunState())}>
            <NeedsApprovalChip count={recipeRunState().pendingActions} />
          </Show>
          <ChevronRight size={14} class="text-muted-foreground" />
        </div>
        <Show when={r().description}>
          <p class="workflow-directory-purpose text-sm text-muted-foreground">
            {r().description}
          </p>
        </Show>
        <p class="mt-0.5 text-xs text-muted-foreground">
          {r().status === "draft" ? (
            <T>Continue editing</T>
          ) : (
            <>
              <T>Runs when you start it</T>
            </>
          )}
        </p>
        <Show when={recipeRunState().status}>
          <LastRunLine state={recipeRunState()} />
        </Show>
      </button>
      <ActionRow class="workflow-directory-actions shrink-0 gap-x-1">
        <Show when={r().status !== "draft"}>
          <SecondaryAction
            title={t(msg("Run now"))}
            aria-label={t(msg("Run now"))}
            onClick={() =>
              dispatchRecipeRun(r(), {
                run: props.onRun,
                collectInputs: props.onCollectInputs,
              })
            }
          >
            <T>Run now</T>
          </SecondaryAction>
        </Show>
        <ConfigureButton onClick={props.onConfigure} />
        <DeleteAction
          title={t(msg("Delete"))}
          aria-label={
            r().status === "draft"
              ? t(msg("Delete draft"))
              : t(msg("Delete workflow"))
          }
          onClick={() => {
            const label = r().name || t(msg("this draft"))
            if (confirm(t(msg("Delete {{label}}?"), { label })))
              props.onDelete(r().id)
          }}
        />
      </ActionRow>
    </div>
  )
}

export default WorkflowsSurface
