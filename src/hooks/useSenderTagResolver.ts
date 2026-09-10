import { type Accessor, createMemo } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { CompanyMember } from "@/api/companies"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useCompanyMembers } from "@/hooks/useCompanies"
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
// HOT PATH DOCTRINE: this mounts alongside ChatFeed, so every query .data read
// below is guarded with isLoading||isPending (the #1845 suspense class) and the
// underlying hooks all carry fallbacks. While anything is still loading the
// resolver simply returns null (no tags yet) — never a suspended render.

export function useSenderTagResolver(): Accessor<SenderResolver> {
  const { user } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()

  // The active graph's accessible-list entry; null for main / while the list is
  // still loading (tags simply stay hidden until it resolves).
  const activeEntry = createMemo<AccessibleKnowledgeGraph | null>(() => {
    const alias = activeGraphAlias()
    if (!alias || alias === "main") return null
    if (
      accessible.isLoading ||
      accessible.isPending ||
      accessible.status !== "success"
    )
      return null
    const list = accessible.data?.knowledgeGraphs ?? []
    const entry = list.find((g) => g.alias === alias) ?? null
    return entry && !entry.isMain ? entry : null
  })

  const owningCompanyId = createMemo(() => {
    const entry = activeEntry()
    if (!entry) return ""
    if (
      companies.isLoading ||
      companies.isPending ||
      companies.status !== "success"
    )
      return ""
    return findOwningCompanyId(entry, companies.data?.companies ?? [])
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
  const membersByUid = createMemo<ReadonlyMap<string, CompanyMember>>(() => {
    if (
      members.isLoading ||
      members.isPending ||
      members.status !== "success"
    ) {
      return new Map<string, CompanyMember>()
    }
    const map = new Map<string, CompanyMember>()
    for (const m of members.data?.members ?? []) {
      if (m.userUid) map.set(m.userUid, m)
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
