import { createMemo } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useCompanies } from "@/hooks/useCompanies"

/**
 * Main memory is "personal"; everything else is a graph you own beyond main, or
 * one an org/company/friend has given you access to. That is the whole model —
 * there is no Life/Work axis, and a company graph is not a different kind of
 * thing from a graph shared with you directly.
 */
export type WorkspaceScope = "personal" | "shared"

export function workspaceLabel(graph: AccessibleKnowledgeGraph): string {
  // Same vocabulary as the prod switcher, so the two shells name the same graph
  // the same way.
  if (graph.isMain) return "Main Memory"
  return graph.name?.trim() || graph.alias
}

export function workspaceScopeForGraph(
  graph: AccessibleKnowledgeGraph
): WorkspaceScope {
  return graph.isMain ? "personal" : "shared"
}

/**
 * Presentation-neutral projection of the existing graph/company model. Both
 * shell presentations consume the same real aliases and switch through the
 * existing URL-backed active-graph implementation.
 */
export function useWorkspaceDirectory() {
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()

  const isPending = () =>
    accessible.isLoading ||
    accessible.isPending ||
    companies.isLoading ||
    companies.isPending

  const workspaces = createMemo<AccessibleKnowledgeGraph[]>(() => {
    if (
      accessible.isLoading ||
      accessible.isPending ||
      companies.isLoading ||
      companies.isPending
    )
      return []
    // The accessible-graphs response is authoritative for access and already
    // carries company main graphs, so it is not folded with guessed rows.
    return [...(accessible.data?.knowledgeGraphs ?? [])]
  })

  const activeWorkspace = createMemo(() => {
    if (isPending()) return undefined
    const alias = activeGraphAlias()
    return workspaces().find(
      (graph) => graph.alias === alias || graphAliasMatches(graph.alias, alias)
    )
  })

  const sharedWorkspaces = createMemo(() =>
    workspaces().filter((graph) => workspaceScopeForGraph(graph) === "shared")
  )

  const selectWorkspace = (graph: AccessibleKnowledgeGraph): void => {
    setActiveGraphAlias(graph.isMain ? "main" : graph.alias)
  }

  return {
    activeWorkspace,
    error: () => accessible.error ?? companies.error,
    isPending,
    selectWorkspace,
    sharedWorkspaces,
    workspaces,
  }
}
