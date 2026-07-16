import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"

export type GraphSwitcherGroup = {
  key: string
  label: string
  kind: "main" | "personal" | "company" | "shared" | "subscribed"
  items: AccessibleKnowledgeGraph[]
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
      label: "Your workspaces",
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
