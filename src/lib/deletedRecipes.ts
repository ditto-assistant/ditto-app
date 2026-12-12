import { createSignal } from "solid-js"

const MAX_DELETED_RECIPES = 500

const [deletedRecipes, setDeletedRecipes] = createSignal<ReadonlySet<string>>(
  new Set()
)

function deletedKey(uid: string, recipeId: string): string {
  return `${uid}\x00${recipeId}`
}

/**
 * Record an authoritative in-session deletion (e.g. after DELETE /recipes/{id}
 * succeeds) so any mounted WorkflowCard for that workflow updates immediately
 * without relying on absence from a possibly stale recipes list.
 */
export function markRecipeDeleted(uid: string, recipeId: string): void {
  if (!uid || !recipeId) return
  const key = deletedKey(uid, recipeId)
  setDeletedRecipes((prev) => {
    if (prev.has(key)) return prev
    const next = new Set(prev)
    next.add(key)
    while (next.size > MAX_DELETED_RECIPES) {
      const oldest = next.values().next().value
      if (oldest === undefined) break
      next.delete(oldest)
    }
    return next
  })
}

/** Clear any recorded deletion marker when a workflow ID is observed alive. */
export function clearRecipeDeleted(uid: string, recipeId: string): void {
  if (!uid || !recipeId) return
  const key = deletedKey(uid, recipeId)
  setDeletedRecipes((prev) => {
    if (!prev.has(key)) return prev
    const next = new Set(prev)
    next.delete(key)
    return next
  })
}

export function isRecipeDeleted(
  uid: string | undefined,
  recipeId: string | undefined
): boolean {
  if (!uid || !recipeId) return false
  return deletedRecipes().has(deletedKey(uid, recipeId))
}

/** Test-only reset. */
export function __resetDeletedRecipes(): void {
  setDeletedRecipes(new Set<string>())
}
