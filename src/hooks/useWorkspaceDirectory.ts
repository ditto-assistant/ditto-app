import { createMemo } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useCompanies } from "@/hooks/useCompanies"

export type WorkspaceMode = "life" | "work"

export function workspaceLabel(graph: AccessibleKnowledgeGraph): string {
  if (graph.isMain) return "Personal"
  return graph.name?.trim() || graph.alias
}

export function workspaceModeForGraph(
  graph: AccessibleKnowledgeGraph
): WorkspaceMode {
  return graph.companyID ? "work" : "life"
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

  const lifeWorkspaces = createMemo(() =>
    workspaces().filter((graph) => workspaceModeForGraph(graph) === "life")
  )
  const workWorkspaces = createMemo(() =>
    workspaces().filter((graph) => workspaceModeForGraph(graph) === "work")
  )

  const selectWorkspace = (graph: AccessibleKnowledgeGraph): void => {
    setActiveGraphAlias(graph.isMain ? "main" : graph.alias)
  }

  return {
    activeWorkspace,
    error: () => accessible.error ?? companies.error,
    isPending,
    lifeWorkspaces,
    selectWorkspace,
    workspaces,
    workWorkspaces,
  }
}
