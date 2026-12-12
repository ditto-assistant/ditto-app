import { createSignal } from "solid-js"

const MAX_DELETED_RECIPES = 500

// Synchronous Set paired with a reactive version signal (matching
// chatCardState.ts): reads immediately see marks before Solid flushes signals,
// while reactive consumers re-run when version bumps, and LRU updates stay O(1).
const deletedRecipeKeys = new Set<string>()
const [deletedVersion, setDeletedVersion] = createSignal(0)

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
  if (deletedRecipeKeys.has(key)) {
    // Refresh recency without triggering reactive subscribers when membership
    // hasn't changed.
    deletedRecipeKeys.delete(key)
    deletedRecipeKeys.add(key)
    return
  }
  deletedRecipeKeys.add(key)
  while (deletedRecipeKeys.size > MAX_DELETED_RECIPES) {
    const oldest = deletedRecipeKeys.values().next().value
    if (oldest === undefined) break
    deletedRecipeKeys.delete(oldest)
  }
  setDeletedVersion((v) => v + 1)
}

/** Clear any recorded deletion marker when a workflow ID is observed alive. */
export function clearRecipeDeleted(uid: string, recipeId: string): void {
  if (!uid || !recipeId) return
  const key = deletedKey(uid, recipeId)
  if (!deletedRecipeKeys.delete(key)) return
  setDeletedVersion((v) => v + 1)
}

export function isRecipeDeleted(
  uid: string | undefined,
  recipeId: string | undefined
): boolean {
  if (!uid || !recipeId) return false
  deletedVersion()
  return deletedRecipeKeys.has(deletedKey(uid, recipeId))
}

/** Test-only reset. */
export function __resetDeletedRecipes(): void {
  if (deletedRecipeKeys.size === 0) return
  deletedRecipeKeys.clear()
  setDeletedVersion((v) => v + 1)
}
