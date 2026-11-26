import type { QueryClient } from "@tanstack/solid-query"

const SPACE_MUTATION_TOOLS = new Set([
  "create_space",
  "update_space",
  "set_space_archived",
  "manage_space_member",
  "set_space_sharing",
])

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
  try {
    const parsed = JSON.parse(output) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object") return false
    if (typeof parsed.error === "string" && parsed.error.length > 0) {
      return false
    }
    if (parsed.kind === "tool_approval_proposal") return false
    return true
  } catch {
    return false
  }
}

export function invalidateSpaceQueries(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({
    queryKey: ["accessibleKnowledgeGraphs"],
  })
  void queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] })
  void queryClient.invalidateQueries({ queryKey: ["companyGraphs"] })
  void queryClient.invalidateQueries({ queryKey: ["archivedSpaces"] })
}
