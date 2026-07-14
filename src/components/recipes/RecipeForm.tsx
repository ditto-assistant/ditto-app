import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  GripVertical,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  JSX,
  on,
  Show,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useQueryClient } from "@tanstack/solid-query"
import {
  CONDITION_OPS,
  type ConditionOp,
  createRecipe,
  type Recipe,
  type RecipeStepDraft,
  type RecipeStepSpec,
  type RecipeSynthesis,
  type RecipeWriteSpec,
  type StepCondition,
  synthesizeRecipe,
  updateRecipe,
  VALUELESS_CONDITION_OPS,
} from "@/api/recipes"
import { useFormDraft } from "@/hooks/useFormDraft"
import { type AutomationTool, completeCodeModeScript } from "@/api/automations"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/hooks/useAuth"
import {
  useCreateRecipe,
  useRecipeTools,
  useUpdateRecipe,
} from "@/hooks/useRecipes"
import { CodeModeDocsPanel } from "@/components/automations/CodeModeDocsPanel"
import { CodeModeEditor } from "@/components/automations/CodeModeEditor"
import { CodeModeValidator } from "@/components/automations/CodeModeValidator"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import {
  ModelPicker,
  priceLabel,
} from "@/components/model-preferences/ModelPicker"
import type { LLMModel } from "@/api/services"
import { useModelsSync } from "@/hooks/useModelsSync"
import { preserveScrollAcross } from "@/lib/preserveScroll"
import {
  estimateCostPerPrompt,
  formatCostPerPrompt,
} from "@/lib/model-families"
import {
  buildGithubTemplates,
  RECIPE_TEMPLATE_CATEGORIES,
  RECIPE_TEMPLATES,
  RECIPE_TIPS,
  type RecipeTemplate,
} from "./recipeTemplates"

// Rough per-run footprint of one agentic step — enough system/context/tool
// tokens in, a focused result out — used only to PROJECT cost. Actual usage
// varies with the tools a step calls, so the UI labels these as estimates.
const AGENTIC_EST_INPUT_TOKENS = 6000
const AGENTIC_EST_OUTPUT_TOKENS = 900

// stepModel resolves the LLMModel a step will actually run on (its pinned model,
// else the backend default). Returns undefined until the catalog loads.
function stepModel(
  step: StepForm,
  models: LLMModel[],
  defaultModelId: string
): LLMModel | undefined {
  return models.find((m) => m.name === (step.model || defaultModelId))
}

// stepCostLabel projects a step's per-run cost. Script steps are deterministic
// (no model), so they're free; agentic steps are estimated from the step's model.
function stepCostLabel(
  step: StepForm,
  models: LLMModel[],
  defaultModelId: string
): string {
  if (step.kind === "script") return "No model cost"
  const m = stepModel(step, models, defaultModelId)
  if (!m) return "Cost set by model"
  const cost = estimateCostPerPrompt(
    m,
    AGENTIC_EST_INPUT_TOKENS,
    AGENTIC_EST_OUTPUT_TOKENS
  )
  return cost === 0 ? "Free" : `${formatCostPerPrompt(cost)} / run (est.)`
}

const csv = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)

// The per-step "Run only if" gate as edited in the form. `enabled` stands in
// for the spec's nullability so the Solid store never branches on null.
interface ConditionForm {
  enabled: boolean
  key: string
  op: ConditionOp
  value: string
  otherwise: "skip" | "stop"
}

const blankCondition = (): ConditionForm => ({
  enabled: false,
  key: "",
  op: "equals",
  value: "",
  otherwise: "skip",
})

const conditionToForm = (c: StepCondition | null | undefined): ConditionForm =>
  c
    ? {
        enabled: true,
        key: c.key ?? "",
        op: (c.op as ConditionOp) ?? "equals",
        value: c.value ?? "",
        otherwise: c.otherwise === "stop" ? "stop" : "skip",
      }
    : blankCondition()

const conditionToSpec = (c: ConditionForm): StepCondition | undefined =>
  c.enabled && c.key.trim()
    ? {
        key: c.key.trim(),
        op: c.op,
        value: VALUELESS_CONDITION_OPS.has(c.op) ? "" : c.value,
        otherwise: c.otherwise,
      }
    : undefined

interface StepForm {
  name: string
  kind: "agentic" | "script"
  goal: string
  script: string
  model: string
  allowedTools: string
  autoApproveTools: string
  inputMapping: string
  outputKey: string
  condition: ConditionForm
  onError: "stop" | "continue"
  open: boolean
}

interface FormState {
  name: string
  description: string
  steps: StepForm[]
}

function blankStep(index: number): StepForm {
  return {
    name: `Step ${index + 1}`,
    kind: "agentic",
    goal: "",
    script: "",
    model: "",
    allowedTools: "",
    autoApproveTools: "",
    inputMapping: "",
    outputKey: "",
    condition: blankCondition(),
    onError: "stop",
    open: true,
  }
}

// A stringified JSON object, or "" — used to seed inputMapping/outputSchema.
const jsonToText = (v: unknown): string => {
  if (v == null) return ""
  try {
    return JSON.stringify(v)
  } catch {
    return ""
  }
}

