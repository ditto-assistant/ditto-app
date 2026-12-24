import { type Accessor, createMemo, deep } from "solid-js"
import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company, CompanyMember } from "@/api/companies"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useAuth } from "@/hooks/useAuth"
import { useCompanies, useCompanyMembers } from "@/hooks/useCompanies"
import { mentionTokenSlug } from "@/lib/contextMentions"
import { createQueryProjection } from "@/lib/createQueryProjection"
import { queryData } from "@/lib/queryData"

export interface MentionablePerson {
  uid: string
  handle: string
  displayName: string
  detail: string
}

/**
 * Resolves the owning company ID for a mention roster strictly by exact
 * `mainKgID` match — never guessing from a user's unrelated sole company.
 */
export function findExactOwningCompanyId(
  entry: Pick<AccessibleKnowledgeGraph, "kgID" | "isMain"> | null,
  companies: readonly Pick<Company, "id" | "mainKgID">[]
): string {
  if (!entry || entry.isMain || !entry.kgID) return ""
  return (
    companies.find(
      (company) => Boolean(company.mainKgID) && company.mainKgID === entry.kgID
    )?.id ?? ""
  )
}

/**
 * Normalizes a company member into a mentionable person whose composer handle
 * matches the serialized `@user:<slug>--<uid>` display label before and after send.
 */
export function toMentionablePerson(
  m: Pick<CompanyMember, "userUid" | "handle" | "name" | "email" | "role">,
  selfUid: string
): MentionablePerson | null {
  if (!m.userUid || m.userUid === selfUid) return null
  const username = m.handle?.trim().replace(/^@/, "") || ""
  const fullName = m.name?.trim() || ""
  const emailLocal = m.email?.split("@")[0]?.trim() || ""
  const normalizedHandle = mentionTokenSlug(username || fullName || emailLocal)
  if (!normalizedHandle) return null
  return {
    uid: m.userUid,
    handle: `@${normalizedHandle}`,
    displayName: fullName || `@${normalizedHandle}`,
    detail: m.role || m.email || "",
  }
}

/**
 * Human participants addressable via `@` in the current shared/company space.
 * Projects all Solid Query reads outside render tracking so always-mounted
 * composer chrome never registers an enclosing Suspense boundary.
 */
export function useMentionableParticipants(
  enabled: Accessor<boolean>
): Accessor<MentionablePerson[]> {
  const { user } = useAuth()
  const accessible = useAccessibleKnowledgeGraphs()
  const companies = useCompanies()

  const activeEntry = createQueryProjection<AccessibleKnowledgeGraph | null>(
    () => {
      if (!enabled()) return null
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
    if (!enabled()) return ""
    const entry = activeEntry()
    if (!entry) return ""
    if (
      companies.isPending ||
      companies.isLoading ||
      companies.status !== "success"
    )
      return ""
    return findExactOwningCompanyId(
      entry,
      queryData(companies)?.companies ?? []
    )
  })

  const members = useCompanyMembers(owningCompanyId)
  const projectedMembers = createQueryProjection<CompanyMember[]>(() => {
    if (!enabled() || !owningCompanyId()) return []
    if (members.isPending || members.isLoading || members.status !== "success")
      return []
    return (queryData(members)?.members ?? []).map((m) => deep(m))
  })

  return createMemo(() => {
    if (!enabled()) return []
    const selfUid = user()?.uid ?? ""
    if (!selfUid) return []
    const out: MentionablePerson[] = []
    for (const m of projectedMembers()) {
      const person = toMentionablePerson(m, selfUid)
      if (person) out.push(person)
    }
    return out
  })
}
