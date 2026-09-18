import type { Session } from "@/api/sessions"
import { sessionAgentId } from "@/components/threads/agentFolders"
import type { V2ChatContact } from "./v2ChatContacts"

/** A drawer action, not a second source of conversation selection. */
export interface MobileChatNavigationRequest {
  kind: "owner" | "search"
  userId: string | undefined
  kgID: string | undefined
  threadId: string | null
  pendingAgentId: string | null
}

export function mobileChatNavigationScope(
  userId: string | undefined,
  kgID: string | undefined
): string {
  return JSON.stringify([userId ?? null, kgID ?? null])
}

/** Resolve only from the current scope's directory/selected-thread metadata. */
export function mobileChatOwner(
  request: MobileChatNavigationRequest,
  contacts: readonly V2ChatContact[],
  sessions: readonly Session[]
): V2ChatContact | undefined {
  const agentId = request.pendingAgentId
  if (agentId) {
    return contacts.find(
      (contact) =>
        (agentId === "main" && contact.kind === "ditto") ||
        contact.agentId === agentId ||
        contact.resourceAgentId === agentId
    )
  }
  if (!request.threadId || request.threadId === "main") {
    return contacts.find((contact) => contact.kind === "ditto")
  }
  // Exact membership wins, particularly for connectors with provider-scoped
  // lanes. Never guess Main when cold metadata has not resolved the owner yet.
  const member = contacts.find((contact) =>
    contact.conversations.some((chat) => chat.id === request.threadId)
  )
  if (member) return member
  const session = sessions.find((row) => row.id === request.threadId)
  if (!session) return undefined
  if (session.type === "external" && session.metadata?.provider) {
    return contacts.find(
      (contact) =>
        contact.kind === "app" &&
        contact.provider?.trim().toLowerCase() ===
          session.metadata!.provider!.trim().toLowerCase()
    )
  }
  const owner = sessionAgentId(session)
  return contacts.find(
    (contact) => contact.agentId === owner || contact.resourceAgentId === owner
  )
}
