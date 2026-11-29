import { queryData } from "@/lib/queryData"
import { type Accessor, createMemo, deep } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { CompanyMember } from "@/api/companies"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useCompanyMembers } from "@/hooks/useCompanies"
import { createQueryProjection } from "@/lib/createQueryProjection"
import {
  buildSenderResolver,
  findOwningCompanyId,
  type SenderResolver,
} from "@/lib/senderTags"

export type { SenderResolver } from "@/lib/senderTags"

// useSenderTagResolver — group-chat author attribution for the chat feed.
//
// Returns a resolver `(authorUID) => SenderIdentity | null` that the feed calls
// per USER row. It yields an identity ONLY when all of these hold:
//   - the active graph is a SHARED (company) feed — main memory and the user's
//     own dedicated graphs are single-author, no tags there;
//   - the row has an authorUID that differs from the signed-in uid (self rows
//     stay untagged; "" / missing = legacy row authored by the feed owner).
// Identity comes from the owning company's member roster (@handle preferred,
// then name/email); an unresolved uid still gets a deterministic colored-
// initials chip so attribution never silently disappears.
//
// This mounts alongside ChatFeed. Project query reads outside render tracking:
// even guarded cached reads can register the enclosing Suspense and detach the
// focused feed on a later refetch. Keep the existing loading/empty tag fallbacks.

export function useSenderTagResolver(): Accessor<SenderResolver> {
  const { user } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()

  // The active graph's accessible-list entry; null for main / while the list is
  // still loading (tags simply stay hidden until it resolves).
  const activeEntry = createQueryProjection<AccessibleKnowledgeGraph | null>(
    () => {
      const alias = activeGraphAlias()
      if (!alias || alias === "main") return null
      if (
        accessible.isPending ||
        accessible.isLoading ||
        accessible.status !== "success"
      )
        return null
      const list = queryData(accessible)?.knowledgeGraphs ?? []
      const entry = list.find((g) => g.alias === alias) ?? null
      return entry && !entry.isMain ? entry : null
    }
  )

  const owningCompanyId = createQueryProjection(() => {
    const entry = activeEntry()
    if (!entry) return ""
    if (
      companies.isPending ||
      companies.isLoading ||
      companies.status !== "success"
    )
      return ""
    return findOwningCompanyId(entry, queryData(companies)?.companies ?? [])
  })

  // Shared feed = a non-main graph the user didn't create themselves, or one a
  // company owns (covers the company owner viewing their own company graph).
  const sharedFeed = createMemo(() => {
    const entry = activeEntry()
    if (!entry) return false
    return !entry.owned || owningCompanyId() !== ""
  })

  // Roster of the owning company ("" disables the query via its enabled gate;
  // the hook has fallback: [] and its key/url follow companyId reactively).
  const members = useCompanyMembers(owningCompanyId)
  const membersByUid = createQueryProjection<
    ReadonlyMap<string, CompanyMember>
  >(() => {
    if (
      members.isPending ||
      members.isLoading ||
      members.status !== "success"
    ) {
      return new Map<string, CompanyMember>()
    }
    const map = new Map<string, CompanyMember>()
    for (const m of queryData(members)?.members ?? []) {
      if (m.userUid) map.set(m.userUid, deep(m))
    }
    return map
  })

  return createMemo(() =>
    buildSenderResolver({
      selfUid: user()?.uid ?? "",
      sharedFeed: sharedFeed(),
      membersByUid: membersByUid(),
    })
  )
}
