import { ChefHat, ChevronRight, Play, Plus, Trash2 } from "lucide-solid"
import { useSearchParams } from "@solidjs/router"
import { Component, createMemo, For, Show } from "solid-js"
import { PERSONAL_MAIN_RECIPE_KG_ID, type Recipe } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { useDraftFormRoute } from "@/hooks/useDraftFormRoute"
import {
  useDeleteRecipe,
  useRecipesList,
  useRunRecipeNow,
} from "@/hooks/useRecipes"
import { RecipeDetail } from "./RecipeDetail"
import { RecipeForm } from "./RecipeForm"
import { RecipeRunDetail } from "./RecipeRunDetail"

/**
 * RecipesSurface is the top-level management surface for recipes — ordered
 * multi-step flows. Master→detail: a list of recipes → one recipe's steps + run
 * history (RecipeDetail) → one run's step timeline + parked actions
 * (RecipeRunDetail). Natural-language creation happens in chat (the create_recipe
 * proposal card); this is the structured authoring path.
 */
const RecipesSurface: Component = () => {
  const query = useRecipesList()
  const runNow = useRunRecipeNow()
  const del = useDeleteRecipe()

  // Selection lives in the URL (?r=<recipeId>&run=<runId>) so a refresh or a
  // shared link reopens the same recipe/run. Distinct keys from automations
  // (?a=) so both surfaces can coexist in one URL without clashing.
  const [params, setParams] = useSearchParams()
  const selectedId = () => (typeof params.r === "string" ? params.r : null)
  const selectedRunId = () =>
    typeof params.run === "string" ? params.run : null
  const setSelectedId = (id: string | null) =>
    setParams({ r: id ?? undefined, run: undefined }, { replace: true })
  const setSelectedRunId = (id: string | null) =>
    setParams({ run: id ?? undefined }, { replace: true })
  // The open form lives in the URL too (?redit=new | <recipeId>) so autosaved
  // draft progress survives a refresh. As autosave creates the draft row, the
  // form reflects its new id here without remounting (see useDraftFormRoute).
  const form = useDraftFormRoute<Recipe>({
    paramKey: "redit",
    clearParams: ["r", "run"],
    find: (id) =>
      query.isPending
        ? undefined
        : query.data?.recipes.find((x) => x.id === id),
    listReady: () => !query.isPending,
  })
  const openNew = () => form.openNew()
  const closeForm = () => form.close()
  const formRecipe = (): Recipe | undefined => {
    const t = form.target()
    return t && t !== "new" ? t : undefined
  }

  // The blank-slate empty state carries its own "New recipe" button, so the
  // header "New" is redundant there — hide it while the list is empty.
  const isEmpty = () =>
    !query.isError &&
    !query.isPending &&
    (query.data?.recipes ?? []).length === 0

  // Hold the last known selection across refetch blips so the open detail never
  // unmounts mid-edit just because a background list refetch briefly lacks it.
  let lastSelected: Recipe | null = null
  const selected = createMemo(() => {
    const id = selectedId()
    if (!id) {
      lastSelected = null
      return null
    }
    const found = query.isPending
      ? undefined
      : query.data?.recipes.find((x) => x.id === id)
    if (found) lastSelected = found
    return lastSelected
  })

  return (
    <section
      class="main-surface-shell"
      aria-label="Recipes"
      data-main-surface="recipes"
    >
      <div class="main-surface-body">
        <div class="native-bottom-reachability-scroll h-full overflow-y-auto px-4 py-4 sm:px-6">
          <div class="mx-auto max-w-4xl">
            <Show
              when={!form.hasRoute()}
              fallback={
                <Show
                  when={!form.isResolving()}
                  fallback={
                    <p class="text-sm text-muted-foreground">Loading draft…</p>
                  }
                >
                  <RecipeForm
                    recipe={formRecipe()}
                    onDone={closeForm}
                    onDraftId={form.reflectCreatedId}
                  />
                </Show>
              }
            >
              <Show
                when={!selectedRunId()}
                fallback={
                  <RecipeRunDetail
                    runId={selectedRunId() as string}
                    onBack={() => setSelectedRunId(null)}
                  />
                }
              >
                <Show
                  when={!selected()}
                  fallback={
                    <RecipeDetail
                      recipe={selected() as Recipe}
                      onBack={() => setSelectedId(null)}
                      onSelectRun={setSelectedRunId}
                      onDeleted={() => setSelectedId(null)}
                    />
                  }
                >
                  <div class="flex flex-col gap-4">
                    <div class="flex items-start justify-between gap-3">
                      <p class="text-sm text-muted-foreground">
                        Ordered, multi-step flows that mix cheap deterministic
                        scripts with flexible agentic steps. Each step's output
                        feeds the next. Build one here, or ask Ditto in chat to
                        "make a recipe that…". Destructive actions pause the run
                        for your approval unless pre-authorized.
                      </p>
                      <Show when={!isEmpty()}>
                        <Button size="sm" class="shrink-0" onClick={openNew}>
                          <Plus size={15} /> New
                        </Button>
                      </Show>
                    </div>

                    <Show
                      when={!query.isError}
                      fallback={
                        <div class="flex flex-col items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                          <span>Couldn't load recipes.</span>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => query.refetch()}
                          >
                            Retry
                          </Button>
                        </div>
                      }
                    >
                      {/* isPending, not isLoading: an idle-pending query
                          (persist rehydrate / re-key) has isLoading false but
                          reading .data below still suspends. */}
                      <Show
                        when={!query.isPending}
                        fallback={
                          <p class="text-sm text-muted-foreground">Loading…</p>
                        }
                      >
                        <Show
                          when={(query.data?.recipes ?? []).length > 0}
                          fallback={
                            <div class="flex flex-col items-center gap-3 rounded-md border border-dashed border-border p-8 text-center">
                              <ChefHat class="h-7 w-7 text-muted-foreground" />
                              <p class="text-sm text-muted-foreground">
                                No recipes yet. Create one here, or ask Ditto in
                                chat — e.g. "Make a recipe that fetches my
                                unread emails, then drafts a summary."
                              </p>
                              <Button onClick={openNew}>
                                <Plus size={15} /> New recipe
                              </Button>
                            </div>
                          }
                        >
                          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <For each={query.data?.recipes ?? []}>
                              {(r) => (
                                <div class="flex items-start justify-between gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary/40 hover:bg-muted/30">
                                  <button
                                    type="button"
                                    class="min-w-0 flex-1 text-left"
                                    onClick={() =>
                                      r.status === "draft"
                                        ? form.openExisting(r)
                                        : setSelectedId(r.id)
                                    }
                                  >
                                    <div class="flex items-center gap-2">
                                      <ChefHat
                                        size={15}
                                        class="text-muted-foreground"
                                      />
                                      <span class="truncate font-medium">
                                        {r.name || "Untitled draft"}
                                      </span>
                                      <Show when={r.status === "draft"}>
                                        <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
                                          Draft
                                        </span>
                                      </Show>
                                      <ChevronRight
                                        size={14}
                                        class="text-muted-foreground"
                                      />
                                    </div>
                                    <Show when={r.description}>
                                      <p class="text-sm text-muted-foreground">
                                        {r.description}
                                      </p>
                                    </Show>
                                    <p class="mt-0.5 text-xs text-muted-foreground">
                                      {r.status === "draft"
                                        ? "Continue editing"
                                        : `${r.steps.length} step${r.steps.length === 1 ? "" : "s"}`}
                                    </p>
                                  </button>
                                  <div class="flex shrink-0 gap-1">
                                    {/* Drafts can't run — no schedule/steps yet. */}
                                    <Show when={r.status !== "draft"}>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        title="Run in Personal Main"
                                        aria-label="Run in Personal Main"
                                        onClick={() =>
                                          runNow.mutate({
                                            id: r.id,
                                            kgId: PERSONAL_MAIN_RECIPE_KG_ID,
                                          })
                                        }
                                      >
                                        <Play size={15} />
                                      </Button>
                                    </Show>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      title="Delete"
                                      aria-label={
                                        r.status === "draft"
                                          ? "Delete draft"
                                          : "Delete recipe"
                                      }
                                      onClick={() => {
                                        const label = r.name || "this draft"
                                        if (confirm(`Delete ${label}?`))
                                          del.mutate(r.id)
                                      }}
                                    >
                                      <Trash2
                                        size={15}
                                        class="text-destructive"
                                      />
                                    </Button>
                                  </div>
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
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}

export default RecipesSurface
