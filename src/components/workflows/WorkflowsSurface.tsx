import {
  CalendarClock,
  ChevronRight,
  Pause,
  Play,
  Plus,
  Trash2,
} from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
} from "solid-js"
import type { Automation, AutomationWriteSpec } from "@/api/automations"
import type { Recipe, RecipeWriteSpec } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { useDraftFormRoute } from "@/hooks/useDraftFormRoute"
import {
  useAutomationsList,
  useAutomationTools,
  useCreateAutomation,
  useDeleteAutomation,
  useRunAutomationNow,
  useSetAutomationEnabled,
  useUpdateAutomation,
} from "@/hooks/useAutomations"
import {
  useCreateRecipe,
  useDeleteRecipe,
  useRecipe,
  useRecipesList,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { AutomationDetail } from "@/components/automations/AutomationDetail"
import { AutomationForm } from "@/components/automations/AutomationForm"
import { AutomationRunDetail } from "@/components/automations/AutomationRunDetail"
import {
  fmtCost,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { formatCron } from "@/components/automations/cronFormat"
import { RecipeDetail } from "@/components/recipes/RecipeDetail"
import { RecipeForm } from "@/components/recipes/RecipeForm"
import { RecipeRunDetail } from "@/components/recipes/RecipeRunDetail"
import { buildWorkflowRows, type WorkflowRow } from "./workflowRow"
import { WorkflowTemplateGallery } from "./WorkflowTemplateGallery"
import type { WorkflowTemplate } from "./workflowTemplates"
import { WorkflowEditor } from "./WorkflowEditor"

/**
 * WorkflowsSurface is the unified management surface for "Workflows" — a
 * one-time or scheduled unit of work. It merges what used to be two Settings
 * tabs (Automations + Recipes): a workflow is either an automation (a trigger
 * around an agentic goal / Code Mode script / recipe) or a standalone recipe (a
 * run-on-demand multi-step graph). Both backend primitives are unchanged; this
 * surface joins + deduplicates them (buildWorkflowRows) and dispatches to the
 * existing detail/run/form components by row kind.
 *
 * URL params are preserved from both source surfaces so old deep links and the
 * in-chat Apply cards keep working: ?a= (automation detail), ?r= (recipe
 * detail), shared ?run=, ?aedit= / ?redit= (open form).
 */
const WorkflowsSurface: Component = () => {
  const automationsQ = useAutomationsList()
  const recipesQ = useRecipesList()
  const tools = useAutomationTools()

  const setEnabled = useSetAutomationEnabled()
  const runAutomation = useRunAutomationNow()
  const delAutomation = useDeleteAutomation()
  const createAutomation = useCreateAutomation()
  const updateAutomation = useUpdateAutomation()
  const runRecipe = useRunRecipeNow()
  const delRecipe = useDeleteRecipe()
  const createRecipe = useCreateRecipe()

  // Per-user automation cap (live automations only). Shown so the limit is
  // visible before create starts failing.
  const cap = createMemo(() =>
    tools.isPending ? 0 : (tools.data?.limits?.maxAutomationsPerUser ?? 0)
  )
  const activeAutomations = createMemo(() =>
    automationsQ.isPending
      ? 0
      : (automationsQ.data?.automations ?? []).filter(
          (a) => a.status === "active"
        ).length
  )

  // Merged, deduplicated rows. Guard on BOTH queries (Solid Query: never read
  // .data while pending). A scheduled recipe collapses into its automation row.
  const rows = createMemo<WorkflowRow[]>(() => {
    const automations = automationsQ.isSuccess
      ? automationsQ.data.automations
      : []
    const recipes = recipesQ.isSuccess ? recipesQ.data.recipes : []
    return buildWorkflowRows(automations, recipes)
  })

  const listPending = () => automationsQ.isPending || recipesQ.isPending
  const listError = () => automationsQ.isError || recipesQ.isError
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
  const openRun = (id: string | null) =>
    setParams({ run: id ?? undefined }, { replace: true })

  // Two form routes — one per underlying primitive — so ?aedit=/?redit= deep
  // links and autosaved draft resumption keep working exactly as before.
  const automationForm = useDraftFormRoute<Automation>({
    paramKey: "aedit",
    clearParams: ["a", "r", "run"],
    find: (id) =>
      automationsQ.isPending
        ? undefined
        : automationsQ.data?.automations.find((x) => x.id === id),
    listReady: () => !automationsQ.isPending,
  })
  const recipeForm = useDraftFormRoute<Recipe>({
    paramKey: "redit",
    clearParams: ["a", "r", "run"],
    find: (id) =>
      recipesQ.isPending
        ? undefined
        : recipesQ.data?.recipes.find((x) => x.id === id),
    listReady: () => !recipesQ.isPending,
  })
  // Creation AND editing happen on one page: the WorkflowEditor (name + inline
  // steps + optional schedule). "New workflow" opens it blank; a template or an
  // existing workflow seeds it.
  type EditorSchedule = {
    runMode: "manual" | "once" | "cron"
    cronExpr?: string
    runAt?: string
    timezone?: string
  }
  const [creatingNew, setCreatingNew] = createSignal(false)
  const [editorSeed, setEditorSeed] = createSignal<{
    name?: string
    steps?: { type: "agentic" | "script"; goal?: string; script?: string }[]
    schedule?: EditorSchedule
    existing?: {
      automationId?: string
      recipeId?: string
      keepAutomation?: AutomationWriteSpec
    }
    n: number
  } | null>(null)
  const [graphSeed, setGraphSeed] = createSignal<RecipeWriteSpec | null>(null)
  let seedNonce = 0

  // Editing a multi-step workflow needs the recipe's steps (the list omits step
  // bodies), so we fetch them, then seed the editor — unless the flow branches
  // (has edges or control nodes), in which case it opens the advanced canvas.
  const [editLoad, setEditLoad] = createSignal<{
    automationId?: string
    keepAutomation?: AutomationWriteSpec
    recipeId: string
    name: string
    schedule: EditorSchedule
  } | null>(null)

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
    if (!el || !editRecipeQ.isSuccess) return
    const r = editRecipeQ.data
    if (!r || r.id !== el.recipeId) return
    const linear =
      (r.edges?.length ?? 0) === 0 &&
      r.steps.every((s) => s.kind === "agentic" || s.kind === "script")
    setEditLoad(null)
    if (!linear) {
      recipeForm.openExisting(r) // branches/loops → advanced canvas
      return
    }
    setEditorSeed({
      name: el.name,
      steps: r.steps.map((s) => ({
        type: s.kind === "script" ? "script" : "agentic",
        goal: s.goal,
        script: s.script,
      })),
      schedule: el.schedule,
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
  const editWorkflow = (row: WorkflowRow) => {
    if (row.kind === "automation") {
      const a = row.automation
      if (a.executionMode === "recipe" && a.recipeId) {
        setEditLoad({
          automationId: a.id,
          keepAutomation: automationToSpec(a),
          recipeId: a.recipeId,
          name: a.name,
          schedule: automationSchedule(a),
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
          schedule: automationSchedule(a),
          existing: { automationId: a.id, keepAutomation: automationToSpec(a) },
          n: ++seedNonce,
        })
        setCreatingNew(true)
      }
    } else {
      setEditLoad({
        recipeId: row.recipe.id,
        name: row.recipe.name,
        schedule: { runMode: "manual" },
      })
    }
  }
  // "View runs" from the editor → the detail view (run history) for that row.
  const viewRunsFor = (existing?: {
    automationId?: string
    recipeId?: string
  }) => {
    closeEditor()
    if (existing?.automationId) openAutomation(existing.automationId)
    else if (existing?.recipeId) openRecipe(existing.recipeId)
  }

  const openNew = () => {
    setEditorSeed(null)
    setGraphSeed(null)
    setCreatingNew(true)
  }
  const closeEditor = () => {
    setCreatingNew(false)
    setEditorSeed(null)
  }
  // A one-step ("simple") template seeds the single-page editor. A multi-step
  // ("graph") template is inherently a graph (branches/loops), so it opens the
  // advanced canvas pre-built instead of flattening onto the linear editor.
  const pickTemplate = (t: WorkflowTemplate) => {
    if (t.kind === "graph") {
      setCreatingNew(false)
      setGraphSeed(t.spec)
      automationForm.close()
      recipeForm.openNew()
    } else {
      setGraphSeed(null)
      setEditorSeed({
        name: t.spec.name,
        steps: [
          {
            type: t.spec.executionMode === "script" ? "script" : "agentic",
            goal: t.spec.goal,
            script: t.spec.script,
          },
        ],
        n: ++seedNonce,
      })
      setCreatingNew(true)
    }
  }
  // The editor's "Advanced" escape hands its current steps to the graph canvas.
  const openAdvancedFromEditor = (spec: RecipeWriteSpec) => {
    setCreatingNew(false)
    setGraphSeed(spec)
    recipeForm.openNew()
  }

  // Promotion: turn a simple (agentic/script) workflow into a scheduled
  // multi-step one WITHOUT dropping its schedule. Create a recipe seeded with the
  // current goal/script as node 1, then repoint the same automation at it
  // (executionMode:"recipe" + recipeId) so the schedule/budget carry forward and
  // no duplicate is created. If autosave hasn't yet created a draft automation,
  // create one so the schedule still survives. Finally open the graph canvas.
  const handlePromote = async (spec: AutomationWriteSpec) => {
    const draftId = formAutomation()?.id
    // Everything needs a non-empty name (the create endpoints reject a blank one,
    // which is what produced the 400 when promoting an un-named draft).
    const name = spec.name?.trim() || "New workflow"
    const isScript = spec.executionMode === "script"
    const recipeSpec: RecipeWriteSpec = {
      name,
      description: spec.description,
      status: "draft",
      steps: [
        {
          name: "Step 1",
          kind: isScript ? "script" : "agentic",
          goal: isScript ? undefined : spec.goal,
          script: isScript ? spec.script : undefined,
          allowedTools: spec.allowedTools,
          autoApproveTools: spec.autoApproveTools,
          onError: "stop",
        },
      ],
      edges: [],
      inputSchema: [],
    }
    try {
      const recipe = await createRecipe.mutateAsync(recipeSpec)
      // Preserve the schedule by wiring the SAME workflow to the new recipe (or
      // creating one if autosave hadn't yet). Best-effort: if this fails the
      // recipe still exists, so we open its canvas rather than stranding the user.
      const recipeMode: AutomationWriteSpec = {
        ...spec,
        name,
        executionMode: "recipe",
        recipeId: recipe.id,
        goal: "",
        script: "",
      }
      try {
        if (draftId) {
          await updateAutomation.mutateAsync({ id: draftId, spec: recipeMode })
        } else {
          await createAutomation.mutateAsync({ ...recipeMode, status: "draft" })
        }
      } catch {
        // Scheduling wiring failed; the recipe is still valid to edit.
      }
      automationForm.close()
      recipeForm.openExisting(recipe)
    } catch {
      // The recipe itself failed; onError toasts. Leave the simple form open.
    }
  }

  // Open the step canvas for an existing multi-step workflow (its linked recipe).
  const openRecipeCanvas = (recipeId: string) => {
    if (!recipeId) return
    const r = recipesQ.isSuccess
      ? recipesQ.data.recipes.find((x) => x.id === recipeId)
      : undefined
    automationForm.close()
    if (r) recipeForm.openExisting(r)
    else openRecipe(recipeId)
  }
  const formAutomation = (): Automation | undefined => {
    const t = automationForm.target()
    return t && t !== "new" ? t : undefined
  }
  const formRecipe = (): Recipe | undefined => {
    const t = recipeForm.target()
    return t && t !== "new" ? t : undefined
  }

  // Hold the last known selection across refetch blips so an open detail never
  // unmounts mid-view because a background refetch briefly lacks the row.
  let lastAutomation: Automation | null = null
  const selectedAutomation = createMemo(() => {
    const id = selectedAutomationId()
    if (!id) {
      lastAutomation = null
      return null
    }
    const found = automationsQ.isPending
      ? undefined
      : automationsQ.data?.automations.find((x) => x.id === id)
    if (found) lastAutomation = found
    return lastAutomation
  })
  let lastRecipe: Recipe | null = null
  const selectedRecipe = createMemo(() => {
    const id = selectedRecipeId()
    if (!id) {
      lastRecipe = null
      return null
    }
    const found = recipesQ.isPending
      ? undefined
      : recipesQ.data?.recipes.find((x) => x.id === id)
    if (found) lastRecipe = found
    return lastRecipe
  })

  // --- facet chips ---
  const scheduleLabel = (a: Automation) =>
    a.triggerType === "once"
      ? `Once${a.runAt ? ` at ${new Date(a.runAt).toLocaleString()}` : ""}`
      : formatCron(a.cronExpr, a.timezone)

  const automationUsage = (a: Automation): string => {
    const parts: string[] = []
    if (a.budgetMillicents > 0)
      parts.push(
        `${fmtCost(a.spentMillicents)} / ${fmtCost(a.budgetMillicents)} budget`
      )
    else if (a.spentMillicents > 0)
      parts.push(`${fmtCost(a.spentMillicents)} spent`)
    if (a.maxRuns > 0) parts.push(`${a.runCount} / ${a.maxRuns} runs`)
    else if (a.runCount > 0) parts.push(`${a.runCount} runs`)
    if (a.expiresAt)
      parts.push(`expires ${new Date(a.expiresAt).toLocaleDateString()}`)
    return parts.join(" · ")
  }

  return (
    <section
      class="main-surface-shell"
      aria-label="Workflows"
      data-main-surface="workflows"
    >
      <div class="main-surface-body">
        <div class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6">
          <div class="mx-auto max-w-4xl">
            {/* Single-page creation takes precedence over everything. */}
            <Show
              when={creatingNew()}
              fallback={
                <Show
                  when={!automationForm.hasRoute() && !recipeForm.hasRoute()}
                  fallback={
                    <Show
                      when={automationForm.hasRoute()}
                      fallback={
                        <Show
                          when={!recipeForm.isResolving()}
                          fallback={
                            <p class="text-sm text-muted-foreground">
                              Loading draft…
                            </p>
                          }
                        >
                          <RecipeForm
                            recipe={formRecipe()}
                            initialSpec={graphSeed() ?? undefined}
                            onDone={() => {
                              setGraphSeed(null)
                              recipeForm.close()
                            }}
                            onDraftId={recipeForm.reflectCreatedId}
                          />
                        </Show>
                      }
                    >
                      <Show
                        when={!automationForm.isResolving()}
                        fallback={
                          <p class="text-sm text-muted-foreground">
                            Loading draft…
                          </p>
                        }
                      >
                        {/* Editing an existing draft/simple workflow. */}
                        <AutomationForm
                          workflow
                          automation={formAutomation()}
                          onDone={() => automationForm.close()}
                          onDraftId={automationForm.reflectCreatedId}
                          onPromoteToGraph={handlePromote}
                          onEditSteps={openRecipeCanvas}
                        />
                      </Show>
                    </Show>
                  }
                >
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
                        />
                      </Show>
                    }
                  >
                    <Show
                      when={!selectedAutomation() && !selectedRecipe()}
                      fallback={
                        <Show
                          when={selectedRecipe()}
                          fallback={
                            <AutomationDetail
                              automation={selectedAutomation() as Automation}
                              onBack={() => openAutomation(null)}
                              onSelectRun={openRun}
                              onDeleted={() => openAutomation(null)}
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
                      }
                    >
                      <div class="flex flex-col gap-4">
                        <div class="flex items-start justify-between gap-3">
                          <div class="min-w-0">
                            <p class="text-sm text-muted-foreground">
                              Workflows are units of work Ditto runs for you — a
                              quick goal, a deterministic script, or a
                              multi-step flow — one time or on a schedule. Build
                              one here, or ask in chat: "every morning,
                              summarize what I saved yesterday." Destructive
                              actions wait for your approval unless
                              pre-authorized.
                            </p>
                            <Show when={cap() > 0 && activeAutomations() > 0}>
                              <p class="mt-1 text-xs text-muted-foreground/70">
                                {activeAutomations()} of {cap()} scheduled
                                workflows used
                              </p>
                            </Show>
                          </div>
                          <Show when={!isEmpty()}>
                            <Button
                              size="sm"
                              class="shrink-0"
                              onClick={openNew}
                            >
                              <Plus size={15} /> New
                            </Button>
                          </Show>
                        </div>

                        <Show
                          when={!listError()}
                          fallback={
                            <div class="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                              <span>Couldn't load workflows.</span>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  automationsQ.refetch()
                                  recipesQ.refetch()
                                }}
                              >
                                Retry
                              </Button>
                            </div>
                          }
                        >
                          <Show
                            when={!listPending()}
                            fallback={
                              <p class="text-sm text-muted-foreground">
                                Loading…
                              </p>
                            }
                          >
                            <Show
                              when={rows().length > 0}
                              fallback={
                                <div class="flex flex-col items-center gap-3 rounded-md border border-dashed border-border p-8 text-center">
                                  <CalendarClock class="h-7 w-7 text-muted-foreground" />
                                  <p class="text-sm text-muted-foreground">
                                    No workflows yet. Create one here, or ask
                                    Ditto in chat — e.g. "Every morning at 9am,
                                    summarize the memories I saved yesterday."
                                  </p>
                                  <Button onClick={openNew}>
                                    <Plus size={15} /> New workflow
                                  </Button>
                                </div>
                              }
                            >
                              <div class="flex flex-col gap-2">
                                <For each={rows()}>
                                  {(row) => (
                                    <Show
                                      when={row.kind === "automation"}
                                      fallback={
                                        <RecipeRow
                                          recipe={
                                            (row as { recipe: Recipe }).recipe
                                          }
                                          onOpen={() => editWorkflow(row)}
                                          onRun={(id) =>
                                            runRecipe.mutate({ id })
                                          }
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
                                        scheduleLabel={scheduleLabel}
                                        usage={automationUsage}
                                        onOpen={() => editWorkflow(row)}
                                        onRun={(id) => runAutomation.mutate(id)}
                                        onToggle={(id, enabled) =>
                                          setEnabled.mutate({ id, enabled })
                                        }
                                        onDelete={(id) =>
                                          delAutomation.mutate(id)
                                        }
                                      />
                                    </Show>
                                  )}
                                </For>
                              </div>
                            </Show>
                          </Show>
                        </Show>
                      </div>
                    </Show>
                  </Show>
                </Show>
              }
            >
              {/* Single-page workflow editor. The template gallery seeds it;
                  graph templates open the advanced canvas instead. */}
              <div class="flex flex-col gap-4">
                <WorkflowTemplateGallery onPick={pickTemplate} />
                {/* Keyed so a picked template re-seeds a fresh editor. */}
                <Show when={`wf-${editorSeed()?.n ?? 0}`} keyed>
                  <WorkflowEditor
                    seedName={editorSeed()?.name}
                    seedSteps={editorSeed()?.steps}
                    seedSchedule={editorSeed()?.schedule}
                    existing={editorSeed()?.existing}
                    onViewRuns={() => viewRunsFor(editorSeed()?.existing)}
                    onDone={closeEditor}
                    onSaved={() => {
                      automationsQ.refetch()
                      recipesQ.refetch()
                    }}
                    onAdvanced={openAdvancedFromEditor}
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

const StructureChip: Component<{ label: string }> = (props) => (
  <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
    {props.label}
  </span>
)

const DraftChip: Component = () => (
  <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
    Draft
  </span>
)

const AutomationRow: Component<{
  automation: Automation
  scheduleLabel: (a: Automation) => string
  usage: (a: Automation) => string
  onOpen: () => void
  onRun: (id: string) => void
  onToggle: (id: string, enabled: boolean) => void
  onDelete: (id: string) => void
}> = (props) => {
  const a = () => props.automation
  return (
    <div class="flex items-start justify-between gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary/40 hover:bg-muted/30">
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        onClick={props.onOpen}
      >
        <div class="flex items-center gap-2">
          <CalendarClock size={15} class="text-muted-foreground" />
          <span class="truncate font-medium">
            {a().name || "Untitled draft"}
          </span>
          <Show when={a().status === "draft"}>
            <DraftChip />
          </Show>
          <StructureChip
            label={a().executionMode === "recipe" ? "multi-step" : "simple"}
          />
          <Show when={a().status !== "draft" && !a().enabled}>
            <span class="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
              paused
            </span>
          </Show>
          <ChevronRight size={14} class="text-muted-foreground" />
        </div>
        <Show when={a().description}>
          <p class="text-sm text-muted-foreground">{a().description}</p>
        </Show>
        <Show
          when={a().status === "draft"}
          fallback={
            <>
              <p class="mt-0.5 text-xs text-muted-foreground">
                {props.scheduleLabel(a())}
                <Show when={a().nextRunAt && a().enabled}>
                  {" · next "}
                  {new Date(a().nextRunAt as string).toLocaleString()}
                </Show>
              </p>
              <Show when={a().lastRunStatus}>
                <div class="mt-1">
                  <StatusBadge status={a().lastRunStatus} />
                </div>
              </Show>
              <Show when={props.usage(a())}>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  {props.usage(a())}
                </p>
              </Show>
            </>
          }
        >
          <p class="mt-0.5 text-xs text-muted-foreground">Continue editing</p>
        </Show>
      </button>
      <div class="flex shrink-0 gap-1">
        <Show when={a().status !== "draft"}>
          <Button
            size="sm"
            variant="ghost"
            title="Run now"
            aria-label="Run now"
            onClick={() => props.onRun(a().id)}
          >
            <Play size={15} />
          </Button>
          {/* One-time workflows fire once — pause/resume is meaningless. */}
          <Show when={a().triggerType !== "once"}>
            <Button
              size="sm"
              variant="ghost"
              title={a().enabled ? "Pause" : "Resume"}
              aria-label={a().enabled ? "Pause workflow" : "Resume workflow"}
              onClick={() => props.onToggle(a().id, !a().enabled)}
            >
              <Show when={a().enabled} fallback={<Play size={15} />}>
                <Pause size={15} />
              </Show>
            </Button>
          </Show>
        </Show>
        <Button
          size="sm"
          variant="ghost"
          title="Delete"
          aria-label={
            a().status === "draft" ? "Delete draft" : "Delete workflow"
          }
          onClick={() => {
            const label =
              a().status === "draft" ? "this draft" : `workflow "${a().name}"`
            if (confirm(`Delete ${label}?`)) props.onDelete(a().id)
          }}
        >
          <Trash2 size={15} class="text-destructive" />
        </Button>
      </div>
    </div>
  )
}

const RecipeRow: Component<{
  recipe: Recipe
  onOpen: () => void
  onRun: (id: string) => void
  onDelete: (id: string) => void
}> = (props) => {
  const r = () => props.recipe
  return (
    <div class="flex items-start justify-between gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary/40 hover:bg-muted/30">
      <button
        type="button"
        class="min-w-0 flex-1 text-left"
        onClick={props.onOpen}
      >
        <div class="flex items-center gap-2">
          <CalendarClock size={15} class="text-muted-foreground" />
          <span class="truncate font-medium">
            {r().name || "Untitled draft"}
          </span>
          <Show when={r().status === "draft"}>
            <DraftChip />
          </Show>
          <StructureChip label="multi-step" />
          <ChevronRight size={14} class="text-muted-foreground" />
        </div>
        <Show when={r().description}>
          <p class="text-sm text-muted-foreground">{r().description}</p>
        </Show>
        <p class="mt-0.5 text-xs text-muted-foreground">
          {r().status === "draft"
            ? "Continue editing"
            : `Run on demand · ${r().steps.length} step${
                r().steps.length === 1 ? "" : "s"
              }`}
        </p>
      </button>
      <div class="flex shrink-0 gap-1">
        <Show when={r().status !== "draft"}>
          <Button
            size="sm"
            variant="ghost"
            title="Run now"
            aria-label="Run now"
            onClick={() => props.onRun(r().id)}
          >
            <Play size={15} />
          </Button>
        </Show>
        <Button
          size="sm"
          variant="ghost"
          title="Delete"
          aria-label={
            r().status === "draft" ? "Delete draft" : "Delete workflow"
          }
          onClick={() => {
            const label = r().name || "this draft"
            if (confirm(`Delete ${label}?`)) props.onDelete(r().id)
          }}
        >
          <Trash2 size={15} class="text-destructive" />
        </Button>
      </div>
    </div>
  )
}

export default WorkflowsSurface
