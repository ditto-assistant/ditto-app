import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company } from "@/api/companies"

const COMPANY_WRITE_ROLES = new Set(["owner", "admin", "member"])

export type GraphSwitcherGroup = {
  key: string
  label: string
  kind: "main" | "personal" | "company" | "shared" | "subscribed"
  items: AccessibleKnowledgeGraph[]
}

// The accessible-graphs endpoint is the primary picker source. Companies are a
// second authoritative membership source carrying each company's main KG. Fold
// in a missing company main graph by kgID so a stale/partial accessible response
// cannot make an active company disappear from the picker after an address edit.
export function withCompanyMainGraphs(
  graphs: readonly AccessibleKnowledgeGraph[],
  companies: readonly Company[]
): AccessibleKnowledgeGraph[] {
  const companiesByKgID = new Map(
    companies
      .filter((company) => company.mainKgID && company.slug)
      .map((company) => [company.mainKgID, company])
  )
  // Company handles are canonical for company main graphs. Update an existing
  // API row too: it may still be cached under the previous handle while the
  // companies query already contains the successful rename.
  const out = graphs.map((graph) => {
    const company = companiesByKgID.get(graph.kgID)
    if (!company) return graph
    return {
      ...graph,
      alias: company.slug,
      name: graph.name || company.name || company.slug,
      canRead: true,
      canWrite: COMPANY_WRITE_ROLES.has(company.role),
      companyID: company.id,
      companySlug: company.slug,
      companyName: company.name || company.slug,
    }
  })
  const seenKgIDs = new Set(graphs.map((graph) => graph.kgID))

  for (const company of companies) {
    if (!company.mainKgID || !company.slug || seenKgIDs.has(company.mainKgID))
      continue
    seenKgIDs.add(company.mainKgID)
    out.push({
      alias: company.slug,
      kgID: company.mainKgID,
      isMain: false,
      appID: "",
      canRead: true,
      canWrite: COMPANY_WRITE_ROLES.has(company.role),
      name: company.name || company.slug,
      owned: false,
      companyID: company.id,
      companySlug: company.slug,
      companyName: company.name || company.slug,
    })
  }

  return out
}

export function groupGraphSwitcherGraphs(
  graphs: readonly AccessibleKnowledgeGraph[]
): GraphSwitcherGroup[] {
  const groups: GraphSwitcherGroup[] = []
  const main = graphs.filter((graph) => graph.isMain)
  const personal = graphs.filter(
    (graph) => !graph.isMain && graph.owned && !graph.companyID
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
