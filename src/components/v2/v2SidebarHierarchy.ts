import { withoutDittoCode } from "./dittoCodeFilter"
import type { AgentConnection, ChatAgent } from "@/api/chatAgents"
import type { Connection } from "@/api/connectors"
import {
  isInferenceSession,
  isSearchCardSession,
  type Session,
} from "@/api/sessions"
import { sessionAgentId } from "@/components/threads/agentFolders"
import { resolveMainAgentIdentity } from "@/lib/mainAgentIdentity"
import { disambiguateConnectorTitles } from "@/lib/connectorThreadTitles"
import {
  isChatSidebarConnectorProvider,
  normalizeChatSidebarProvider,
} from "@/lib/chatSidebarProviders"
import {
  buildV2ChatContacts,
  type ThreadActivityLookup,
  type V2ChatContact,
  type V2ChatContactConversation,
} from "./v2ChatContacts"

export interface V2SidebarHierarchy {
  main: V2ChatContact
  agentGroups: V2ChatContact[]
  connectionGroups: V2ChatContact[]
  flatThreads: V2ChatContactConversation[]
}

const time = (value: string): number => Date.parse(value) || 0
const iso = (value: Date | string | null | undefined): string => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? date.toISOString() : ""
}
const active = (status: string): boolean =>
  !["archived", "deleted"].includes(status)
const newest = <T extends { id: string | null; updatedAt: string }>(
  a: T,
  b: T
): number =>
  time(b.updatedAt) - time(a.updatedAt) ||
  (a.id ?? "").localeCompare(b.id ?? "")
const latest = (rows: readonly V2ChatContactConversation[]): string =>
  rows.reduce(
    (result, row) =>
      time(row.updatedAt) > time(result) ? row.updatedAt : result,
    ""
  )
const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : ""
const liveLink = (link: AgentConnection, now: number): boolean =>
  !link.revokedAt && (!link.expiresAt || time(iso(link.expiresAt)) > now)
const providerLabel = (provider: string): string =>
  ({
    googlemessages: "Google Messages",
    whatsapp: "WhatsApp",
    groupme: "GroupMe",
    telegram: "Telegram",
    slack: "Slack",
    discord: "Discord",
    messenger: "Messenger",
    signal: "Signal",
  })[provider] ||
  provider.replace(
    /(^|[-_\s]+)(\w)/g,
    (_, gap: string, letter: string) =>
      `${gap ? " " : ""}${letter.toUpperCase()}`
  )
const linkLabel = (kind: string): string =>
  kind === "cli" ? "CLI" : kind === "inference_endpoint" ? "Router" : "MCP"

/**
 * V2's projection of the server's agents and shared source links. It does not
 * mutate sessions, synthesize new thread identities, or alter V1's grouping.
 * Missing lanes get a navigable main-thread placeholder with the real id.
 */
