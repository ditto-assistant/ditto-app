import type { AccessibleKnowledgeGraph } from "@/api/accessibleKnowledgeGraphs"
import type { Company, CompanyMember } from "@/api/companies"
import type { SenderIdentity } from "@/components/chat-message/SenderTag"

// Pure group-chat sender-attribution logic (no hooks/queries — unit-testable).
// The reactive wiring lives in useSenderTagResolver.

export type SenderResolver = (
  authorUID: string | undefined
) => SenderIdentity | null

const NO_SENDER: SenderResolver = () => null

/** Best-effort owning company of a non-main graph: exact mainKgID match first,
 *  else (for a graph the user doesn't own) their single real company. A wrong
 *  guess is harmless — the roster lookup misses and we fall back to initials. */
export function findOwningCompanyId(
  entry: Pick<AccessibleKnowledgeGraph, "kgID" | "isMain" | "owned"> | null,
  companies: Company[]
): string {
  if (!entry || entry.isMain) return ""
  const byKg = companies.find((c) => c.mainKgID && c.mainKgID === entry.kgID)
  if (byKg) return byKg.id
  if (entry.owned) return ""
  return companies.find((c) => c.kind === "company")?.id ?? ""
}

/** Resolver core: null unless the feed is shared AND the author is another
 *  member; unresolved uids still get a colored-initials identity. */
export function buildSenderResolver(args: {
  selfUid: string
  sharedFeed: boolean
  membersByUid: ReadonlyMap<string, CompanyMember>
}): SenderResolver {
  const { selfUid, sharedFeed, membersByUid } = args
  if (!sharedFeed) return NO_SENDER
  return (authorUID) => {
    if (!authorUID || authorUID === selfUid) return null
    const member = membersByUid.get(authorUID)
    const label = member
      ? member.handle
        ? `@${member.handle}`
        : member.name || member.email
      : ""
    if (!label) return { uid: authorUID, label: "", resolved: false }
    return { uid: authorUID, label, resolved: true }
  }
}
