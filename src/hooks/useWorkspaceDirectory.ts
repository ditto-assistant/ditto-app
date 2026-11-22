import { retainedQueryData } from "@/lib/queryData"
import { createMemo } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"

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
  if (graph.isMain) return "Personal Space"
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

  const isPending = () => accessible.isPending || accessible.isLoading

  const workspaces = createMemo<AccessibleKnowledgeGraph[]>(() => {
    if (isPending()) return []
    // The accessible-graphs response is authoritative for access and already
    // carries company graphs and labels. Do not delay it on the independent
    // companies directory or fold it with guessed rows.
    //
    // Retained through a refetch: a switch mounts readers that refetch a list
    // older than ACCESS_REMOUNT_FRESH_MS, and waiting on that kept the header
    // naming the space being left until the list answered (DITTO-3065). The
    // backend enforces access; useActiveGraphState reads the same cached list.
    return [...(retainedQueryData(accessible)?.knowledgeGraphs ?? [])]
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
    error: () => accessible.error,
    isFetching: () => !accessible.isPending && accessible.isFetching,
    isPending,
    refetch: () => accessible.refetch(),
    selectWorkspace,
    sharedWorkspaces,
    workspaces,
  }
}
