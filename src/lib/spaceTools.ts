import type { QueryClient } from "@tanstack/solid-query"
import { getInteractiveToolResultRecord } from "./interactiveToolResults"

const SPACE_MUTATION_TOOLS = new Set([
  "create_space",
  "update_space",
  "set_space_archived",
  "manage_space_member",
  "set_space_sharing",
])

const SPACE_LIST_KEYS = [
  "accessibleKnowledgeGraphs",
  "writableGraphs",
  "dedicatedGraphs",
  "companyGraphs",
  "archivedSpaces",
  "billingResources",
  "entitlements",
] as const

export function isSpaceMutationTool(toolName?: string): boolean {
  return typeof toolName === "string" && SPACE_MUTATION_TOOLS.has(toolName)
}

/**
 * Returns true when a chat tool result came from a Space-mutating tool and
 * actually completed (not an error and not parked as a pending approval card).
 */
export function didSpaceMutationSucceed(
  toolName: string | undefined,
  output: string | undefined
): boolean {
  if (!isSpaceMutationTool(toolName)) return false
  if (!output || !output.trim()) return false
  if (
    getInteractiveToolResultRecord(output)?.kind === "tool_approval_proposal"
  ) {
    return false
  }
  try {
    const parsed = JSON.parse(output) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object") return false
    if (parsed.error) {
      return false
    }
    if (parsed.kind === "tool_approval_proposal") return false
    return true
  } catch {
    return false
  }
}

export function invalidateSpaceQueries(queryClient: QueryClient): void {
  for (const queryKey of SPACE_LIST_KEYS) {
    void queryClient.invalidateQueries({ queryKey: [queryKey] })
  }
}
