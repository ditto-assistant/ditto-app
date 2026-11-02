// Pure, side-effect-free helpers for the Settings → Graphs surface. Kept out of
// the .tsx (no Solid/query imports) so they can be unit-tested directly.

import type { AppResponse, GraphShare } from "@/api/appStore"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"

export function isProvisionedAppGraph(
  graph: AccessibleKnowledgeGraph
): boolean {
  return !graph.isMain && !graph.owned && !graph.companyID && graph.appID !== ""
}

export function accessibleGraphToApp(
  graph: AccessibleKnowledgeGraph
): AppResponse {
  return {
    appID: graph.appID,
    name: graph.name,
    slug: graph.graphSlug,
    enabled: true,
    archived: false,
    kind: "graph",
    parentAppID: "",
    createdAt: "",
  }
}

export function canManageAccessibleGraph(
  graph: AccessibleKnowledgeGraph,
  companies: readonly ManageableCompany[]
): boolean {
  if (!graph.appID) return false
  if (graph.mode === "personal") return graph.role === "owner"
  if (graph.mode !== "company" || !graph.companyID) return false
  return companies.some(
    (company) =>
      company.id === graph.companyID &&
      (company.role === "owner" || company.role === "admin")
  )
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

// The subset of a Company the manage decision needs.
export type ManageableCompany = {
  id: string
  role: string
}
