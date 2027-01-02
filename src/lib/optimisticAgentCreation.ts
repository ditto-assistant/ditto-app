import type { InfiniteData, QueryClient } from "@tanstack/solid-query"
import type { ChatAgent } from "@/api/chatAgents"
import type { ChatSidebarList } from "@/api/chatSidebar"
import type { Session } from "@/api/sessions"
import { sessionAgentId } from "@/components/threads/agentFolders"
import {
  discardDraft,
  type DraftScope,
  readLocalDraft,
  saveDraft,
} from "@/lib/composerDrafts"
import { createdSessionIdFor, creationRequestId } from "@/lib/optimisticAgentId"

export {
  createOptimisticAgentId,
  isOptimisticAgentId,
  OPTIMISTIC_AGENT_ID_PREFIX,
} from "@/lib/optimisticAgentId"

const CHAT_AGENTS_KEY = "chatAgents"
const MAX_RESOLVED_HISTORY = 50

const pendingCreations = new Map<string, Promise<Session>>()
const resolvedCreations = new Map<string, Session>()

export function registerOptimisticAgentCreation(
  optimisticId: string,
  promise: Promise<Session>
): void {
  let tracked!: Promise<Session>
  tracked = promise.then(
    (session) => {
      // TLA+ invClearedCreationNeverResurrects / invStalePromiseNeverDeletesNewerPending:
      // registerP1 -> clearCreation (or registerP2) -> resolveP1 must not
      // delete a newer pending entry or resurrect a cleared resolution.
      if (pendingCreations.get(optimisticId) !== tracked) {
        return session
      }
      pendingCreations.delete(optimisticId)
      resolvedCreations.set(optimisticId, session)
      if (resolvedCreations.size > MAX_RESOLVED_HISTORY) {
        const oldestKey = resolvedCreations.keys().next().value
        if (oldestKey !== undefined) resolvedCreations.delete(oldestKey)
      }
      return session
    },
    (error) => {
      if (pendingCreations.get(optimisticId) === tracked) {
        pendingCreations.delete(optimisticId)
      }
      throw error
    }
  )
  // Prevent unhandled rejection warnings when nobody is actively awaiting via
  // awaitOptimisticAgentCreation (the creator's own try/catch handles it).
  tracked.catch(() => undefined)
  pendingCreations.set(optimisticId, tracked)
}

export function isOptimisticAgentCreationPending(
  optimisticId: string
): boolean {
  return pendingCreations.has(optimisticId)
}

export function getResolvedOptimisticSession(
  optimisticId: string
): Session | undefined {
  return resolvedCreations.get(optimisticId)
}

export async function awaitOptimisticAgentCreation(
  optimisticId: string
): Promise<Session | null> {
  const resolved = resolvedCreations.get(optimisticId)
  if (resolved) return resolved
  const pending = pendingCreations.get(optimisticId)
  if (!pending) return null
  return await pending
}

export function clearOptimisticAgentCreation(optimisticId: string): void {
  pendingCreations.delete(optimisticId)
  resolvedCreations.delete(optimisticId)
}

export function buildOptimisticChatAgent(input: {
  optimisticId: string
  name: string
  kgId: string
  metadata?: Record<string, unknown>
}): ChatAgent {
  const now = new Date()
  return {
    id: input.optimisticId,
    kind: "chat",
    name: input.name,
    mainThreadId: input.optimisticId,
    kgId: input.kgId,
    status: "active",
    pinned: false,
    threadCount: 1,
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
    metadata: input.metadata ?? {},
    connections: [],
  }
}

export function buildOptimisticSession(
  agent: ChatAgent,
  metadata?: Record<string, unknown>
): Session {
  const iso = (agent.createdAt ?? new Date()).toISOString()
  return {
    id: agent.mainThreadId || agent.id,
    type: "chat",
    title: agent.name,
    status: "active",
    pinned: false,
    metadata: metadata ?? null,
    createdAt: iso,
    updatedAt: iso,
    lastActivityAt: iso,
    agentId: agent.id,
    threadKind: "main",
  }
}

export function chatAgentFromCreatedSession(
  session: Session,
  kgId: string,
  fallbackMetadata?: Record<string, unknown>
): ChatAgent {
  const parsedDate = (value: string | undefined): Date => {
    if (!value) return new Date()
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed
  }
  const createdAt = parsedDate(session.createdAt)
  const updatedAt = parsedDate(session.lastActivityAt || session.updatedAt)
  const agentId = sessionAgentId(session) || session.id
  const rawMetadata =
    session.metadata && typeof session.metadata === "object"
      ? (session.metadata as Record<string, unknown>)
      : {}
  return {
    id: agentId,
    kind: "chat",
    name: session.title || "",
    mainThreadId: session.id,
    kgId,
    status: session.status || "active",
    pinned: Boolean(session.pinned),
    threadCount: 1,
    lastActivityAt: updatedAt,
    createdAt,
    updatedAt,
    metadata: { ...(fallbackMetadata ?? {}), ...rawMetadata },
    connections: [],
  }
}

