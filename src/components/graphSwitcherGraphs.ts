import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"

export type GraphSwitcherGroup = {
  key: string
  label: string
  kind: "main" | "personal" | "company" | "shared" | "subscribed"
  items: AccessibleKnowledgeGraph[]
}

export function companyGraphPath(graph: AccessibleKnowledgeGraph): string {
  if (!graph.companyID || graph.isCompanyMain) return ""

  const explicitPath = graph.graphPath?.trim().replace(/^\/+|\/+$/g, "") ?? ""
  if (explicitPath) return explicitPath

  // Compatibility for an app deployed before the backend's graphPath field.
  // Company aliases are canonical `<company>/<nested/path>` values.
  const alias = graph.alias.trim().replace(/^\/+|\/+$/g, "")
  const companySlug = graph.companySlug?.trim()
  if (companySlug && alias.startsWith(`${companySlug}/`)) {
    return alias.slice(companySlug.length + 1)
  }
  return graph.graphSlug.trim().replace(/^\/+|\/+$/g, "")
}

export function companyGraphDepth(graph: AccessibleKnowledgeGraph): number {
  const path = companyGraphPath(graph)
  return path ? Math.max(0, path.split("/").length - 1) : 0
}

export function companyGraphParentPath(
  graph: AccessibleKnowledgeGraph
): string {
  const parts = companyGraphPath(graph).split("/").filter(Boolean)
  return parts.length > 1 ? parts.slice(0, -1).join(" / ") : ""
}

export function groupGraphSwitcherGraphs(
  graphs: readonly AccessibleKnowledgeGraph[]
): GraphSwitcherGroup[] {
  const groups: GraphSwitcherGroup[] = []
  const main = graphs.filter((graph) => graph.isMain)
  const personal = graphs.filter(
    (graph) =>
      !graph.isMain &&
      graph.mode !== "company" &&
      (graph.mode === "personal" || (graph.owned && !graph.companyID))
  )
  if (main.length)
    groups.push({ key: "main", label: "", kind: "main", items: main })
  if (personal.length)
    groups.push({
      key: "personal",
      label: "Your Spaces",
      kind: "personal",
      items: personal,
    })

  const companyGroups = new Map<string, GraphSwitcherGroup>()
  for (const graph of graphs) {
    const companyID = graph.companyID
    if (!companyID) continue
    let group = companyGroups.get(companyID)
    if (!group) {
      group = {
        key: `company:${companyID}`,
        label: graph.companyName || graph.companySlug || "Company",
        kind: "company",
        items: [],
      }
      companyGroups.set(companyID, group)
      groups.push(group)
    }
    group.items.push(graph)
  }

  for (const group of companyGroups.values()) {
    group.items.sort((a, b) =>
      companyGraphPath(a).localeCompare(companyGraphPath(b), undefined, {
        numeric: true,
        sensitivity: "base",
      })
    )
  }

  const shared = graphs.filter(
    (graph) =>
      !graph.isMain && !graph.owned && !graph.companyID && graph.canWrite
  )
  const subscribed = graphs.filter(
    (graph) =>
      !graph.isMain && !graph.companyID && !graph.canWrite && graph.canRead
  )
  if (shared.length)
    groups.push({
      key: "shared",
      label: "Shared with me",
      kind: "shared",
      items: shared,
    })
  if (subscribed.length)
    groups.push({
      key: "subscribed",
      label: "Subscribed",
      kind: "subscribed",
      items: subscribed,
    })
  return groups
}