function specToForm(spec: RecipeWriteSpec): FormState {
  return {
    name: spec.name ?? "",
    description: spec.description ?? "",
    steps: (spec.steps ?? []).map((s, i) => ({
      name: s.name || `Step ${i + 1}`,
      kind: s.kind ?? "agentic",
      goal: s.goal ?? "",
      script: s.script ?? "",
      model: s.model ?? "",
      allowedTools: (s.allowedTools ?? []).join(", "),
      autoApproveTools: (s.autoApproveTools ?? []).join(", "),
      inputMapping: jsonToText(s.inputMapping),
      outputKey: s.outputKey ?? "",
      condition: conditionToForm(s.condition),
      onError: s.onError ?? "stop",
      open: true,
    })),
  }
}

// draftToForm turns a synthesized recipe draft (agentic generation) into form
// state so the user can review/edit before saving.
function draftToForm(d: RecipeSynthesis): FormState {
  return {
    name: d.name,
    description: d.description,
    steps: (d.steps.length > 0 ? d.steps : [blankStepSpec()]).map((s, i) => ({
      name: s.name || `Step ${i + 1}`,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      model: "",
      allowedTools: (s.allowedTools ?? []).join(", "),
      autoApproveTools: "",
      inputMapping: s.inputMapping ? JSON.stringify(s.inputMapping) : "",
      outputKey: s.outputKey,
      condition: conditionToForm(s.condition),
      onError: s.onError,
      open: i === 0,
    })),
  }
}

function blankStepSpec(): RecipeStepDraft {
  return {
    name: "",
    kind: "agentic",
    goal: "",
    script: "",
    outputKey: "",
    allowedTools: [],
    onError: "stop",
    condition: null,
  }
}

function recipeToForm(r: Recipe): FormState {
  return {
    name: r.name,
    description: r.description,
    steps: r.steps.map((s, i) => ({
      name: s.name || `Step ${i + 1}`,
      kind: s.kind,
      goal: s.goal,
      script: s.script,
      model: s.model,
      allowedTools: s.allowedTools.join(", "),
      autoApproveTools: s.autoApproveTools.join(", "),
      inputMapping: jsonToText(s.inputMapping),
      outputKey: s.outputKey,
      condition: conditionToForm(s.condition),
      onError: s.onError,
      open: i === 0,
    })),
  }
}

function stepToSpec(s: StepForm): RecipeStepSpec {
  const spec: RecipeStepSpec = {
    name: s.name.trim(),
    kind: s.kind,
    goal: s.kind === "agentic" ? s.goal : "",
    script: s.kind === "script" ? s.script : "",
    model: s.model.trim(),
    allowedTools: csv(s.allowedTools),
    autoApproveTools: csv(s.autoApproveTools),
    outputKey: s.outputKey.trim(),
    condition: conditionToSpec(s.condition),
    onError: s.onError,
  }
  const mapping = s.inputMapping.trim()
  if (mapping) {
    try {
      spec.inputMapping = JSON.parse(mapping)
    } catch {
      // Left unset; validation surfaces the error before save.
    }
  }
  return spec
}

function toSpec(f: FormState): RecipeWriteSpec {
  return {
    name: f.name.trim(),
    description: f.description.trim(),
    steps: f.steps.map(stepToSpec),
  }
}

const selectClass =
  "h-9 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
const optionClass = "bg-background text-foreground"

/**
 * RecipeForm creates or edits a recipe — an ordered list of steps, each agentic
 * (a natural-language goal) or script (Code Mode). Each step's output threads
 * into later steps via output keys, so users combine flexible reasoning with
 * cheap deterministic steps. Create mode POSTs; edit mode PATCHes.
 */
