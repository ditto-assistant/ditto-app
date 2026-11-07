import type { WorkflowRow } from "./workflowRow"
import type { WorkflowTarget } from "./workflowNavigation"

/** A workflow ⌘K search can open, by the name the Workflows list shows. */
export interface WorkflowSearchResult {
  key: string
  name: string
  draft: boolean
  updatedAt: string
  target: WorkflowTarget
}

/**
 * The workflows whose name contains `term`, from the same merged rows the
 * Workflows page lists (buildWorkflowRows), so a scheduled multi-step workflow
 * appears once, as its schedule. Names that start with the term come first,
 * then the rest; each group keeps the list's newest-updated order.
 *
 * A draft scheduled workflow has no page of its own (the list opens its
 * editor in place), so it is left out; a kept draft multi-step workflow opens
 * the way a "draft ready" link does.
 */
export function searchWorkflowRows(
  rows: readonly WorkflowRow[],
  term: string
): WorkflowSearchResult[] {
  const needle = term.trim().toLowerCase()
  if (!needle) return []
  const prefix: WorkflowSearchResult[] = []
  const rest: WorkflowSearchResult[] = []
  for (const row of rows) {
    const result = toSearchResult(row)
    if (!result) continue
    const name = result.name.toLowerCase()
    const at = name.indexOf(needle)
    if (at < 0) continue
    ;(at === 0 ? prefix : rest).push(result)
  }
  return [...prefix, ...rest]
}

function toSearchResult(row: WorkflowRow): WorkflowSearchResult | null {
  if (row.kind === "automation") {
    const a = row.automation
    if (a.status === "draft" || !a.name.trim()) return null
    return {
      key: `quick-search-workflow-a-${a.id}`,
      name: a.name,
      draft: false,
      updatedAt: row.updatedAt,
      target: { automationId: a.id },
    }
  }
  const r = row.recipe
  if (!r.name.trim()) return null
  const draft = r.status === "draft"
  return {
    key: `quick-search-workflow-r-${r.id}`,
    name: r.name,
    draft,
    updatedAt: row.updatedAt,
    target: draft ? { draftRecipeId: r.id } : { recipeId: r.id },
  }
}