export function buildV2SidebarHierarchy(
  sessions: readonly Session[],
  connections: readonly Connection[] = [],
  activityAt?: ThreadActivityLookup,
  chatAgents: readonly ChatAgent[] = [],
  kgID?: string,
  providerCounts: readonly { provider: string; total: number }[] = []
): V2SidebarHierarchy {
  // Ditto Code tasks and their endpoint live in Code, not in Chats.
  const filtered = withoutDittoCode(sessions, chatAgents)
  sessions = filtered.sessions
  chatAgents = filtered.agents
  const mainIdentity = resolveMainAgentIdentity(kgID, chatAgents, sessions)
  const mainAgentID = mainIdentity.agentId
  const now = Date.now()
  const byID = new Map<string, Session>()
  for (const session of sessions) {
    if (isSearchCardSession(session) || !active(session.status)) continue
    const existing = byID.get(session.id)
    if (!existing || time(session.updatedAt) > time(existing.updatedAt))
      byID.set(session.id, session)
  }
  const visible = [...byID.values()]
  const connectorSessions = visible.filter(
    (row) =>
      row.type === "external" &&
      row.metadata?.provider &&
      !isInferenceSession(row)
  )
  const connectorIDs = new Set(connectorSessions.map((row) => row.id))
  const connectorTitles = disambiguateConnectorTitles(connectorSessions)
  const conversation = (row: Session): V2ChatContactConversation => ({
    id: row.id,
    title: connectorTitles.get(row.id) || row.title || "Untitled chat",
    status: row.status,
    pinned: row.pinned,
    updatedAt: activityAt?.(row.id) || row.updatedAt,
  })
  const agents = new Map(
    chatAgents
      .filter((agent) => active(agent.status))
      .map((agent) => [agent.id, agent])
  )
  // Older servers may return an external thread before its agent projection.
  // Only explicit agent identity earns a fallback group; free-form source names
  // are display context, never identifiers that could merge unrelated agents.
  for (const row of visible) {
    if (row.type !== "external" || connectorIDs.has(row.id)) continue
    const agentID =
      row.agentId ||
      row.metadata?.agentId ||
      row.metadata?.agentUserID ||
      row.metadata?.inference?.parentThreadId
    if (
      !agentID ||
      agents.has(agentID) ||
      chatAgents.some((agent) => agent.id === agentID)
    )
      continue
    agents.set(agentID, {
      id: agentID,
      kind: "chat",
      name:
        row.metadata?.source ||
        (row.id === agentID ? row.title : "Connected agent"),
      mainThreadId: agentID,
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 0,
      lastActivityAt: null,
      metadata: {},
      connections: [],
    })
  }
  // Connection inventory is account-wide, while agents and sessions belong to
  // the selected Space. Only verified identities or live links may bring an
  // account connection (and its resource owner) into that Space.
  const scopedConnectionRefs = new Set(
    [...agents.values()].flatMap((agent) =>
      agent.connections
        .filter((link) => link.kind === "connector" && liveLink(link, now))
        .map((link) => link.refId || link.id)
    )
  )
  const scopedConnections = kgID
    ? connections.filter(
        (connection) =>
          agents.has(connection.agentId || "") ||
          scopedConnectionRefs.has(connection.id)
      )
    : connections
  const rowsByAgent = new Map<string, Session[]>()
  for (const row of visible) {
    if (connectorIDs.has(row.id)) continue
    const assigned =
      row.agentId ||
      row.metadata?.agentId ||
      row.metadata?.agentUserID ||
      sessionAgentId(row)
    // Honor a separately named mainThreadId even on a partially hydrated row.
    const mainOwner = [...agents.values()].find(
      (agent) => (agent.mainThreadId || agent.id) === row.id
    )
    const explicit = agents.get(assigned) || mainOwner
    if (explicit?.kind === "connector") continue
    // Archived identities should not reappear as ordinary Main conversations.
    if (
      !explicit &&
      chatAgents.some((agent) => agent.id === assigned && !active(agent.status))
    )
      continue
    const agentID = explicit?.id || mainAgentID
    rowsByAgent.set(agentID, [...(rowsByAgent.get(agentID) || []), row])
  }
  const makeAgent = (agentID: string, agent?: ChatAgent): V2ChatContact => {
    const main = agentID === mainAgentID
    const mainThreadId = main
      ? mainIdentity.mainThreadId
      : agent?.mainThreadId || agentID
    const rows = rowsByAgent.get(agentID) || []
    const mainRow = byID.get(mainThreadId)
    const children = rows
      .filter((row) => row.id !== mainThreadId)
      .map(conversation)
      .sort(newest)
    const mainConversation = mainRow
      ? conversation(mainRow)
      : {
          id: mainThreadId,
          title: "Main thread",
          status: agent?.status || "active",
          updatedAt: iso(agent?.lastActivityAt || agent?.updatedAt),
        }
    const conversations = [mainConversation, ...children]
    return {
      id: main ? "ditto:main" : `agent:${agentID}`,
      kind: main ? "ditto" : "agent",
      name: main ? mainIdentity.name : agent?.name || "Agent",
      subtitle: "",
      agentId: agentID,
      resourceAgentId: agentID,
      mainThreadId,
      folderKey: `agent:${agentID}`,
      status: agent?.status || mainRow?.status || "active",
      updatedAt: iso(agent?.lastActivityAt) || latest(conversations),
      pinned: agent?.pinned || mainRow?.pinned || false,
      threadCount: agent?.threadCount ?? conversations.length,
      connections: (agent?.connections || []).filter((link) =>
        liveLink(link, now)
      ),
      conversations,
      threads: children,
    }
  }
  const main = makeAgent(mainAgentID, agents.get(mainAgentID))
  const agentGroups = [...agents.values()]
    .filter((agent) => agent.id !== mainAgentID && agent.kind !== "connector")
    .map((agent) => makeAgent(agent.id, agent))
    .sort(newest)
  const contactByAgent = new Map(
    [main, ...agentGroups].map((contact) => [contact.agentId!, contact])
  )
  // Retain the established provider/router identity and scope rules. The old
  // consolidated external contact is deliberately not part of this projection.
  const connectionGroups = buildV2ChatContacts(
    visible,
    scopedConnections,
    activityAt
  ).filter((contact) => contact.kind === "app" || contact.kind === "router")
  for (const contact of connectionGroups) {
    contact.conversations = contact.conversations.map((row) =>
      byID.has(row.id || "") ? conversation(byID.get(row.id!)!) : row
    )
    contact.threads = contact.conversations
    contact.folderKey = contact.provider || contact.id
    contact.connections = []
    contact.linkedAgentIds = []
    if (contact.kind === "router") {
      contact.connectionKind = "inference_endpoint"
      contact.connectionRefId = contact.routerId
    }
  }
  // Legacy Router rows predate endpointId metadata. Only a unique, live link
  // on that exact server agent can reconcile their fallback identity. A slug
  // or an agent with several profiles cannot establish which endpoint owns it.
  for (const legacy of [...connectionGroups]) {
    const legacyID = legacy.routerId
    if (!legacyID || !/^external:inference-[0-9a-f]{12}$/.test(legacyID))
      continue
    if (
      legacy.conversations.some((row) =>
        text(byID.get(row.id || "")?.metadata?.inference?.endpointId)
      )
    )
      continue
    const refs = new Set(
      (agents.get(legacyID)?.connections || [])
        .filter(
          (link) =>
            link.kind === "inference_endpoint" &&
            link.agentId === legacyID &&
            link.refId &&
            liveLink(link, now)
        )
        .map((link) => link.refId!)
    )
    if (refs.size !== 1) continue
    const ref = [...refs][0]
    const canonical = connectionGroups.find(
      (contact) =>
        contact !== legacy &&
        contact.connectionKind === "inference_endpoint" &&
        contact.connectionRefId === ref
    )
    if (canonical) {
      canonical.conversations = [
        ...new Map(
          [...legacy.conversations, ...canonical.conversations].map((row) => [
            row.id,
            row,
          ])
        ).values(),
      ]
      connectionGroups.splice(connectionGroups.indexOf(legacy), 1)
    } else {
      legacy.id = `router:${ref}`
      legacy.routerId = ref
      legacy.connectionRefId = ref
      legacy.folderKey = legacy.id
    }
  }
  const providerGroup = (provider: string, logoKey = ""): V2ChatContact => {
    let group = connectionGroups.find(
      (contact) => contact.provider === provider
    )
    if (!group) {
      group = {
        id: `app:${provider}`,
        kind: "app",
        name: providerLabel(provider),
        subtitle: "",
        provider,
        logoKey: logoKey || provider,
        folderKey: provider,
        status: "Connected",
        updatedAt: "",
        conversations: [],
        threads: [],
        connections: [],
        linkedAgentIds: [],
      }
      connectionGroups.push(group)
    }
    return group
  }
  for (const connection of scopedConnections) {
    if (!["active", "error"].includes(connection.status)) continue
    const provider = connection.provider.trim().toLowerCase()
    if (!provider) continue
    const group = providerGroup(provider, connection.logoKey)
    group.status =
      connection.status === "error" || group.status === "error"
        ? "error"
        : "active"
  }
  // Recent conversations are paged independently of provider totals. Keep a
  // provider visible even when all of its threads are beyond the first page
  // and its connection/agent directory has not loaded yet. These counts are
  // already scoped by the sidebar API to the selected Space.
  for (const count of providerCounts) {
    const provider = normalizeChatSidebarProvider(count.provider)
    if (count.total > 0 && isChatSidebarConnectorProvider(provider))
      providerGroup(provider)
  }
  for (const agent of agents.values()) {
    for (const link of agent.connections.filter((value) =>
      liveLink(value, now)
    )) {
      const ref = link.refId || link.id
      let group: V2ChatContact | undefined
      if (link.kind === "connector") {
        const backing = scopedConnections.find(
          (connection) => connection.id === ref
        )
        const provider = text(
          link.metadata?.provider ||
            backing?.provider ||
            agent.metadata.provider
        ).toLowerCase()
        if (provider)
          group = providerGroup(
            provider,
            text(link.metadata?.logoKey || backing?.logoKey)
          )
      }
      group ||= connectionGroups.find(
        (contact) =>
          contact.connectionKind === link.kind &&
          contact.connectionRefId === ref
      )
      if (!group) {
        group = {
          id:
            link.kind === "inference_endpoint"
              ? `router:${ref}`
              : `connection:${link.kind}:${ref}`,
          kind: link.kind === "inference_endpoint" ? "router" : "connection",
          name: link.name || linkLabel(link.kind),
          subtitle: "",
          status: "Connected",
          updatedAt: "",
          connectionKind: link.kind,
          connectionRefId: ref,
          routerId: link.kind === "inference_endpoint" ? ref : undefined,
          logoKey: text(link.metadata?.logoKey),
          conversations: [],
          threads: [],
          connections: [],
          linkedAgentIds: [],
        }
        group.folderKey = group.id
        connectionGroups.push(group)
      }
      if (!group.connections!.some((existing) => existing.id === link.id))
        group.connections!.push(link)
      if (!group.linkedAgentIds!.includes(agent.id))
        group.linkedAgentIds!.push(agent.id)
      if (link.name && group.kind !== "app") group.name = link.name
      const linkedContact = contactByAgent.get(agent.id)
      if (group.kind === "connection" && linkedContact) {
        const mainThread = linkedContact.conversations[0]
        if (!group.conversations.some((row) => row.id === mainThread.id)) {
          group.conversations.push({
            ...mainThread,
            detail: linkedContact.name,
          })
        }
      }
      const activity = iso(link.lastUsedAt)
      if (time(activity) > time(group.updatedAt)) group.updatedAt = activity
    }
  }
  for (const group of connectionGroups) {
    if (group.kind === "app") {
      const providerAgentIDs = new Set(
        scopedConnections
          .filter(
            (connection) =>
              connection.provider.trim().toLowerCase() === group.provider
          )
          .map((connection) => connection.agentId)
          .filter(Boolean)
      )
      if (providerAgentIDs.size > 0)
        group.resourceAgentId =
          providerAgentIDs.size === 1 ? [...providerAgentIDs][0] : undefined
    } else if (group.connections?.length) {
      const writerIDs = new Set(
        group.connections
          .filter((link) => link.isWriteOwner)
          .map((link) => link.agentId)
      )
      const linkedIDs = group.linkedAgentIds || []
      const destination =
        writerIDs.size === 1
          ? [...writerIDs][0]
          : linkedIDs.length === 1
            ? linkedIDs[0]
            : undefined
      const contact = destination ? contactByAgent.get(destination) : undefined
      group.agentId = contact?.agentId
      group.mainThreadId = contact?.mainThreadId
      group.resourceAgentId = contact?.agentId
    }
    group.threads = group.conversations
    group.updatedAt =
      time(group.updatedAt) > time(latest(group.conversations))
        ? group.updatedAt
        : latest(group.conversations)
    group.linkedAgentIds?.sort()
  }
  connectionGroups.sort(newest)
  const flat = new Map<string, V2ChatContactConversation>()
  // Agent ownership supplies source context; shared connection membership must
  // never duplicate the same thread or replace its owning agent in Recents.
  for (const contact of [main, ...agentGroups, ...connectionGroups]) {
    for (const row of contact.conversations) {
      if (!row.id || flat.has(row.id)) continue
      const session = byID.get(row.id)
      const orphanSource =
        contact.kind === "ditto" && session?.type === "external"
          ? session.metadata?.source
          : ""
      flat.set(row.id, {
        ...row,
        sourceContactId: contact.id,
        detail:
          orphanSource ||
          `${contact.name}${row.id === contact.mainThreadId && (contact.kind === "agent" || contact.kind === "ditto") ? " · Main thread" : ""}`,
      })
    }
  }
  return {
    main,
    agentGroups,
    connectionGroups,
    flatThreads: [...flat.values()].sort(newest),
  }
}
