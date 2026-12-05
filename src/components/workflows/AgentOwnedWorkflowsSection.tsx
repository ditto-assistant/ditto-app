import { CalendarClock } from "lucide-solid"
import { Component, createMemo, For, Show } from "solid-js"
import type { Recipe } from "@/api/recipes"
import { useRecipesList } from "@/hooks/useRecipes"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { openWorkflowTarget } from "./workflowNavigation"

function effectiveOwnerAgentId(recipe: Recipe): string {
  return (
    recipe.owner?.agentId?.trim() || recipe.author?.agentId?.trim() || "main"
  )
}

/**
 * Compact "Owned workflows" list rendered inside an agent's drill-in panel in
 * BotSidebar. Renders nothing if the agent owns zero active workflows, keeping
 * the sidebar clean and preserving existing agent-panel behavior.
 */
export const AgentOwnedWorkflowsSection: Component<{
  agentId: string
  isMain?: boolean
  onNavigate?: () => void
}> = (props) => {
  const t = useT()
  const recipesQ = useRecipesList()

  const owned = createMemo(() => {
    const list = queryData(recipesQ)?.recipes ?? []
    return list.filter((recipe) => {
      if (recipe.status === "draft") return false
      const ownerId = effectiveOwnerAgentId(recipe)
      if (props.isMain) {
        return ownerId === "main" || ownerId === props.agentId
      }
      return ownerId === props.agentId
    })
  })

  return (
    <Show when={owned().length > 0}>
      <div
        data-testid="agent-owned-workflows"
        class="mt-2 border-t border-border/50 pt-2"
      >
        <p class="px-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          <T>Owned workflows</T>
        </p>
        <ul class="bot-list" aria-label={t(msg("Owned workflows"))}>
          <For each={owned()}>
            {(recipe) => (
              <li class="bot-thread">
                <button
                  type="button"
                  class="bot-thread__open flex items-center gap-2 text-left"
                  onClick={() => {
                    openWorkflowTarget({ recipeId: recipe.id })
                    props.onNavigate?.()
                  }}
                >
                  <CalendarClock
                    size={13}
                    class="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span class="min-w-0 flex-1 truncate">{recipe.name}</span>
                  <Show when={recipe.pendingActionsCount > 0}>
                    <span class="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                      {recipe.pendingActionsCount}
                    </span>
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  )
}
