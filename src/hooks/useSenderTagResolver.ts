import { queryData } from "@/lib/queryData"
import { type Accessor, createMemo, deep } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import { getSharedAgentForThread } from "@/api/agentShares"
import type { CompanyMember } from "@/api/companies"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAgentParticipants } from "@/hooks/useAgentShares"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useCompanyMembers } from "@/hooks/useCompanies"
import { useThreads } from "@/hooks/useThreads"
import { createQueryProjection } from "@/lib/createQueryProjection"
import {
  buildSenderResolver,
  findOwningCompanyId,
  type SenderResolver,
} from "@/lib/senderTags"

export type { SenderResolver } from "@/lib/senderTags"

export function useSenderTagResolver(): Accessor<SenderResolver> {
  const { user } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()
  const threads = useThreads()

  // The active graph's accessible-list entry; null for main / while the list is
  // still loading (tags simply stay hidden until it resolves).
  const activeEntry = createQueryProjection<AccessibleKnowledgeGraph | null>(
    () => {
      const alias = activeGraphAlias()
      if (!alias || alias === "main") return null
      if (
        accessible.isPending ||
        (accessible.status !== "success" && !accessible.isRefetchError)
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
      (companies.status !== "success" && !companies.isRefetchError)
    )
      return ""
    return findOwningCompanyId(entry, queryData(companies)?.companies ?? [])
  })

  // Shared personal agent detection: only active when the route is on the
  // personal graph ("main" / empty alias), never while a company/shared graph
  // is still resolving its accessible-graphs entry.
  const isPersonalGraph = createMemo(() => {
    const alias = activeGraphAlias()
    return !alias || alias === "main"
  })
  const activeThreadId = () => threads.activeThreadId() ?? ""
  const activeSharedAgent = createMemo(() => {
    if (!isPersonalGraph()) return undefined
    return getSharedAgentForThread(activeThreadId())
  })
  const personalAgentId = createMemo(() => {
    if (!isPersonalGraph()) return ""
    const shared = activeSharedAgent()
    if (shared) return shared.id
    const tid = activeThreadId()
    if (!tid || tid === "main") return ""
    const session = threads.sessions?.().find((s) => s.id === tid)
    const owningAgentId = session?.agentId?.trim() ?? ""
    if (!owningAgentId || owningAgentId === "main") return ""
    return owningAgentId
  })
  const personalAgentOwner = createMemo(
    () => activeSharedAgent()?.ownerUid ?? ""
  )
  const agentParticipants = useAgentParticipants(
    personalAgentId,
    personalAgentOwner,
    () => isPersonalGraph() && !!personalAgentId() && !!user()?.uid
  )

  // Shared feed = a non-main shared/company graph OR a shared personal agent
  // (either opened from "Shared with me" or owned with >1 participants).
  const sharedFeed = createMemo(() => {
    const entry = activeEntry()
    if (entry) {
      return !entry.owned || owningCompanyId() !== ""
    }
    if (activeSharedAgent()) return true
    return agentParticipants.participants().length > 1
  })

  // Roster of the owning company ("" disables the query via its enabled gate;
  // the hook has fallback: [] and its key/url follow companyId reactively).
  const members = useCompanyMembers(owningCompanyId)
  const membersByUid = createQueryProjection<
    ReadonlyMap<string, CompanyMember>
  >(() => {
    const map = new Map<string, CompanyMember>()
    if (
      !members.isPending &&
      (members.status === "success" || members.isRefetchError)
    ) {
      for (const m of queryData(members)?.members ?? []) {
        if (m.userUid) map.set(m.userUid, deep(m))
      }
    }
    for (const p of agentParticipants.participants()) {
      if (p.uid && !map.has(p.uid)) {
        map.set(p.uid, {
          id: p.uid,
          userUid: p.uid,
          handle: p.handle,
          name: p.name,
          email: "",
          role: p.isOwner ? "owner" : "member",
          status: "active",
          createdAt: "",
        })
      }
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
