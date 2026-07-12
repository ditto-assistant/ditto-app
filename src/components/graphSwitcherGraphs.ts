import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company } from "@/api/companies"

const COMPANY_WRITE_ROLES = new Set(["owner", "admin", "member"])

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
    })
  }

  return out
}