function insertAtUnpinnedHead(
  agents: readonly ChatAgent[],
  next: ChatAgent
): ChatAgent[] {
  const filtered = agents.filter((item) => item.id !== next.id)
  let insertAt = 0
  while (
    insertAt < filtered.length &&
    (filtered[insertAt]!.kind === "main" || filtered[insertAt]!.pinned)
  ) {
    insertAt += 1
  }
  return [...filtered.slice(0, insertAt), next, ...filtered.slice(insertAt)]
}

function isUnsearchedAgentDirectoryForScope(
  queryKey: readonly unknown[],
  kgID: string,
  uid: string
): boolean {
  return (
    queryKey[0] === "sessions" &&
    queryKey[1] === kgID &&
    queryKey[2] === uid &&
    queryKey[3] === "agent-directory" &&
    (queryKey[4] === "" || queryKey[4] === undefined)
  )
}

function isAnyAgentDirectoryForScope(
  queryKey: readonly unknown[],
  kgID: string,
  uid: string
): boolean {
  return (
    queryKey[0] === "sessions" &&
    queryKey[1] === kgID &&
    queryKey[2] === uid &&
    queryKey[3] === "agent-directory"
  )
}

function normalizeScopeKgID(kgID: string | undefined): string {
  return kgID ?? ""
}

export function insertOptimisticAgentInCache(
  queryClient: QueryClient,
  scope: { kgID: string | undefined; uid: string },
  agent: ChatAgent
): void {
  const kgID = normalizeScopeKgID(scope.kgID)
  const { uid } = scope
  if (!uid) return
  for (const query of queryClient.getQueryCache().findAll({
    predicate: (q) => isUnsearchedAgentDirectoryForScope(q.queryKey, kgID, uid),
  })) {
    const data = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(
      query.queryKey
    )
    if (!data?.pages?.length) continue
    const first = data.pages[0]!
    const alreadyPresent = data.pages.some((page) =>
      page.agents.some((item) => item.id === agent.id)
    )
    // TLA+ invNoDuplicateAgentIdsAcrossPages: serverPaginatesOptToPage1 ->
    // insertOptimistic left agent.id duplicated across page 0 and page 1+.
    const tailPages = data.pages.slice(1).map((page) => {
      const nextAgents = page.agents.filter((item) => item.id !== agent.id)
      return nextAgents.length === page.agents.length
        ? page
        : { ...page, agents: nextAgents }
    })
    const nextPages = [
      {
        ...first,
        agents: insertAtUnpinnedHead(first.agents, agent),
        ...(typeof first.agentsTotal === "number" && !alreadyPresent
          ? { agentsTotal: first.agentsTotal + 1 }
          : {}),
      },
      ...tailPages,
    ]
    queryClient.setQueryData<InfiniteData<ChatSidebarList>>(query.queryKey, {
      ...data,
      pages: nextPages,
    })
  }

  for (const query of queryClient
    .getQueryCache()
    .findAll({ queryKey: [CHAT_AGENTS_KEY] })) {
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== kgID) continue
    queryClient.setQueryData<{ agents: ChatAgent[] }>(query.queryKey, (old) =>
      old ? { ...old, agents: insertAtUnpinnedHead(old.agents, agent) } : old
    )
  }
}

export function replaceOptimisticAgentInCache(
  queryClient: QueryClient,
  scope: { kgID: string | undefined; uid: string },
  optimisticId: string,
  realAgent: ChatAgent
): void {
  const kgID = normalizeScopeKgID(scope.kgID)
  const { uid } = scope
  if (!uid) return
  for (const query of queryClient.getQueryCache().findAll({
    predicate: (q) => isAnyAgentDirectoryForScope(q.queryKey, kgID, uid),
  })) {
    const data = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(
      query.queryKey
    )
    if (!data?.pages?.length) continue
    const isUnsearched =
      query.queryKey[4] === "" || query.queryKey[4] === undefined
    let replaced = false
    let removedWithoutInsert = 0
    let hasRealElsewhere = data.pages.some((page) =>
      page.agents.some(
        (item) => item.id === realAgent.id && item.id !== optimisticId
      )
    )
    const pages = data.pages.map((page) => {
      const nextAgents: ChatAgent[] = []
      for (const item of page.agents) {
        if (item.id === optimisticId) {
          replaced = true
          if (!hasRealElsewhere) {
            nextAgents.push(realAgent)
            hasRealElsewhere = true
          } else {
            removedWithoutInsert += 1
          }
        } else {
          nextAgents.push(item)
        }
      }
      return { ...page, agents: nextAgents }
    })
    if (!replaced && !hasRealElsewhere && isUnsearched) {
      const first = pages[0]!
      pages[0] = {
        ...first,
        agents: insertAtUnpinnedHead(first.agents, realAgent),
        ...(typeof first.agentsTotal === "number"
          ? { agentsTotal: first.agentsTotal + 1 }
          : {}),
      }
    } else if (removedWithoutInsert > 0) {
      // TLA+ invAgentsTotalMatchesActualCount: insertOptimistic ->
      // serverHydratesRealOnPage1 -> replaceOptimisticWithReal removed the
      // optimistic row without inserting a replacement, leaving agentsTotal +1.
      const first = pages[0]!
      pages[0] = {
        ...first,
        ...(typeof first.agentsTotal === "number"
          ? {
              agentsTotal: Math.max(
                0,
                first.agentsTotal - removedWithoutInsert
              ),
            }
          : {}),
      }
    }
    queryClient.setQueryData<InfiniteData<ChatSidebarList>>(query.queryKey, {
      ...data,
      pages,
    })
  }

  for (const query of queryClient
    .getQueryCache()
    .findAll({ queryKey: [CHAT_AGENTS_KEY] })) {
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== kgID) continue
    queryClient.setQueryData<{ agents: ChatAgent[] }>(query.queryKey, (old) => {
      if (!old) return old
      let hasReal = old.agents.some(
        (item) => item.id === realAgent.id && item.id !== optimisticId
      )
      let replaced = false
      const nextAgents: ChatAgent[] = []
      for (const item of old.agents) {
        if (item.id === optimisticId) {
          replaced = true
          if (!hasReal) {
            nextAgents.push(realAgent)
            hasReal = true
          }
        } else {
          nextAgents.push(item)
        }
      }
      if (!replaced && !hasReal) {
        return { ...old, agents: insertAtUnpinnedHead(nextAgents, realAgent) }
      }
      return { ...old, agents: nextAgents }
    })
  }
}

