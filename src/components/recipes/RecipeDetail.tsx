import { ArrowLeft, ChevronRight, Pencil, Play, Trash2 } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import {
  type InputParam,
  PERSONAL_MAIN_RECIPE_KG_ID,
  type Recipe,
  type StepCondition,
} from "@/api/recipes"
import { Button } from "@/components/ui/button"
import {
  useDeleteRecipe,
  useRecipe,
  useRecipeRuns,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import {
  fmtCost,
  fmtDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { RecipeForm } from "./RecipeForm"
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
function conditionSummary(c: StepCondition): string {
  const glyphs: Record<string, string> = {
    equals: "=",
    not_equals: "≠",
    contains: "contains",
    not_contains: "lacks",
    exists: "exists",
    not_exists: "missing",
    gt: ">",
    lt: "<",
    truthy: "is truthy",
    falsy: "is falsy",
  }
  const op = glyphs[c.op] ?? c.op
  const value = c.value ? ` "${c.value}"` : ""
  const otherwise = c.otherwise === "stop" ? "stop run" : "skip step"
  return `if ${c.key} ${op}${value} · else ${otherwise}`
}

export const RecipeDetail: Component<{
  recipe: Recipe
  onBack: () => void
  onSelectRun: (runId: string) => void
  onDeleted: () => void
}> = (props) => {
  const [editing, setEditing] = createSignal(false)
  const [showInputs, setShowInputs] = createSignal(false)
  // The full recipe the form edits — snapshotted at Edit-click time so the form
  // is NEVER seeded from the partial list row (which omits steps/edges/inputs);
  // seeding from that and saving would wipe the whole graph.
  const [editSnapshot, setEditSnapshot] = createSignal<Recipe | null>(null)
  // The list omits steps/edges/inputSchema (json omitempty), so fetch the full
  // recipe for the flow graph, steps, and inputs — falling back to the list row
  // for read-only display only (never for editing).
  const detail = useRecipe(() => props.recipe.id)
  const recipe = () => (detail.isSuccess ? detail.data : props.recipe)
  const runs = useRecipeRuns(() => props.recipe.id)
  const runNow = useRunRecipeNow()
  const del = useDeleteRecipe()

  // Guard on isSuccess: an unguarded runs.data read in render scope would suspend
  // the whole surface while the first fetch is pending.
  const runsList = () => (runs.isSuccess ? (runs.data?.runs ?? []) : [])

  const inputParams = () => recipe().inputSchema ?? []
  const canvasNodes = createMemo(() => recipeToCanvasNodes(recipe()))
  const canvasEdges = createMemo(() => recipeToCanvasEdges(recipe()))

  const startEdit = () => {
    // Only reachable when detail.isSuccess (the button is disabled otherwise),
    // so detail.data is the fully-loaded recipe.
    setEditSnapshot(detail.isSuccess ? detail.data : props.recipe)
    setEditing(true)
  }
  const stopEdit = () => {
    setEditing(false)
    setEditSnapshot(null)
  }

  const startRun = (inputs?: Record<string, unknown>) => {
    runNow.mutate({
      id: props.recipe.id,
      kgId: PERSONAL_MAIN_RECIPE_KG_ID,
      inputs,
    })
    setShowInputs(false)
  }

  return (
    <Show
      when={!editing()}
      fallback={
        <RecipeForm recipe={editSnapshot() ?? recipe()} onDone={stopEdit} />
      }
    >
      <div class="flex flex-col gap-4">
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft size={14} /> All workflows
        </button>

        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <h3 class="truncate text-lg font-semibold">{props.recipe.name}</h3>
            <Show when={props.recipe.description}>
              <p class="text-sm text-muted-foreground">
                {props.recipe.description}
              </p>
            </Show>
            <p class="mt-0.5 text-xs text-muted-foreground">
              {(recipe().steps ?? []).length} step
              {(recipe().steps ?? []).length === 1 ? "" : "s"}
            </p>
          </div>
          <div class="flex shrink-0 gap-1">
            <Button
              size="sm"
              title="Run in Personal Main"
              onClick={() =>
                inputParams().length > 0 ? setShowInputs((v) => !v) : startRun()
              }
              disabled={runNow.isPending}
            >
              <Play size={15} /> Run now
            </Button>
            <Button
              size="sm"
              variant="outline"
              // Disabled until the full recipe has loaded — editing a partial
              // list row (no steps/edges) and saving would wipe the graph.
              disabled={!detail.isSuccess}
              onClick={startEdit}
            >
              <Pencil size={14} /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title="Delete"
              aria-label="Delete workflow"
              onClick={() => {
                if (confirm(`Delete workflow "${props.recipe.name}"?`))
                  del.mutate(props.recipe.id, { onSuccess: props.onDeleted })
              }}
            >
              <Trash2 size={15} class="text-destructive" />
            </Button>
          </div>
        </div>
        <p class="text-xs text-muted-foreground">
          Scheduled and Settings runs execute in Personal Main. To run this
          recipe in a company workspace, ask Ditto from that workspace.
        </p>

        {/* Run-now inputs form (only when the recipe declares a signature) */}
        <Show when={showInputs()}>
          <RunInputsForm
            params={inputParams()}
            pending={runNow.isPending}
            onRun={startRun}
            onCancel={() => setShowInputs(false)}
          />
        </Show>

        {/* Flow — the same canvas as the editor, read-only (linear draws as a
            simple vertical spine). */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Flow</h4>
          <RecipeCanvas nodes={canvasNodes()} edges={canvasEdges()} readOnly />
        </section>

        {/* Steps overview */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Steps</h4>
          <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <For each={recipe().steps ?? []}>
              {(s, i) => (
                <div class="flex items-start gap-2 rounded-md border border-border p-2.5">
                  <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                    {i() + 1}
                  </span>
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2">
                      <span class="truncate text-sm font-medium">{s.name}</span>
                      <span class="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] uppercase text-primary">
                        {s.kind}
                      </span>
                      <Show when={s.outputKey}>
                        <span class="shrink-0 font-mono text-[10px] text-muted-foreground">
                          → {s.outputKey}
                        </span>
                      </Show>
                    </div>
                    <Show when={s.condition}>
                      {(c) => (
                        <p class="mt-0.5 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                          {conditionSummary(c())}
                        </p>
                      )}
                    </Show>
                    <p class="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {s.kind === "agentic" ? s.goal : s.script}
                    </p>
                  </div>
                </div>
              )}
            </For>
          </div>
        </section>

        {/* Run history */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Run history</h4>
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
                      <p class="text-xs text-muted-foreground">
                        No runs yet. Click “Run now”, or ask Ditto in chat to
                        run this recipe.
                      </p>
                    }
                  >
                    <p class="text-xs text-muted-foreground">Loading runs…</p>
                  </Show>
                }
              >
                <p class="text-xs text-destructive">
                  Couldn't load run history.
                </p>
              </Show>
            }
          >
            <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <For each={runsList()}>
                {(r) => (
                  <button
                    type="button"
                    class="flex items-center justify-between gap-2 rounded-md border border-border p-2.5 text-left transition-colors hover:border-primary/40 hover:bg-muted/30"
                    onClick={() => props.onSelectRun(r.id)}
                  >
                    <div class="min-w-0">
                      <div class="flex items-center gap-2">
                        <StatusBadge status={r.status} />
                        <span class="truncate text-xs text-muted-foreground">
                          {r.trigger} ·{" "}
                          {fmtDateTime(r.startedAt || r.createdAt)}
                        </span>
                      </div>
                      <p class="mt-0.5 text-xs text-muted-foreground">
                        {fmtCost(r.costMillicents)} ·{" "}
                        {(r.inputTokens + r.outputTokens).toLocaleString()}{" "}
                        tokens
                      </p>
                    </div>
                    <ChevronRight size={15} class="text-muted-foreground" />
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>
      </div>
    </Show>
  )
}

/**
 * RunInputsForm renders a typed form from the recipe's declared input_schema so a
 * manual run fills the same contract a scheduled/chat trigger does. Values are
 * coerced to the declared type before being sent.
 */
const RunInputsForm: Component<{
  params: InputParam[]
  pending: boolean
  onRun: (inputs: Record<string, unknown>) => void
  onCancel: () => void
}> = (props) => {
  const [values, setValues] = createSignal<Record<string, string>>({})

  const coerce = (p: InputParam, raw: string): unknown => {
    if (raw === "" && p.default !== undefined) return p.default
    switch (p.type) {
      case "number":
        return raw === "" ? undefined : Number(raw)
      case "boolean":
        return raw === "true"
      case "object":
      case "array":
        try {
          return raw ? JSON.parse(raw) : undefined
        } catch {
          return raw
        }
      default:
        return raw
    }
  }

  // Values actually sent: anything left blank is omitted so the backend applies
  // the declared default.
  const resolved = createMemo(() => {
    const out: Record<string, unknown> = {}
    for (const p of props.params) {
      const v = coerce(p, values()[p.name] ?? "")
      if (v !== undefined && v !== "") out[p.name] = v
    }
    return out
  })

  // A required param with no value AND no default would be rejected by the
  // backend (SeedInputs enforces required). Catch it here so the user sees which
  // field is missing instead of a generic failed-run toast.
  const missingRequired = createMemo(() =>
    props.params
      .filter(
        (p) =>
          p.required &&
          p.default === undefined &&
          resolved()[p.name] === undefined
      )
      .map((p) => p.name)
  )

  const submit = () => {
    if (missingRequired().length > 0) return
    props.onRun(resolved())
  }

  return (
    <section class="rounded-md border border-border bg-muted/20 p-3">
      <h4 class="mb-2 text-sm font-medium">Inputs</h4>
      <div class="flex flex-col gap-2">
        <For each={props.params}>
          {(p) => (
            <label class="flex flex-col gap-1 text-xs">
              <span class="font-medium">
                {p.name}
                <span class="ml-1 text-muted-foreground">
                  ({p.type}
                  {p.required ? ", required" : ""})
                </span>
              </span>
              <Show when={p.description}>
                <span class="text-muted-foreground">{p.description}</span>
              </Show>
              <Show
                when={p.type === "boolean"}
                fallback={
                  <input
                    class="rounded border border-border bg-background px-2 py-1"
                    placeholder={
                      p.default !== undefined
                        ? `default: ${JSON.stringify(p.default)}`
                        : p.type === "object" || p.type === "array"
                          ? "JSON"
                          : ""
                    }
                    value={values()[p.name] ?? ""}
                    onInput={(e) =>
                      setValues((v) => ({
                        ...v,
                        [p.name]: e.currentTarget.value,
                      }))
                    }
                  />
                }
              >
                <select
                  class="rounded border border-border bg-background px-2 py-1"
                  value={values()[p.name] ?? "false"}
                  onChange={(e) =>
                    setValues((v) => ({
                      ...v,
                      [p.name]: e.currentTarget.value,
                    }))
                  }
                >
                  <option value="false">false</option>
                  <option value="true">true</option>
                </select>
              </Show>
            </label>
          )}
        </For>
      </div>
      <Show when={missingRequired().length > 0}>
        <p class="mt-2 text-xs text-muted-foreground" role="status">
          Fill in {missingRequired().join(", ")} to run.
        </p>
      </Show>
      <div class="mt-3 flex gap-2">
        <Button
          size="sm"
          onClick={submit}
          disabled={props.pending || missingRequired().length > 0}
        >
          <Play size={14} /> Run
        </Button>
        <Button size="sm" variant="outline" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  )
}
