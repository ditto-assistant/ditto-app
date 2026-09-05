import type { Connection } from "@/api/connectors"
import { isSearchCardSession, type Session } from "@/api/sessions"

export type V2ChatContactKind = "ditto" | "agent" | "app"

export interface V2ChatContactConversation {
  id: string | null
  title: string
  status: string
  updatedAt: string
}

export interface V2ChatContact {
  id: string
  kind: V2ChatContactKind
  name: string
  subtitle: string
  provider?: string
  logoKey?: string
  resourceAgentId?: string
  status: string
  updatedAt: string
  conversations: V2ChatContactConversation[]
}

const timestamp = (value: string): number => Date.parse(value) || 0

const newestFirst = (
  left: V2ChatContactConversation,
  right: V2ChatContactConversation
): number => timestamp(right.updatedAt) - timestamp(left.updatedAt)

const toConversation = (session: Session): V2ChatContactConversation => ({
  id: session.id,
  title: session.title || "Untitled chat",
  status: session.status,
  updatedAt: session.updatedAt,
})

const connectionForSession = (
  connections: readonly Connection[],
  session: Session
): Connection | undefined => {
  const provider = session.metadata?.provider?.trim().toLowerCase()
  const candidates = connections.filter(
    (connection) => connection.provider.trim().toLowerCase() === provider
  )
  const id = session.metadata?.connectionId || session.metadata?.connectionID
  if (id) return candidates.find((connection) => connection.id === id)
  const agentId = session.metadata?.agentId || session.metadata?.agentUserID
  if (agentId)
    return candidates.find((connection) => connection.agentId === agentId)
  return candidates.length === 1 ? candidates[0] : undefined
}

const latestValue = (conversations: V2ChatContactConversation[]): string =>
  conversations.reduce(
    (latest, conversation) =>
      timestamp(conversation.updatedAt) > timestamp(latest)
        ? conversation.updatedAt
        : latest,
    ""
  )

const countLabel = (count: number): string =>
  `${count} ${count === 1 ? "chat" : "chats"}`

const appContactName = (
  provider: string,
  connection: Connection | undefined,
  session: Session
): string => {
  // Google Messages identifies a paired web device with an opaque phone-like
  // value. That value is useful for transport routing, but it is not an account
  // name and made the RCS app look like an unknown number in the v2 sidebar.
  if (provider === "googlemessages") return "Google Messages"

  return (
    connection?.displayName ||
    session.metadata?.connector ||
    provider.charAt(0).toUpperCase() + provider.slice(1)
  )
}

/**
 * Projects a mixed session feed into the identities that own those chats.
 * Individual conversations intentionally stay one level down in contact
 * detail, so the sidebar never mixes people/apps with threads.
 */
export function buildV2ChatContacts(
  sessions: readonly Session[],
  connections: readonly Connection[] = []
): V2ChatContact[] {
  const visibleSessions = sessions.filter(
    (session) => session.id !== "main" && !isSearchCardSession(session)
  )
  const ordinary = visibleSessions
    .filter((session) => session.type !== "external")
    .map(toConversation)
    .sort(newestFirst)
  const now = ordinary[0]?.updatedAt ?? ""
  const contacts: V2ChatContact[] = [
    {
      id: "ditto:main",
      kind: "ditto",
      name: "Main Ditto",
      subtitle: countLabel(ordinary.length),
      resourceAgentId: "main",
      status: "Available",
      updatedAt: now,
      conversations: [
        {
          id: null,
          title: "Start a new chat",
          status: "Available",
          updatedAt: now,
        },
        ...ordinary,
      ],
    },
  ]

  const providerGroups = new Map<string, Session[]>()
  const agentGroups = new Map<string, Session[]>()

  for (const session of visibleSessions) {
    if (session.type !== "external") continue
    const provider = session.metadata?.provider?.trim()
    if (provider) {
      const connection = connectionForSession(connections, session)
      const identity =
        connection?.id ||
        session.metadata?.connectionId ||
        session.metadata?.connectionID ||
        session.metadata?.agentId ||
        session.metadata?.agentUserID
      const key = identity
        ? `${provider.toLowerCase()}:${identity}`
        : `${provider.toLowerCase()}:unlinked`
      providerGroups.set(key, [...(providerGroups.get(key) ?? []), session])
      continue
    }

    const stableAgentId =
      session.metadata?.agentId?.trim() ||
      session.metadata?.agentUserID?.trim() ||
      session.metadata?.source?.trim() ||
      session.id
    const key = stableAgentId.toLowerCase()
    agentGroups.set(key, [...(agentGroups.get(key) ?? []), session])
  }

  for (const [groupKey, groupedSessions] of providerGroups) {
    const conversations = groupedSessions.map(toConversation).sort(newestFirst)
    const latest = groupedSessions.reduce((current, session) =>
      timestamp(session.updatedAt) > timestamp(current.updatedAt)
        ? session
        : current
    )
    const provider = latest.metadata!.provider!.trim().toLowerCase()
    const connection = connectionForSession(connections, latest)
    contacts.push({
      id: `app:${groupKey}`,
      kind: "app",
      name: appContactName(provider, connection, latest),
      subtitle: countLabel(conversations.length),
      provider,
      logoKey: connection?.logoKey || latest.metadata?.logoKey || provider,
      resourceAgentId: connection?.agentId || undefined,
      status: connection?.status || latest.status || "Connected",
      updatedAt: latestValue(conversations),
      conversations,
    })
  }

  for (const [agentKey, groupedSessions] of agentGroups) {
    const conversations = groupedSessions.map(toConversation).sort(newestFirst)
    const latest = groupedSessions.reduce((current, session) =>
      timestamp(session.updatedAt) > timestamp(current.updatedAt)
        ? session
        : current
    )
    const resourceAgentId =
      latest.metadata?.agentId?.trim() ||
      latest.metadata?.agentUserID?.trim() ||
      undefined
    contacts.push({
      id: `agent:${agentKey}`,
      kind: "agent",
      name:
        latest.metadata?.source?.trim() || latest.title || "Connected agent",
      subtitle: countLabel(conversations.length),
      resourceAgentId,
      status: latest.status || "Connected",
      updatedAt: latestValue(conversations),
      conversations,
    })
  }

  return [
    contacts[0],
    ...contacts
      .slice(1)
      .sort(
        (left, right) => timestamp(right.updatedAt) - timestamp(left.updatedAt)
      ),
  ]
}
