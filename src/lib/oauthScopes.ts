/**
 * Human-readable labels for the fine-grained Ditto MCP OAuth scopes
 * (backend `pkg/oauth/scopes.go`). Surfacing these on the consent screen lets
 * the user see exactly what they're granting, and supports incremental
 * consent — when a client re-authorizes with an added scope (e.g.
 * `memory:delete`), it shows up here.
 */
export const SCOPE_LABELS: Record<string, string> = {
  "memory:read": "Read your memories",
  "memory:write": "Save new memories",
  "memory:delete": "Delete your memories",
  "memory:publish": "Publish memories to your public profile",
  // Legacy coarse scopes (imply the fine-grained ones above).
  "mcp:read": "Read your memories",
  "mcp:write": "Save, edit, and delete your memories",
  offline_access: "Stay connected when you're away (refresh access)",
}

/** Returns a friendly label for a scope, or the raw scope if unknown. */
export function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] ?? scope
}

/**
 * Parses a space-delimited OAuth scope string into human-readable labels,
 * de-duplicated by label so legacy + fine-grained scopes that mean the same
 * thing aren't shown twice. Order of first appearance is preserved.
 */
export function scopeLabels(scope: string): string[] {
  const seen = new Set<string>()
  const items: string[] = []
  for (const s of scope.split(/\s+/).filter(Boolean)) {
    const label = scopeLabel(s)
    if (seen.has(label)) continue
    seen.add(label)
    items.push(label)
  }
  return items
}