export function removeOptimisticAgentFromCache(
  queryClient: QueryClient,
  scope: { kgID: string | undefined; uid: string },
  optimisticId: string
): void {
  const kgID = normalizeScopeKgID(scope.kgID)
  const { uid } = scope
  if (!uid) return
  for (const query of queryClient.getQueryCache().findAll({
    predicate: (q) => isAnyAgentDirectoryForScope(q.queryKey, kgID, uid),
  })) {
    const data = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(
      query.queryKey
    )
    if (!data?.pages?.length) continue
    let removed = false
    const pages = data.pages.map((page) => {
      const nextAgents = page.agents.filter((item) => {
        if (item.id === optimisticId) {
          removed = true
          return false
        }
        return true
      })
      return nextAgents.length === page.agents.length
        ? page
        : { ...page, agents: nextAgents }
    })
    if (!removed) continue
    const first = pages[0]!
    pages[0] = {
      ...first,
      ...(typeof first.agentsTotal === "number"
        ? { agentsTotal: Math.max(0, first.agentsTotal - 1) }
        : {}),
    }
    queryClient.setQueryData<InfiniteData<ChatSidebarList>>(query.queryKey, {
      ...data,
      pages,
    })
  }

  for (const query of queryClient
    .getQueryCache()
    .findAll({ queryKey: [CHAT_AGENTS_KEY] })) {
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== kgID) continue
    queryClient.setQueryData<{ agents: ChatAgent[] }>(query.queryKey, (old) => {
      if (!old) return old
      const nextAgents = old.agents.filter((item) => item.id !== optimisticId)
      return nextAgents.length === old.agents.length
        ? old
        : { ...old, agents: nextAgents }
    })
  }
}

function optimisticDraftScope(
  accountVersion: number,
  uid: string,
  kgID: string,
  optimisticId: string
): DraftScope {
  return {
    accountVersion,
    uid,
    agentID: optimisticId,
    kgID,
    localOnly: true,
  }
}

export function migrateOptimisticComposerDraft(
  accountVersion: number,
  uid: string,
  kgID: string,
  optimisticId: string,
  realSessionId: string
): void {
  if (!uid || !optimisticId || !realSessionId) return
  const fromScope = optimisticDraftScope(
    accountVersion,
    uid,
    kgID,
    optimisticId
  )
  const local = readLocalDraft(fromScope)
  if (local && (local.prompt.length > 0 || local.meta)) {
    const toScope: DraftScope = {
      accountVersion,
      uid,
      agentID: realSessionId,
      kgID,
      localOnly: false,
    }
    saveDraft(toScope, {
      prompt: local.prompt,
      updatedAt: local.updatedAt,
      ...(local.meta ? { meta: local.meta } : {}),
    })
  }
  discardDraft(fromScope)
}

export function discardOptimisticComposerDraft(
  accountVersion: number,
  uid: string,
  kgID: string,
  optimisticId: string
): void {
  if (!uid || !optimisticId) return
  discardDraft(optimisticDraftScope(accountVersion, uid, kgID, optimisticId))
}

/**
 * Creating the agent failed as far as this app can tell. What was typed for it
 * is returned, and kept on this device under the id the agent would have: if it
 * turns up later after all, its message box still has the text.
 */
export function keepComposerDraftOfFailedCreation(
  accountVersion: number,
  uid: string,
  kgID: string,
  optimisticId: string
): string {
  if (!uid || !optimisticId) return ""
  const scope = optimisticDraftScope(accountVersion, uid, kgID, optimisticId)
  const local = readLocalDraft(scope)
  const requestID = creationRequestId(optimisticId)
  if (requestID && local && (local.prompt.length > 0 || local.meta))
    saveDraft({ ...scope, agentID: createdSessionIdFor(requestID) }, local)
  discardDraft(scope)
  return local?.prompt ?? ""
}