export const RecipeForm: Component<{
  recipe?: Recipe
  // Seed create mode from a proposal spec (in-chat create_recipe card).
  initialSpec?: RecipeWriteSpec
  onDone: () => void
  onCreated?: () => void
  // Fired when autosave first creates the draft row, so the surface can reflect
  // the new id into the URL and a refresh resumes this in-progress form.
  onDraftId?: (id: string) => void
  // Draft autosave defaults on. Card-embedded editing (an in-chat proposal with
  // no existing entity) sets this false so a Cancel/Dismiss doesn't strand a
  // status:'draft' row created on first edit.
  autosave?: boolean
}> = (props) => {
  // An existing live recipe is an "edit" (no autosave — don't mutate a live
  // recipe mid-edit). A draft passed in is being "resumed": autosave stays on
  // and submit promotes it. A blank/proposal form is a brand-new draft. isEdit
  // (= editingActive) gates the create-time helpers and the no-autosave rule.
  const editingActive = () => !!props.recipe && props.recipe.status === "active"
  const resuming = () => !!props.recipe && props.recipe.status === "draft"
  const isEdit = editingActive
  const [f, set] = createStore<FormState>(
    props.recipe
      ? recipeToForm(props.recipe)
      : props.initialSpec
        ? specToForm(props.initialSpec)
        : { name: "", description: "", steps: [blankStep(0)] }
  )
  const create = useCreateRecipe()
  const update = useUpdateRecipe()
  const pending = () => create.isPending || update.isPending
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Predictive ghost-text completion for script-step editors. stepContext
  // carries the step's own name so the model knows what this step is for;
  // errors and aborts resolve to null (no ghost shown).
  const requestStepCompletion = async (
    prefix: string,
    suffix: string,
    signal: AbortSignal,
    stepContext: string
  ): Promise<string | null> => {
    const uid = user()?.uid
    if (!uid) return null
    const context = [f.name, f.description, stepContext]
      .map((v) => v.trim())
      .filter(Boolean)
      .join(" — ")
    const res = await completeCodeModeScript(
      uid,
      { prefix, suffix, context: context || undefined },
      signal
    )
    return res.err ? null : res.ok.completion || null
  }
  // Autosave is on unless a card embedding this form opts out.
  const autosaveEnabled = () => props.autosave !== false

  // Draft autosave: persist in-progress work as a status:'draft' recipe so it's
  // never lost and shows up in the list to resume later.
  const draft = useFormDraft({
    create: createRecipe,
    update: updateRecipe,
    onDraftCreated: (id) => {
      // The raw create bypasses the mutation hook's cache invalidation, so
      // refresh the list to surface the new draft immediately (not on next poll).
      queryClient.invalidateQueries({ queryKey: ["recipes"] })
      props.onDraftId?.(id)
    },
  })
  // When resuming a draft from the list, autosaves PATCH that same row and submit
  // promotes it (draft → active).
  if (resuming()) draft.setDraftId(props.recipe!.id)

  // Autosave whenever the form changes — for a new recipe OR a resumed draft
  // (anything that isn't editing an already-live recipe). defer skips the initial
  // run so an untouched blank form never creates an empty draft.
  if (!editingActive() && autosaveEnabled()) {
    createEffect(
      on(
        () => toSpec(f),
        (spec) => draft.autosave(spec),
        { defer: true }
      )
    )
  }

  const toolsQuery = useRecipeTools()
  const toolCatalog = createMemo<AutomationTool[]>(() =>
    toolsQuery.isPending ? [] : (toolsQuery.data?.tools ?? [])
  )
  // The exact model an agentic step uses when it pins none — surfaced so per-step
  // cost is projected against the real model, not a vague "fast model".
  const defaultModelId = createMemo(() =>
    toolsQuery.isPending ? "" : (toolsQuery.data?.defaultModel ?? "")
  )
  const models = useModelsSync()
  // Projected per-run cost across all agentic steps (scripts are free). unknown
  // is true while the model catalog is still loading so we can hedge the label.
  const projectedRunCost = createMemo(() => {
    const catalog = models.allModels()
    let total = 0
    let agentic = 0
    let unknown = false
    for (const s of f.steps) {
      if (s.kind !== "agentic") continue
      agentic++
      const m = stepModel(s, catalog, defaultModelId())
      if (!m) {
        unknown = true
        continue
      }
      total += estimateCostPerPrompt(
        m,
        AGENTIC_EST_INPUT_TOKENS,
        AGENTIC_EST_OUTPUT_TOKENS
      )
    }
    return { total, agentic, unknown }
  })

  // Agentic generation: describe the recipe once and let the model design the
  // full ordered flow (steps synthesized, script steps validated). The draft
  // replaces the current step list for review/edit before saving.
  const [nlDescription, setNlDescription] = createSignal("")
  const [generating, setGenerating] = createSignal(false)
  const [genNote, setGenNote] = createSignal<string | null>(null)
  const generate = async () => {
    const uid = user()?.uid
    const desc = nlDescription().trim()
    if (!uid || !desc) return
    setGenerating(true)
    setGenNote(null)
    const res = await synthesizeRecipe(uid, desc)
    setGenerating(false)
    const data = res.ok
    if (res.err || !data) {
      setGenNote(
        res.err
          ? `Couldn't generate: ${res.err}`
          : "Couldn't generate a recipe."
      )
      return
    }
    const draft = draftToForm(data)
    set("name", draft.name)
    set("description", draft.description)
    set("steps", draft.steps)
    const errs = data.issues.filter((i) => i.severity === "error").length
    setGenNote(
      data.ok
        ? `Drafted ${draft.steps.length} step${draft.steps.length === 1 ? "" : "s"} with ${data.model} — review and edit below, then create.`
        : `Drafted with ${errs} issue${errs === 1 ? "" : "s"} to resolve in the steps below.`
    )
  }

  const addStep = () =>
    set("steps", (steps) => [...steps, blankStep(steps.length)])

  const removeStep = (i: number) =>
    set("steps", (steps) => steps.filter((_, idx) => idx !== i))

  const moveStep = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= f.steps.length) return
    set(
      "steps",
      produce((steps) => {
        const [s] = steps.splice(i, 1)
        steps.splice(j, 0, s)
      })
    )
  }

  const validationError = createMemo<string | null>(() => {
    if (!f.name.trim()) return "Recipe name is required."
    if (f.steps.length === 0) return "Add at least one step."
    for (let i = 0; i < f.steps.length; i++) {
      const s = f.steps[i]
      const label = s.name.trim() || `Step ${i + 1}`
      if (s.kind === "agentic" && !s.goal.trim())
        return `${label}: a goal is required.`
      if (s.kind === "script" && !s.script.trim())
        return `${label}: a script is required.`
      if (s.inputMapping.trim()) {
        try {
          JSON.parse(s.inputMapping)
        } catch {
          return `${label}: input mapping must be valid JSON.`
        }
      }
      if (s.condition.enabled) {
        if (!s.condition.key.trim())
          return `${label}: the run-only-if condition needs a context key.`
        if (
          !VALUELESS_CONDITION_OPS.has(s.condition.op) &&
          !s.condition.value.trim()
        )
          return `${label}: the run-only-if condition needs a value to compare against.`
      }
    }
    return null
  })

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    try {
      if (editingActive()) {
        await update.mutateAsync({ id: props.recipe!.id, spec: toSpec(f) })
      } else {
        // New or resuming a draft: freeze autosave and get the draft row's id,
        // then promote that exact row draft→active so the draft becomes the
        // recipe (no duplicate row). Falls back to create if no draft exists yet.
        const id = await draft.stop()
        const spec: RecipeWriteSpec = { ...toSpec(f), status: "active" }
        if (id) {
          await update.mutateAsync({ id, spec })
        } else {
          await create.mutateAsync(spec)
        }
        props.onCreated?.()
      }
      props.onDone()
    } catch {
      // toast handled in the hook; keep the form open to fix input
      draft.resume()
    }
  }

  const applyTemplate = (t: RecipeTemplate) => {
    const form = specToForm(t.spec)
    set("name", form.name)
    set("description", form.description)
    set("steps", form.steps)
    setShowTemplates(false)
    setGenNote(`Loaded the "${t.label}" template — customize the steps below.`)
  }

  const [showTips, setShowTips] = createSignal(false)
  const [showTemplates, setShowTemplates] = createSignal(false)
  // Static templates plus any GitHub-flavored ones the user's connected GitHub
  // MCP actually supports (empty when GitHub isn't connected).
  const allTemplates = createMemo<RecipeTemplate[]>(() => [
    ...RECIPE_TEMPLATES,
    ...buildGithubTemplates(toolCatalog()),
  ])
  // Categories present in the template set, in the preferred display order.
  const categories = createMemo<string[]>(() => {
    const present = new Set(allTemplates().map((t) => t.category))
    const ordered = RECIPE_TEMPLATE_CATEGORIES.filter((c) => present.has(c))
    const extra = [...present].filter(
      (c) => !RECIPE_TEMPLATE_CATEGORIES.includes(c)
    )
    return [...ordered, ...extra]
  })
  const [activeCategory, setActiveCategory] = createSignal(
    RECIPE_TEMPLATE_CATEGORIES[0]
  )
  const categoryTemplates = createMemo<RecipeTemplate[]>(() =>
    allTemplates().filter((t) => t.category === activeCategory())
  )

  // Output keys defined by earlier steps, offered as reference hints downstream.
  const priorOutputKeys = (index: number): string[] =>
    f.steps
      .slice(0, index)
      .map((s) => s.outputKey.trim())
      .filter(Boolean)

  return (
    <form
      class="flex flex-col gap-6"
      onSubmit={save}
      // Leaving any field flushes the pending draft immediately, so autosave
      // doesn't hinge on the trailing debounce (no-op when nothing changed).
      onFocusOut={() => {
        if (!editingActive() && autosaveEnabled()) void draft.flush()
      }}
    >
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onDone}
      >
        <ArrowLeft size={14} /> Cancel
      </button>

      <h3 class="text-lg font-semibold">
        {editingActive()
          ? "Edit recipe"
          : resuming()
            ? "Resume draft"
            : "New recipe"}
      </h3>

      {/* Autosave notice: this is a draft that persists in the list to resume. */}
      <Show when={!editingActive()}>
        <p class="text-xs text-muted-foreground">
          {resuming()
            ? "Resuming your saved draft."
            : "Your progress autosaves as a draft."}{" "}
          You can leave anytime and pick it back up from the list.
        </p>
      </Show>

      {/* Agentic authoring: describe the whole flow once and let the model
          design the steps. Create mode only. */}
      <Show when={!isEdit()}>
        <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Sparkles size={14} class="text-primary" />
            Generate a recipe from a description
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Describe what you want to happen. Ditto designs the ordered steps,
            using cheap deterministic scripts where it can and agentic steps
            where it needs to reason. Review and edit everything below before
            creating.
          </p>
          <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <Textarea
              rows={2}
              class="flex-1"
              placeholder="e.g. Every run: fetch my unread emails, summarize the important ones, then save a short digest to my memories."
              value={nlDescription()}
              onInput={(e) => setNlDescription(e.currentTarget.value)}
            />
            <Button
              type="button"
              class="shrink-0 sm:self-end"
              onClick={generate}
              disabled={generating() || !nlDescription().trim()}
            >
              <Show
                when={generating()}
                fallback={
                  <>
                    <Sparkles size={14} />{" "}
                    {f.steps.some((s) => s.goal || s.script)
                      ? "Regenerate"
                      : "Generate"}
                  </>
                }
              >
                <Loader2 size={14} class="animate-spin" /> Designing…
              </Show>
            </Button>
          </div>
          <Show when={genNote()}>
            <p class="mt-1.5 text-[11px] text-muted-foreground">{genNote()}</p>
          </Show>
        </div>
      </Show>

      {/* Quick-start templates + tips (create mode only). */}
      <Show when={!isEdit()}>
        <div class="flex flex-col gap-2">
          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              class="text-xs font-medium text-primary hover:underline"
              onClick={() => setShowTemplates((v) => !v)}
            >
              {showTemplates()
                ? "Hide templates"
                : "Or start from a template library"}
            </button>
            <button
              type="button"
              class="text-xs font-medium text-primary hover:underline"
              onClick={() => setShowTips((v) => !v)}
            >
              {showTips() ? "Hide tips" : "Tips for strong recipes"}
            </button>
          </div>

          <Show when={showTemplates()}>
            <div class="flex flex-col gap-2 rounded-lg border border-input bg-muted/10 p-3">
              {/* Category tabs (horizontal). */}
              <div class="flex flex-wrap gap-1.5">
                <For each={categories()}>
                  {(c) => (
                    <button
                      type="button"
                      class={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                        activeCategory() === c
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:bg-muted/70"
                      }`}
                      onClick={() => setActiveCategory(c)}
                    >
                      {c}
                    </button>
                  )}
                </For>
              </div>
              {/* Template cards for the active category. */}
              <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                <For each={categoryTemplates()}>
                  {(t) => (
                    <button
                      type="button"
                      class="flex flex-col gap-0.5 rounded-md border border-border bg-background p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                      onClick={() => applyTemplate(t)}
                    >
                      <span class="text-sm font-medium">{t.label}</span>
                      <span class="text-xs text-muted-foreground">
                        {t.description}
                      </span>
                      <span class="mt-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                        {t.spec.steps?.length ?? 0} steps
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={showTips()}>
            <ul class="grid grid-cols-1 gap-1 rounded-md border border-input bg-muted/20 p-3 text-xs text-muted-foreground sm:grid-cols-2">
              <For each={RECIPE_TIPS}>
                {(tip) => (
                  <li class="flex gap-1.5">
                    <span class="text-primary">•</span>
                    <span>{tip}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      </Show>

      <Section title="Basics">
        <Grid>
          <Field label="Name">
            {(id) => (
              <Input
                id={id}
                value={f.name}
                onInput={(e) => set("name", e.currentTarget.value)}
                placeholder="e.g. Morning weather digest"
              />
            )}
          </Field>
          <Field label="Description">
            {(id) => (
              <Input
                id={id}
                value={f.description}
                onInput={(e) => set("description", e.currentTarget.value)}
                placeholder="What this recipe does, in one line"
              />
            )}
          </Field>
        </Grid>
      </Section>

      <Section title={`Steps (${f.steps.length})`}>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-muted-foreground">
            Steps run top to bottom, and each step's output can feed later
            steps. Give a result an output key to reference it downstream. Use
            script steps for mechanical work (cheap, no model cost) and agentic
            steps for reasoning.
          </p>
          <Show when={projectedRunCost().agentic > 0}>
            <span
              class="shrink-0 rounded-full border border-input bg-muted/30 px-2.5 py-1 text-xs text-muted-foreground"
              title="Estimated model spend per run. Script steps are free, while agentic step costs are projected from their model."
            >
              Projected{" "}
              <span class="font-medium text-foreground">
                {projectedRunCost().unknown ? "≥ " : "~"}
                {formatCostPerPrompt(projectedRunCost().total)}
              </span>{" "}
              / run · {projectedRunCost().agentic} agentic step
              {projectedRunCost().agentic === 1 ? "" : "s"}
            </span>
          </Show>
        </div>
        <For each={f.steps}>
          {(s, i) => (
            <StepCard
              step={s}
              index={i()}
              total={f.steps.length}
              catalog={toolCatalog()}
              toolsLoading={toolsQuery.isLoading}
              toolsError={toolsQuery.isError}
              priorKeys={priorOutputKeys(i())}
              models={models.allModels()}
              defaultModelId={defaultModelId()}
              onField={(k, v) => set("steps", i(), k, v as never)}
              onRemove={() => removeStep(i())}
              onMove={(dir) => moveStep(i(), dir)}
              onToggle={() => set("steps", i(), "open", (o) => !o)}
              onCompleteScript={requestStepCompletion}
            />
          )}
        </For>
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="w-fit"
          onClick={addStep}
        >
          <Plus size={15} /> Add step
        </Button>
      </Section>

      <Show when={validationError()}>
        <p class="text-sm text-destructive">{validationError()}</p>
      </Show>

      <div class="flex gap-2">
        <Button type="submit" disabled={pending() || !!validationError()}>
          {pending() ? "Saving…" : isEdit() ? "Save changes" : "Create recipe"}
        </Button>
        <Button type="button" variant="outline" onClick={props.onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

const StepCard: Component<{
  step: StepForm
  index: number
  total: number
  catalog: AutomationTool[]
  toolsLoading: boolean
  toolsError: boolean
  priorKeys: string[]
  models: LLMModel[]
  defaultModelId: string
  onField<K extends keyof StepForm>(key: K, value: StepForm[K]): void
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
  onToggle: () => void
  onCompleteScript: (
    prefix: string,
    suffix: string,
    signal: AbortSignal,
    stepContext: string
  ) => Promise<string | null>
}> = (props) => {
  const s = () => props.step
  const [docsOpen, setDocsOpen] = createSignal(false)
  return (
    <div class="rounded-lg border border-border">
      <div class="flex items-center gap-2 px-3 py-2">
        <GripVertical size={15} class="shrink-0 text-muted-foreground" />
        <button
          type="button"
          class="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={props.onToggle}
          aria-expanded={s().open}
        >
          <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
            {props.index + 1}
          </span>
          <span class="truncate text-sm font-medium">
            {s().name.trim() || `Step ${props.index + 1}`}
          </span>
          <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] uppercase text-primary">
            {s().kind}
          </span>
          <Show when={s().condition.enabled}>
            <span
              class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-600 dark:text-amber-400"
              title={`Runs only if ${s().condition.key || "…"} ${s().condition.op}${s().condition.value ? ` "${s().condition.value}"` : ""}`}
            >
              if
            </span>
          </Show>
          <span class="hidden shrink-0 text-[10px] text-muted-foreground sm:inline">
            {stepCostLabel(s(), props.models, props.defaultModelId)}
          </span>
          <ChevronDown
            size={15}
            class={`ml-auto shrink-0 text-muted-foreground transition-transform ${s().open ? "rotate-180" : ""}`}
          />
        </button>
        <div class="flex shrink-0 gap-0.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Move up"
            aria-label="Move step up"
            disabled={props.index === 0}
            onClick={() => props.onMove(-1)}
          >
            ↑
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Move down"
            aria-label="Move step down"
            disabled={props.index === props.total - 1}
            onClick={() => props.onMove(1)}
          >
            ↓
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            title="Remove step"
            aria-label="Remove step"
            disabled={props.total === 1}
            onClick={props.onRemove}
          >
            <Trash2 size={14} class="text-destructive" />
          </Button>
        </div>
      </div>

      <Show when={s().open}>
        <div class="flex flex-col gap-3 border-t border-border p-3">
          <Grid>
            <Field label="Name">
              {(id) => (
                <Input
                  id={id}
                  value={s().name}
                  onInput={(e) => props.onField("name", e.currentTarget.value)}
                />
              )}
            </Field>
            <Field label="Type">
              {(id) => (
                <select
                  id={id}
                  class={selectClass}
                  value={s().kind}
                  onChange={(e) =>
                    props.onField(
                      "kind",
                      e.currentTarget.value as "agentic" | "script"
                    )
                  }
                >
                  <option class={optionClass} value="agentic">
                    Agentic (natural-language goal)
                  </option>
                  <option class={optionClass} value="script">
                    Script (Code Mode)
                  </option>
                </select>
              )}
            </Field>
          </Grid>

          <Show when={s().kind === "agentic"}>
            <Field
              label="Goal"
              hint="Prior steps' outputs are appended to the goal as JSON."
            >
              {(id) => (
                <Textarea
                  id={id}
                  rows={3}
                  placeholder="e.g. Summarize the weather data into a friendly 2-sentence note."
                  value={s().goal}
                  onInput={(e) => props.onField("goal", e.currentTarget.value)}
                />
              )}
            </Field>
          </Show>
          <Show when={s().kind === "script"}>
            <Field
              label="Script (Code Mode)"
              hint="Prior outputs are available on context under each step's output key (e.g. context.weather). Call tools as tools.toolName(args); end with return."
            >
              <div class="flex flex-col gap-2">
                {/* Recipes reuse the same Code Mode runtime + tool catalog as
                    automations, so the reference/docs panel is shared. */}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="self-start"
                  aria-expanded={docsOpen()}
                  onClick={() => setDocsOpen((o) => !o)}
                >
                  <BookOpen size={13} />{" "}
                  {docsOpen() ? "Hide docs" : "Docs & tool reference"}
                </Button>
                <CodeModeDocsPanel
                  open={docsOpen()}
                  onClose={() => setDocsOpen(false)}
                  catalog={props.catalog}
                  loading={props.toolsLoading}
                  error={props.toolsError}
                />
                <CodeModeEditor
                  value={s().script}
                  onChange={(v) => props.onField("script", v)}
                  catalog={props.catalog}
                  onRequestCompletion={(prefix, suffix, signal) =>
                    props.onCompleteScript(prefix, suffix, signal, s().name)
                  }
                  placeholder={`const w = context.weather\nreturn "It is " + w.temp + "°"`}
                />
                <CodeModeValidator
                  script={s().script}
                  catalog={props.catalog}
                />
              </div>
            </Field>
          </Show>

          <Grid>
            <Field
              label="Output key"
              hint="Name this step's result for later steps."
            >
              {(id) => (
                <Input
                  id={id}
                  value={s().outputKey}
                  onInput={(e) =>
                    props.onField("outputKey", e.currentTarget.value)
                  }
                  placeholder="e.g. weather"
                />
              )}
            </Field>
            <Field label="On error">
              {(id) => (
                <select
                  id={id}
                  class={selectClass}
                  value={s().onError}
                  onChange={(e) =>
                    props.onField(
                      "onError",
                      e.currentTarget.value as "stop" | "continue"
                    )
                  }
                >
                  <option class={optionClass} value="stop">
                    Stop the run
                  </option>
                  <option class={optionClass} value="continue">
                    Continue to next step
                  </option>
                </select>
              )}
            </Field>
          </Grid>

          <StepConditionEditor
            condition={s().condition}
            priorKeys={props.priorKeys}
            onChange={(c) => props.onField("condition", c)}
          />

          <Show when={props.priorKeys.length > 0}>
            <Field
              label="Input mapping (optional)"
              hint={`JSON {localName: priorOutputKey}. Available keys: ${props.priorKeys.join(", ")}. Omit to pass all prior outputs.`}
            >
              {(id) => (
                <Input
                  id={id}
                  value={s().inputMapping}
                  onInput={(e) =>
                    props.onField("inputMapping", e.currentTarget.value)
                  }
                  placeholder={`{"weather":"${props.priorKeys[0]}"}`}
                />
              )}
            </Field>
          </Show>

          <Show
            when={s().kind === "agentic"}
            fallback={
              <p class="text-xs text-muted-foreground">
                Script step — deterministic, runs with no model cost.
              </p>
            }
          >
            <StepModelField
              value={s().model}
              models={props.models}
              defaultModelId={props.defaultModelId}
              onSelect={(m) => props.onField("model", m)}
            />
            <p class="text-xs text-muted-foreground">
              Projected cost:{" "}
              <span class="text-foreground">
                {stepCostLabel(s(), props.models, props.defaultModelId)}
              </span>
            </p>
          </Show>

          <StepTools
            allowed={s().allowedTools}
            autoApprove={s().autoApproveTools}
            catalog={props.catalog}
            loading={props.toolsLoading}
            error={props.toolsError}
            onAllowedChange={(v) => props.onField("allowedTools", v)}
            onAutoApproveChange={(v) => props.onField("autoApproveTools", v)}
          />
        </div>
      </Show>
    </div>
  )
}

// StepModelField is the same model selector the Automations panel uses: a
// price-labeled summary of the model this step will run on, with a searchable
// ModelPicker on demand. `value` is the pinned model name ("" = the backend
// default); onSelect("") clears back to default.
// Friendly operator labels for the condition builder.
const CONDITION_OP_LABELS: Record<ConditionOp, string> = {
  equals: "equals",
  not_equals: "does not equal",
  contains: "contains",
  not_contains: "does not contain",
  exists: "exists",
  not_exists: "does not exist",
  gt: "is greater than",
  lt: "is less than",
  truthy: "is truthy (non-empty)",
  falsy: "is falsy (empty)",
}

// StepConditionEditor is the per-step "Run only if" builder: a prior step's
// output key (dotted paths reach into objects), an operator, a value (hidden
// for presence/truthiness checks), and what to do otherwise — skip the step or
// stop the whole run gracefully.
const StepConditionEditor: Component<{
  condition: ConditionForm
  priorKeys: string[]
  onChange: (c: ConditionForm) => void
}> = (props) => {
  const c = () => props.condition
  const set = (patch: Partial<ConditionForm>) =>
    props.onChange({ ...c(), ...patch })
  const listId = createUniqueId()
  return (
    <div class="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 px-3 py-2">
      <label class="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={c().enabled}
          onChange={(e) => set({ enabled: e.currentTarget.checked })}
        />
        <span class="font-medium">Run only if…</span>
        <span class="text-xs text-muted-foreground">
          gate this step on a prior step's output
        </span>
      </label>
      <Show when={c().enabled}>
        <Grid>
          <Field
            label="Context key"
            hint={
              props.priorKeys.length > 0
                ? `Prior keys: ${props.priorKeys.join(", ")}. Dotted paths reach into objects (e.g. gathered.count).`
                : "A prior step's output key. Dotted paths reach into objects (e.g. gathered.count)."
            }
          >
            {(id) => (
              <>
                <Input
                  id={id}
                  list={listId}
                  value={c().key}
                  onInput={(e) => set({ key: e.currentTarget.value })}
                  placeholder={props.priorKeys[0] ?? "e.g. spec"}
                />
                <datalist id={listId}>
                  <For each={props.priorKeys}>
                    {(k) => <option value={k} />}
                  </For>
                </datalist>
              </>
            )}
          </Field>
          <Field label="Operator">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={c().op}
                onChange={(e) =>
                  set({ op: e.currentTarget.value as ConditionOp })
                }
              >
                <For each={CONDITION_OPS}>
                  {(op) => (
                    <option class={optionClass} value={op}>
                      {CONDITION_OP_LABELS[op]}
                    </option>
                  )}
                </For>
              </select>
            )}
          </Field>
        </Grid>
        <Grid>
          <Show when={!VALUELESS_CONDITION_OPS.has(c().op)}>
            <Field
              label="Value"
              hint="Text comparisons ignore case; greater/less than compare numbers."
            >
              {(id) => (
                <Input
                  id={id}
                  value={c().value}
                  onInput={(e) => set({ value: e.currentTarget.value })}
                  placeholder="e.g. SKIP"
                />
              )}
            </Field>
          </Show>
          <Field label="Otherwise" hint="When the condition is not met.">
            {(id) => (
              <select
                id={id}
                class={selectClass}
                value={c().otherwise}
                onChange={(e) =>
                  set({
                    otherwise: e.currentTarget.value as "skip" | "stop",
                  })
                }
              >
                <option class={optionClass} value="skip">
                  Skip just this step
                </option>
                <option class={optionClass} value="stop">
                  Stop the recipe (run completes)
                </option>
              </select>
            )}
          </Field>
        </Grid>
      </Show>
    </div>
  )
}

const StepModelField: Component<{
  value: string
  models: LLMModel[]
  defaultModelId: string
  onSelect: (name: string) => void
}> = (props) => {
  const [show, setShow] = createSignal(false)
  let ref: HTMLDivElement | undefined
  const effective = createMemo(() =>
    props.models.find((m) => m.name === (props.value || props.defaultModelId))
  )
  const defaultLabel = () =>
    props.defaultModelId
      ? `Default — ${props.defaultModelId}`
      : "Default (fast model)"
  return (
    <Field label="Model" hint="Leave as default to use the model shown.">
      <div ref={(el) => (ref = el)} class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2 rounded-md border bg-background/60 px-3 py-2">
          <div class="min-w-0">
            <div class="truncate font-mono text-sm text-foreground">
              {props.value || defaultLabel()}
            </div>
            <Show
              when={effective()}
              fallback={
                <Show when={!props.value && props.defaultModelId}>
                  <div class="text-xs text-muted-foreground">default model</div>
                </Show>
              }
            >
              {(m) => (
                <div class="text-xs text-muted-foreground">
                  {priceLabel(m())}
                </div>
              )}
            </Show>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => preserveScrollAcross(ref, () => setShow((v) => !v))}
          >
            {show() ? "Done" : "Change"}
          </Button>
        </div>
        <Show when={show()}>
          <ModelPicker
            value={props.value}
            onSelect={(m) => {
              props.onSelect(m)
              setShow(false)
            }}
            toolsOnly
            hideSelectedSummary
            defaultLabel={defaultLabel()}
          />
        </Show>
      </div>
    </Field>
  )
}

// StepTools mirrors the automations Tools section: an "All tools / Only specific
// tools" choice, and — when all are allowed — a collapsible to pre-authorize
// specific gated tools to run without asking. Keeps recipe and automation tool
// UX consistent.
const StepTools: Component<{
  allowed: string
  autoApprove: string
  catalog: AutomationTool[]
  loading: boolean
  error: boolean
  onAllowedChange: (v: string) => void
  onAutoApproveChange: (v: string) => void
}> = (props) => {
  const [allowMode, setAllowMode] = createSignal<"all" | "specific">(
    props.allowed ? "specific" : "all"
  )
  const [showAutoRun, setShowAutoRun] = createSignal(false)
  const chooseAllowMode = (mode: "all" | "specific") => {
    setAllowMode(mode)
    if (mode === "all") props.onAllowedChange("") // all tools allowed
  }
  const autoRunCount = () => csv(props.autoApprove).length
  return (
    <div class="flex flex-col gap-2">
      <Label>Tools</Label>
      <p class="text-xs text-muted-foreground">
        Same tools you have in chat: memory, web, Google Workspace, MCP, and
        agent tasks.
      </p>
      <div class="flex flex-wrap gap-3">
        <label class="flex cursor-pointer items-center gap-1.5 text-sm">
          <input
            type="radio"
            class="accent-primary"
            checked={allowMode() === "all"}
            onChange={() => chooseAllowMode("all")}
          />
          All tools <span class="text-muted-foreground">(default)</span>
        </label>
        <label class="flex cursor-pointer items-center gap-1.5 text-sm">
          <input
            type="radio"
            class="accent-primary"
            checked={allowMode() === "specific"}
            onChange={() => chooseAllowMode("specific")}
          />
          Only specific tools
        </label>
      </div>

      <Show when={allowMode() === "specific"}>
        <ToolAccessMatrix
          catalog={props.catalog}
          loading={props.loading}
          error={props.error}
          allowed={props.allowed}
          autoApprove={props.autoApprove}
          onAllowedChange={props.onAllowedChange}
          onAutoApproveChange={props.onAutoApproveChange}
        />
      </Show>

      <Show when={allowMode() === "all"}>
        <Collapsible
          title={`Run some tools without asking${autoRunCount() ? ` (${autoRunCount()})` : ""}`}
          open={showAutoRun()}
          onToggle={() => setShowAutoRun((v) => !v)}
        >
          <p class="text-xs text-muted-foreground">
            By default, destructive/outbound tools (delete, send, deploy) pause
            the whole recipe for your approval. Pick any to let them run
            automatically in this step.
          </p>
          <ToolAccessMatrix
            catalog={props.catalog}
            loading={props.loading}
            error={props.error}
            allowed={props.allowed}
            autoApprove={props.autoApprove}
            showAllow={false}
            onAllowedChange={props.onAllowedChange}
            onAutoApproveChange={props.onAutoApproveChange}
          />
        </Collapsible>
      </Show>
    </div>
  )
}

// Collapsible disclosure, matching the automation form's advanced sections.
const Collapsible: Component<{
  title: string
  open: boolean
  onToggle: () => void
  children: JSX.Element
}> = (props) => (
  <div class="rounded-md border border-input">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm font-medium text-foreground"
      onClick={props.onToggle}
      aria-expanded={props.open}
    >
      {props.title}
      <ChevronDown
        size={16}
        class={`shrink-0 text-muted-foreground transition-transform ${props.open ? "rotate-180" : ""}`}
      />
    </button>
    <Show when={props.open}>
      <div class="flex flex-col gap-3 border-t border-input p-3">
        {props.children}
      </div>
    </Show>
  </div>
)

const Section: Component<{ title: string; children: JSX.Element }> = (
  props
) => (
  <section class="flex flex-col gap-2.5">
    <h4 class="text-[0.7rem] font-semibold uppercase tracking-wider text-muted-foreground">
      {props.title}
    </h4>
    {props.children}
  </section>
)

const Grid: Component<{ children: JSX.Element }> = (props) => (
  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">{props.children}</div>
)

// Field labels its control. Pass children as a function to receive a generated
// id and wire it onto the control (id={id}) so the <label for> associates with
// it; a plain-element child (composite controls) renders without association.
const Field: Component<{
  label: string
  hint?: string
  children: JSX.Element | ((id: string) => JSX.Element)
}> = (props) => {
  const id = createUniqueId()
  return (() => {
    const c = props.children
    const fn = typeof c === "function"
    return (
      <div class="flex flex-col gap-1">
        <Label for={fn ? id : undefined}>{props.label}</Label>
        {fn ? (c as (id: string) => JSX.Element)(id) : c}
        <Show when={props.hint}>
          <span class="text-xs text-muted-foreground">{props.hint}</span>
        </Show>
      </div>
    )
  })()
}
