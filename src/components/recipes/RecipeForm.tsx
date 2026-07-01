import {
  ArrowLeft,
  ChevronDown,
  GripVertical,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import { createStore, produce } from "solid-js/store"
import {
  type Recipe,
  type RecipeStepDraft,
  type RecipeStepSpec,
  type RecipeSynthesis,
  type RecipeWriteSpec,
  synthesizeRecipe,
} from "@/api/recipes"
import type { AutomationTool } from "@/api/automations"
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
import { CodeModeEditor } from "@/components/automations/CodeModeEditor"
import { CodeModeValidator } from "@/components/automations/CodeModeValidator"
import { ToolAccessMatrix } from "@/components/automations/ToolAccessMatrix"
import {
  buildGithubTemplates,
  RECIPE_TEMPLATE_CATEGORIES,
  RECIPE_TEMPLATES,
  RECIPE_TIPS,
  type RecipeTemplate,
} from "./recipeTemplates"

const csv = (s: string) =>
  s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)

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
}> = (props) => {
  const isEdit = () => !!props.recipe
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

  const toolsQuery = useRecipeTools()
  const toolCatalog = createMemo<AutomationTool[]>(
    () => toolsQuery.data?.tools ?? []
  )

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
    }
    return null
  })

  const save = async (e: Event) => {
    e.preventDefault()
    if (validationError()) return
    try {
      if (props.recipe) {
        await update.mutateAsync({ id: props.recipe.id, spec: toSpec(f) })
      } else {
        await create.mutateAsync(toSpec(f))
        props.onCreated?.()
      }
      props.onDone()
    } catch {
      // toast handled in the hook; keep the form open to fix input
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
    <form class="flex flex-col gap-6" onSubmit={save}>
      <button
        type="button"
        class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={props.onDone}
      >
        <ArrowLeft size={14} /> Cancel
      </button>

      <h3 class="text-lg font-semibold">
        {isEdit() ? "Edit recipe" : "New recipe"}
      </h3>

      {/* Agentic authoring: describe the whole flow once and let the model
          design the steps. Create mode only. */}
      <Show when={!isEdit()}>
        <div class="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <div class="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <Sparkles size={14} class="text-primary" />
            Generate a recipe from a description
          </div>
          <p class="mt-0.5 text-xs text-muted-foreground">
            Describe what you want to happen; Ditto designs the ordered steps —
            cheap deterministic scripts where it can, agentic steps where it
            needs to reason. Review and edit everything below before creating.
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
            <Input
              value={f.name}
              onInput={(e) => set("name", e.currentTarget.value)}
              placeholder="e.g. Morning weather digest"
            />
          </Field>
          <Field label="Description">
            <Input
              value={f.description}
              onInput={(e) => set("description", e.currentTarget.value)}
              placeholder="What this recipe does, in one line"
            />
          </Field>
        </Grid>
      </Section>

      <Section title={`Steps (${f.steps.length})`}>
        <p class="text-xs text-muted-foreground">
          Steps run top to bottom. Each step's output can feed later steps —
          name a step's result with an output key, then reference it downstream.
          Use script steps for mechanical work (cheap, no model cost) and
          agentic steps for reasoning.
        </p>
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
              onField={(k, v) => set("steps", i(), k, v as never)}
              onRemove={() => removeStep(i())}
              onMove={(dir) => moveStep(i(), dir)}
              onToggle={() => set("steps", i(), "open", (o) => !o)}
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
  onField: <K extends keyof StepForm>(key: K, value: StepForm[K]) => void
  onRemove: () => void
  onMove: (dir: -1 | 1) => void
  onToggle: () => void
}> = (props) => {
  const s = () => props.step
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
              <Input
                value={s().name}
                onInput={(e) => props.onField("name", e.currentTarget.value)}
              />
            </Field>
            <Field label="Type">
              <select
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
            </Field>
          </Grid>

          <Show when={s().kind === "agentic"}>
            <Field
              label="Goal"
              hint="Prior steps' outputs are appended to the goal as JSON."
            >
              <Textarea
                rows={3}
                placeholder="e.g. Summarize the weather data into a friendly 2-sentence note."
                value={s().goal}
                onInput={(e) => props.onField("goal", e.currentTarget.value)}
              />
            </Field>
          </Show>
          <Show when={s().kind === "script"}>
            <Field
              label="Script (Code Mode)"
              hint="Prior outputs are available as context.<outputKey>. Call tools as tools.<name>(args); end with return."
            >
              <div class="flex flex-col gap-2">
                <CodeModeEditor
                  value={s().script}
                  onChange={(v) => props.onField("script", v)}
                  catalog={props.catalog}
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
              <Input
                value={s().outputKey}
                onInput={(e) =>
                  props.onField("outputKey", e.currentTarget.value)
                }
                placeholder="e.g. weather"
              />
            </Field>
            <Field label="On error">
              <select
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
            </Field>
          </Grid>

          <Show when={props.priorKeys.length > 0}>
            <Field
              label="Input mapping (optional)"
              hint={`JSON {localName: priorOutputKey}. Available keys: ${props.priorKeys.join(", ")}. Omit to pass all prior outputs.`}
            >
              <Input
                value={s().inputMapping}
                onInput={(e) =>
                  props.onField("inputMapping", e.currentTarget.value)
                }
                placeholder={`{"weather":"${props.priorKeys[0]}"}`}
              />
            </Field>
          </Show>

          <Field label="Model (optional)" hint="Leave blank for the default.">
            <Input
              value={s().model}
              onInput={(e) => props.onField("model", e.currentTarget.value)}
              placeholder="e.g. google/gemini-2.5-flash"
            />
          </Field>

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
        Same tools you have in chat — memory, web, Google Workspace, MCP, and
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

const Field: Component<{
  label: string
  hint?: string
  children: JSX.Element
}> = (props) => (
  <div class="flex flex-col gap-1">
    <Label>{props.label}</Label>
    {props.children}
    <Show when={props.hint}>
      <span class="text-xs text-muted-foreground">{props.hint}</span>
    </Show>
  </div>
)
