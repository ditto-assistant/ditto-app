import { ArrowLeft, ChevronRight, Pencil, Play, Trash2 } from "lucide-solid"
import { Component, createSignal, For, Show } from "solid-js"
import {
  PERSONAL_MAIN_RECIPE_KG_ID,
  type Recipe,
  type StepCondition,
} from "@/api/recipes"
import { Button } from "@/components/ui/button"
import {
  useDeleteRecipe,
  useRecipeRuns,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import {
  fmtCost,
  fmtDateTime,
  StatusBadge,
} from "@/components/automations/automationsShared"
import { RecipeForm } from "./RecipeForm"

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
  const runs = useRecipeRuns(() => props.recipe.id)
  const runNow = useRunRecipeNow()
  const del = useDeleteRecipe()

  return (
    <Show
      when={!editing()}
      fallback={
        <RecipeForm recipe={props.recipe} onDone={() => setEditing(false)} />
      }
    >
      <div class="flex flex-col gap-4">
        <button
          type="button"
          class="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          onClick={props.onBack}
        >
          <ArrowLeft size={14} /> All recipes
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
              {props.recipe.steps.length} step
              {props.recipe.steps.length === 1 ? "" : "s"}
            </p>
          </div>
          <div class="flex shrink-0 gap-1">
            <Button
              size="sm"
              title="Run in Personal Main"
              onClick={() =>
                runNow.mutate({
                  id: props.recipe.id,
                  kgId: PERSONAL_MAIN_RECIPE_KG_ID,
                })
              }
              disabled={runNow.isPending}
            >
              <Play size={15} /> Run now
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditing(true)}
            >
              <Pencil size={14} /> Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              title="Delete"
              aria-label="Delete recipe"
              onClick={() => {
                if (confirm(`Delete recipe "${props.recipe.name}"?`))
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

        {/* Steps overview */}
        <section>
          <h4 class="mb-1 text-sm font-medium">Steps</h4>
          <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            <For each={props.recipe.steps}>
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
            when={!runs.isPending && (runs.data?.runs ?? []).length > 0}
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
              <For each={runs.data?.runs ?? []}>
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
