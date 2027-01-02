import type { Recipe } from "@/api/recipes"
import { isMainAgentID } from "@/lib/mainAgentIdentity"

// Apart from agentOwnedWorkflows.ts because the sidebar needs only this at
// startup, and that file brings the schedule and run wording with it.

/**
 * Resolve the effective owning agent ID for a workflow recipe using the
 * existing list payload, matching backend `Recipe.EffectiveOwner()` and
 * `workflows_status.go` fallback rules:
 * 1. Explicit `recipe.owner.agentId` when set.
 * 2. Legacy `recipe.author.agentId` when authored by an agent (`kind === "agent"`
 *    or omitted on older/minimal payloads).
 * 3. `"main"` (the active space's Main agent) when neither is present.
 */
export function resolveWorkflowOwnerAgentId(
  recipe: Pick<Recipe, "owner" | "author">
): string {
  const explicitOwner = recipe.owner?.agentId?.trim()
  if (explicitOwner) return explicitOwner
  const authorKind = recipe.author?.kind?.trim()
  if (!authorKind || authorKind === "agent") {
    const authorAgentId = recipe.author?.agentId?.trim()
    if (authorAgentId) return authorAgentId
  }
  return "main"
}

/**
 * Reports whether a workflow belongs to the given agent in the active space.
 * Drafts are excluded. Main agent targets match both `"main"` and space-scoped
 * `"main:<kgID>"` owners (including workflows that fall back to Main).
 */
export function isWorkflowOwnedByAgent(
  recipe: Pick<Recipe, "status" | "owner" | "author">,
  target: { agentId: string; isMain?: boolean }
): boolean {
  if (recipe.status === "draft") return false
  const targetId = target.agentId.trim()
  if (!targetId) return false
  const ownerId = resolveWorkflowOwnerAgentId(recipe)
  if (target.isMain || isMainAgentID(targetId)) {
    return ownerId === targetId || isMainAgentID(ownerId)
  }
  return ownerId === targetId
}
