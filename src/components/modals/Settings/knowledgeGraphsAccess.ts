// Pure, side-effect-free helpers for the Settings → Graphs surface. Kept out of
// the .tsx (no Solid/query imports) so they can be unit-tested directly.

import type { AppResponse, CompanyGraph, GraphShare } from "@/api/appStore"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"

export function isProvisionedAppGraph(
  graph: AccessibleKnowledgeGraph
): boolean {
  return !graph.isMain && !graph.owned && !graph.companyID && graph.appID !== ""
}

export function guestShareDisplayName(share: GraphShare): string {
  return (
    share.subjectName?.trim() ||
    (share.subjectUsername ? `@${share.subjectUsername}` : "") ||
    share.subjectEmail ||
    "Ditto user"
  )
}

export function guestShareInput(
  principal: string
): { userEmail: string } | { userUsername: string } {
  const normalized = principal.trim()
  return normalized.includes("@") && !normalized.startsWith("@")
    ? { userEmail: normalized.toLowerCase() }
    : { userUsername: normalized.replace(/^@/, "") }
}

// matchManagedGraph resolves the ACTIVE graph alias to the owned/managed graph
// it configures, or null when the caller manages no such graph (a true foreign
// subscription).
//
// The historical match is by the graph's addressable token (its renameable slug,
// falling back to app_id). That misses a COMPANY MAIN graph: its active alias is
// the company handle (e.g. "omniaura"), not the graph's own slug — so a company
// owner saw the "you don't own this" banner even though they manage it. We add a
// kg_id correlation: every graph the caller owns/manages keys its data namespace
// on the caller (owner_uid = uid), so `app_<appID>_<uid>` is exactly that graph's
// kg_id. Matching the resolved active kg_id against it recognises the company
// main graph (and any owned graph whose alias diverges from its slug).
export function matchManagedGraph(
  graphs: readonly AppResponse[],
  alias: string,
  activeKgID: string,
  uid: string | undefined
): AppResponse | null {
  if (!alias || alias === "main") return null
  // A company graph's alias is company-scoped ("<company>/<graph-slug>"); match
  // on the graph segment too.
  const graphPart = alias.includes("/")
    ? (alias.split("/").pop() ?? alias)
    : alias
  return (
    graphs.find((g) => {
      const token = g.slug || g.appID
      if (token === alias || token === graphPart) return true
      return !!uid && !!activeKgID && activeKgID === `app_${g.appID}_${uid}`
    }) ?? null
  )
}

// Company roles that MANAGE a company's graphs (configure sharing + address),
// mirroring the backend's UserCanManageCompany check (owner/admin). An editor can
// write memories but cannot manage; a viewer can only read.
const COMPANY_MANAGER_ROLES = new Set(["owner", "admin"])

// The subset of a Company the manage decision needs.
export type ManageableCompany = {
  id: string
  role: string
  mainKgID: string
}

// managedCompanyIdForKg returns the id of a company the caller MANAGES
// (owner/admin) whose MAIN graph is the active kg_id, else "".
//
// Why this exists: a TEAM company's main graph is deliberately excluded from the
// owned-graphs list (`/api/v5/graphs` → ListAppsByOwnerManaged) — it's "managed
// from the Companies tab" — so matchManagedGraph can never see it and a company
// owner wrongly got the foreign banner in Settings → Graphs. The companies list
// (`/api/v5/companies`) DOES carry each company's mainKgID + the caller's role, so
// we recover the main graph here. A company where the caller is only a viewer /
// editor (not a manager) yields "" → the graph stays foreign.
export function managedCompanyIdForKg(
  companies: readonly ManageableCompany[],
  activeKgID: string
): string {
  if (!activeKgID) return ""
  const match = companies.find(
    (c) =>
      c.mainKgID !== "" &&
      c.mainKgID === activeKgID &&
      COMPANY_MANAGER_ROLES.has(c.role)
  )
  return match?.id ?? ""
}

// companyGraphToApp adapts a company graph (from /api/v5/companies/{id}/graphs)
// to the AppResponse the address card + sharing panel consume. A company graph's
// URL token is company-scoped (the company @handle), so it has no standalone slug;
// the address card falls back to the appID.
export function companyGraphToApp(g: CompanyGraph): AppResponse {
  return {
    appID: g.appID,
    name: g.name,
    slug: "",
    enabled: true,
    archived: false,
    kind: g.kind || "graph",
    parentAppID: "",
    createdAt: "",
  }
}

// matchManagedCompanyGraph resolves the active company MAIN graph to the
// configurable AppResponse when the caller manages the owning company, else null.
// `companyGraphs` are the graphs of the SINGLE company the caller manages for this
// kg_id (see managedCompanyIdForKg); an empty list (still loading, or the caller
// isn't a manager) yields null. Callers must guard the load state separately so
// the foreign banner never flashes while these graphs are still loading.
export function matchManagedCompanyGraph(
  companies: readonly ManageableCompany[],
  companyGraphs: readonly CompanyGraph[],
  activeKgID: string
): AppResponse | null {
  if (managedCompanyIdForKg(companies, activeKgID) === "") return null
  const g = companyGraphs.find((cg) => cg.kgID === activeKgID)
  return g ? companyGraphToApp(g) : null
}

// applyOptimisticCompanyShare returns the next shares array for a pending
// "Company access" role change, so the select reflects the choice immediately
// (before the POST resolves). "none" removes the company's grant; any other role
// upserts it (preserving the real id when one exists, else a temp id).
export function applyOptimisticCompanyShare(
  shares: readonly GraphShare[],
  companyId: string,
  role: string,
  tempId: string
): GraphShare[] {
  const others = shares.filter(
    (s) => !(s.subjectType === "company" && s.subjectId === companyId)
  )
  if (role === "none") return others
  const existing = shares.find(
    (s) => s.subjectType === "company" && s.subjectId === companyId
  )
  return [
    ...others,
    {
      id: existing?.id || tempId,
      subjectType: "company",
      subjectId: companyId,
      role,
    },
  ]
}
