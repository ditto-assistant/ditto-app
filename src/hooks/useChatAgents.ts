import {
  type InfiniteData,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { DittoHTTPError } from "@/types/errors"
import { agentNameInSentence } from "@/lib/agentNameLimit"
import { emitAgentsGone } from "@/lib/agentGoneEvents"
import { deletedChatMessage } from "@/lib/deletedChats"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import {
  acceptAgentTransfer,
  type AcceptAgentTransferInput,
  type AgentConnection,
  AgentConnectionsResponseSchema,
  AgentSessionsResponseSchema,
  type AgentTransfer,
  AgentTransferSchema,
  cancelAgentTransfer,
  type ChatAgent,
  type ChatAgentMoveResult,
  ChatAgentsResponseSchema,
  ChatAgentThreadsResponseSchema,
  createAgentConnection,
  type CreateAgentConnectionInput,
  type CreateAgentThreadInput,
  createAgentTransfer,
  type CreateAgentTransferInput,
  createChatAgent,
  type CreateChatAgentInput,
  createChatAgentThread,
  declineAgentTransfer,
  IncomingAgentTransfersResponseSchema,
  mergeChatAgents,
  type MergeChatAgentsInput,
  moveChatAgent,
  type MoveChatAgentInput,
  type MoveSummary,
  revokeAgentConnection,
  updateAgentConnection,
  type UpdateAgentConnectionInput,
  updateChatAgent,
  type UpdateChatAgentInput,
} from "@/api/chatAgents"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { confirmOwnThread } from "@/api/agentShares"
import { type Session } from "@/api/sessions"
import {
  type OAuthGrant,
  OAuthGrantsResponseSchema,
  revokeOAuthGrant,
  updateOAuthGrant,
  type UpdateOAuthGrantInput,
} from "@/api/oauth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { BITTENSOR_DISCORD_QUERY_KEY } from "@/hooks/useBittensorDiscord"
import { isAgentDirectoryKey } from "@/hooks/useChatAgentDirectory"
import {
  INFERENCE_ENDPOINTS_QUERY_KEY,
  INFERENCE_KEYS_QUERY_KEY,
} from "@/hooks/useInferenceEndpoints"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import {
  chatSidebarItemUrl,
  type ChatSidebarList,
  ChatSidebarSelectedItemSchema,
} from "@/api/chatSidebar"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import {
  agentsHomeSnapshotClearGeneration,
  patchAgentInHomeSnapshot,
} from "@/lib/agentsHomeSnapshot"

export const CHAT_AGENTS_QUERY_KEY = "chatAgents"
export const CHAT_AGENT_THREADS_QUERY_KEY = "chatAgentThreads"
export const CHAT_AGENT_SESSIONS_QUERY_KEY = "chatAgentSessions"
export const AGENT_CONNECTIONS_QUERY_KEY = "agentConnections"
export const OAUTH_GRANTS_QUERY_KEY = "oauthGrants"
/** Prefix shared by the outgoing (`[.., agentId]`) and incoming inbox queries. */
export const AGENT_TRANSFERS_QUERY_KEY = "agentTransfers"

function agentsUrl(
  kgID: string | undefined,
  dittoAgentsOnly = false,
  status?: "deleted"
): string {
  const params = new URLSearchParams()
  if (kgID) params.set("kg", kgID)
  if (status) params.set("status", status)
  if (dittoAgentsOnly) params.set("ditto_agents_only", "true")
  const qs = params.toString()
  return `/api/v5/chat-agents${qs ? `?${qs}` : ""}`
}

/**
 * The active (or explicitly specified) graph's agents. Disabled until the
 * graph scope resolves, so a cold read never suspends the sidebar (guard
 * `.data` behind isPending).
 */
export function useChatAgents(
  options: {
    enabled?: Accessor<boolean>
    dittoAgentsOnly?: boolean
    /**
     * Explicit Space `kgId` override (`""` or `"main"` for Personal Space).
     * When omitted, tracks the active Space from `useActiveGraphKgID()`.
     */
    kg?: string | Accessor<string | undefined>
  } = {}
) {
  const hasExplicitKg = options.kg !== undefined
  const activeKgID = hasExplicitKg ? undefined : useActiveGraphKgID()
  const resolvedKg = (): string | undefined => {
    if (hasExplicitKg) {
      const raw = typeof options.kg === "function" ? options.kg() : options.kg
      return raw === "main" ? "" : raw
    }
    return activeKgID!()
  }
  const dittoOnly = options.dittoAgentsOnly === true
  return useDittoQuery({
    queryKey: () =>
      dittoOnly
        ? [CHAT_AGENTS_QUERY_KEY, resolvedKg() ?? "", "ditto"]
        : [CHAT_AGENTS_QUERY_KEY, resolvedKg() ?? ""],
    url: () => agentsUrl(resolvedKg(), dittoOnly),
    schema: ChatAgentsResponseSchema,
    enabled: () =>
      resolvedKg() !== undefined &&
      (options.enabled ? options.enabled() : true),
    staleTime: 60 * 1000,
    retry: false,
  })
}

const EMPTY_ARTIFACT_OWNER_AGENTS: ChatAgent[] = []

function sameOwnerIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index])
}

/**
 * Resolve artifact owners that predate first-class chat agents.
 *
 * `/api/v5/chat-agents` intentionally returns first-class rows only, while an
 * older artifact can still be owned by its legacy main-thread id. The sidebar
 * item endpoint is the compatibility bridge that returns the synthesized
 * agent name for that id. Keep this narrowly scoped to unknown owners rather
 * than paging every chat-app conversation merely to name a handful of files.
 */
export function useArtifactOwnerAgents(
  agentIds: Accessor<readonly string[]>,
  options: {
    enabled?: Accessor<boolean>
    rejectLookupErrors?: boolean
    /** Also return deleted owners (status "deleted"), to show their old name. */
    includeDeleted?: boolean
  } = {}
) {
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  // Callers derive the ids from other queries' data, so they hand over a new
  // array on every recompute even when the owners are the same. Rebuilding
  // the query options for each one fed back into those queries during a
  // Space switch: opening a shared graph from Memories spun the Files
  // directory in one endless flush and froze the tab (DITTO-4174). Only a
  // real change of owners may reach the options.
  const ownerIds = createMemo(
    () => [...new Set(agentIds().filter(Boolean))].sort().slice(0, 50),
    { equals: sameOwnerIds }
  )

  return useQuery<ChatAgent[], Error>(() => {
    const uid = user()?.uid ?? ""
    const kgID = activeKgID()
    const ids = ownerIds()
    return {
      queryKey: [
        "artifact-owner-agents",
        kgID ?? "",
        uid,
        ids.join("|"),
        !!options.rejectLookupErrors,
        !!options.includeDeleted,
      ],
      queryFn: async ({ signal }) => {
        // Preserve roster order, but bound simultaneous single-owner reads.
        const lookup = async (id: string): Promise<ChatAgent | null> => {
          try {
            const response = await fetchDittoAPIOrThrow(
              () => chatSidebarItemUrl(uid, id, kgID ?? ""),
              ChatSidebarSelectedItemSchema
            )
            const authoritative = response.agents.find(
              (agent) => agent.id === id
            )
            if (authoritative) return authoritative
            const item = response.item
            const provider = item.metadata?.provider?.trim() ?? ""
            return {
              id,
              kind:
                item.type === "external" && provider && provider !== "ditto"
                  ? "connector"
                  : "chat",
              name: item.title.trim(),
              mainThreadId: item.id,
              kgId: kgID ?? "",
              status: item.status,
              pinned: item.pinned,
              threadCount: 1,
              lastActivityAt: item.updatedAt ? new Date(item.updatedAt) : null,
              metadata: item.metadata ?? {},
              connections: [],
            }
          } catch (error) {
            if (options.rejectLookupErrors) throw error
            return null
          }
        }
        const found: ChatAgent[] = []
        // One read answers for every deleted owner, so it goes first and the
        // single-owner reads are left with the rest.
        if (options.includeDeleted) {
          try {
            const deleted = await fetchDittoAPIOrThrow(
              () => agentsUrl(kgID, false, "deleted"),
              ChatAgentsResponseSchema
            )
            found.push(
              ...deleted.agents.filter((agent) => ids.includes(agent.id))
            )
          } catch (error) {
            if (options.rejectLookupErrors) throw error
          }
        }
        const foundIds = new Set(found.map((agent) => agent.id))
        const rest = ids.filter((id) => !foundIds.has(id))
        for (let i = 0; i < rest.length; i += 4) {
          signal.throwIfAborted()
          const resolved = await Promise.all(rest.slice(i, i + 4).map(lookup))
          found.push(...resolved.filter((agent) => agent !== null))
        }
        return found
      },
      enabled:
        !!uid &&
        kgID !== undefined &&
        ids.length > 0 &&
        (options.enabled?.() ?? true),
      initialData: EMPTY_ARTIFACT_OWNER_AGENTS,
      initialDataUpdatedAt: 0,
      staleTime: 5 * 60 * 1000,
      retry: false,
      // Lookup rejection becomes isError for the caller's retry UI.
      throwOnError: false,
    }
  })
}

/** An agent still being created has a local id the server answers with 404. */
const isServerAgentId = (id: string) =>
  id.length > 0 && !isOptimisticAgentId(id)

export function useChatAgentThreads(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [CHAT_AGENT_THREADS_QUERY_KEY, agentId()],
    url: () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId())}/threads?status=active`,
    schema: ChatAgentThreadsResponseSchema,
    enabled: () => isServerAgentId(agentId()),
    staleTime: 30 * 1000,
  })
}

/**
 * Every thread of an agent, folded ones included, for the pills its main chat
 * shows under `fold_threads` (DITTO-2110). A thread id that is not an agent
 * (a normal thread on screen) answers 404, which reads as no pills.
 */
export function useChatAgentAllThreads(
  agentId: Accessor<string>,
  kg: Accessor<string>,
  enabled: Accessor<boolean>
) {
  return useDittoQuery({
    queryKey: () => [
      CHAT_AGENT_THREADS_QUERY_KEY,
      agentId(),
      "all",
      "normal",
      kg(),
    ],
    url: () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId())}/threads?status=all&thread_kind=normal&limit=500${kg() ? `&kg=${encodeURIComponent(kg())}` : ""}`,
    schema: ChatAgentThreadsResponseSchema,
    enabled: () => enabled() && isServerAgentId(agentId()),
    staleTime: 60 * 1000,
    retry: false,
  })
}

export function useChatAgentSessions(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [CHAT_AGENT_SESSIONS_QUERY_KEY, agentId()],
    url: () => `/api/v5/chat-agents/${encodeURIComponent(agentId())}/sessions`,
    schema: AgentSessionsResponseSchema,
    enabled: () => agentId().length > 0,
    staleTime: 15 * 1000,
  })
}

export function useAgentConnections(agentId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [AGENT_CONNECTIONS_QUERY_KEY, agentId()],
    url: () =>
      `/api/v5/chat-agents/${encodeURIComponent(agentId())}/connections`,
    schema: AgentConnectionsResponseSchema,
    enabled: () => agentId().length > 0,
    staleTime: 30 * 1000,
  })
}

export function useOAuthGrants() {
  return useDittoQuery({
    queryKey: OAUTH_GRANTS_QUERY_KEY,
    url: "/api/v2/oauth/grants",
    schema: OAuthGrantsResponseSchema,
    staleTime: 60 * 1000,
    retry: false,
  })
}

function unwrap<T>(
  result: { ok?: T; err?: Error | null },
  fallback: string
): T {
  if (result.err || result.ok === undefined) {
    throw result.err ?? new Error(fallback)
  }
  return result.ok
}

export function useCreateChatAgent() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: CreateChatAgentInput): Promise<ChatAgent> =>
      unwrap(await createChatAgent(input), "Failed to create agent"),
    onSuccess: (agent) => {
      if (!agent.kgId) confirmOwnThread(agent.mainThreadId || agent.id)
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
      toast.success(
        t(msg("Agent {{name}} created"), {
          name: agentNameInSentence(agent.name),
        })
      )
    },
    onError: (error: Error) => {
      notifyError(error, t, { operation: t(msg("Failed to create agent")) })
    },
  }))
}

/**
 * Patch cached agent directory, agent list, and main-thread session entries in
 * place so renames and avatar edits reflect immediately across the sidebar,
 * rail, header, composer, and live Pixel companion before background refetches
 * settle.
 */
export function applyUpdatedChatAgentToCache(
  queryClient: QueryClient,
  updated: ChatAgent,
  uid?: string,
  options?: { skipSnapshot?: boolean }
): void {
  const targetKg = updated.kgId || ""
  const isMain =
    updated.kind === "main" || (!!targetKg && updated.id === `main:${targetKg}`)
  const normalizedUpdated: ChatAgent =
    isMain && updated.kind !== "main" ? { ...updated, kind: "main" } : updated

  const snapshotUids = new Set<string>()
  const explicitUid = uid?.trim() || ""
  if (explicitUid) snapshotUids.add(explicitUid)

  const matchesAgent = (candidate: ChatAgent): boolean => {
    if ((candidate.kgId || "") !== targetKg) return false
    return (
      candidate.id === normalizedUpdated.id ||
      (isMain &&
        (candidate.kind === "main" ||
          (!!targetKg && candidate.id === `main:${targetKg}`)))
    )
  }

  const patchAgent = (candidate: ChatAgent): ChatAgent =>
    matchesAgent(candidate)
      ? {
          ...candidate,
          kind: isMain ? "main" : candidate.kind,
          name: normalizedUpdated.name,
          status: normalizedUpdated.status,
          pinned: normalizedUpdated.pinned,
          metadata: normalizedUpdated.metadata,
          updatedAt: normalizedUpdated.updatedAt ?? candidate.updatedAt,
        }
      : candidate

  const patchSession = (session: Session, queryKg: string): Session => {
    const sessionKg = session.kgID ?? queryKg
    if ((sessionKg || "") !== targetKg) return session
    const isMainMatch =
      session.id === normalizedUpdated.mainThreadId ||
      session.id === normalizedUpdated.id ||
      (isMain &&
        (targetKg === ""
          ? session.id === "main"
          : session.id === `main:${targetKg}`))
    if (!isMainMatch) return session
    return { ...session, title: normalizedUpdated.name }
  }

  for (const query of queryClient.getQueryCache().findAll({
    predicate: (q) => isAgentDirectoryKey(q.queryKey),
  })) {
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== targetKg) continue
    const keyUid =
      typeof query.queryKey[2] === "string" ? query.queryKey[2] : ""
    if (explicitUid && keyUid && keyUid !== explicitUid) continue
    if (!explicitUid && keyUid) snapshotUids.add(keyUid)
    const data = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(
      query.queryKey
    )
    if (!data?.pages?.length) continue
    let found = false
    const pages = data.pages.map((page) => {
      const agents = page.agents.map((agent) => {
        if (matchesAgent(agent)) found = true
        return patchAgent(agent)
      })
      return { ...page, agents }
    })
    if (!found && isMain) {
      // Fresh accounts or fresh Spaces where Main was virtual until its first
      // customize write: insert the newly materialized Main into the first page
      // immediately.
      pages[0] = {
        ...pages[0]!,
        agents: [normalizedUpdated, ...pages[0]!.agents],
        ...(typeof pages[0]!.agentsTotal === "number"
          ? { agentsTotal: pages[0]!.agentsTotal + 1 }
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
    .findAll({ queryKey: [CHAT_AGENTS_QUERY_KEY] })) {
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== targetKg) continue
    queryClient.setQueryData<{ agents: ChatAgent[] }>(query.queryKey, (old) =>
      old ? { ...old, agents: old.agents.map(patchAgent) } : old
    )
  }

  for (const query of queryClient
    .getQueryCache()
    .findAll({ queryKey: ["sessions"] })) {
    if (isAgentDirectoryKey(query.queryKey)) continue
    const keyKg = typeof query.queryKey[1] === "string" ? query.queryKey[1] : ""
    if (keyKg !== targetKg) continue
    const data = queryClient.getQueryData<unknown>(query.queryKey)
    if (!data || typeof data !== "object") continue
    if (
      "pages" in data &&
      Array.isArray((data as { pages: unknown[] }).pages)
    ) {
      const infinite = data as InfiniteData<ChatSidebarList>
      const hasMain = infinite.pages.some(
        (page) => Array.isArray(page.agents) && page.agents.some(matchesAgent)
      )
      const lane = query.queryKey[3]
      queryClient.setQueryData<InfiniteData<ChatSidebarList>>(query.queryKey, {
        ...infinite,
        pages: infinite.pages.map((page, index) => {
          const agents = Array.isArray(page.agents)
            ? page.agents.map(patchAgent)
            : page.agents
          const insertMain =
            lane !== "search" &&
            lane !== "unread" &&
            index === 0 &&
            !hasMain &&
            isMain &&
            Array.isArray(agents)
          return {
            ...page,
            items: Array.isArray(page.items)
              ? page.items.map((session) => patchSession(session, keyKg))
              : page.items,
            pinned:
              page.pinned && Array.isArray(page.pinned.items)
                ? {
                    ...page.pinned,
                    items: page.pinned.items.map((session) =>
                      patchSession(session, keyKg)
                    ),
                  }
                : page.pinned,
            agents: insertMain ? [normalizedUpdated, ...agents] : agents,
            ...(insertMain && typeof page.agentsTotal === "number"
              ? { agentsTotal: page.agentsTotal + 1 }
              : {}),
          }
        }),
      })
    } else if (
      "items" in data &&
      Array.isArray((data as { items: unknown[] }).items)
    ) {
      const list = data as { items: Session[] }
      queryClient.setQueryData(query.queryKey, {
        ...list,
        items: list.items.map((session) => patchSession(session, keyKg)),
      })
    }
  }

  // Persist renames / avatar customizations / status changes synchronously to
  // the local Agents home snapshot so the next cold launch paints the updated
  // identity on frame 0 without waiting for a directory refetch.
  if (!options?.skipSnapshot) {
    for (const targetUid of snapshotUids) {
      patchAgentInHomeSnapshot(targetUid, normalizedUpdated)
    }
  }
}

/**
 * Pass `notify: false` from a dialog that shows the failure itself:
 * notifications wait until every dialog has closed.
 */
export function useUpdateChatAgent(options: { notify?: boolean } = {}) {
  const t = useT()
  const queryClient = useQueryClient()
  const capturedScopes = new WeakMap<
    object,
    { uid: string; clearGeneration: number }
  >()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: UpdateChatAgentInput
      kg?: string
    }) => {
      const uid = getActiveAuth().currentUser?.uid ?? ""
      capturedScopes.set(vars, {
        uid,
        clearGeneration: uid ? agentsHomeSnapshotClearGeneration(uid) : 0,
      })
      return unwrap(
        await updateChatAgent(vars.agentId, vars.input, vars.kg || undefined),
        "Failed to update agent"
      )
    },
    onSuccess: (updated, vars) => {
      const captured = capturedScopes.get(vars)
      capturedScopes.delete(vars)
      const clearedSinceStart = Boolean(
        captured?.uid &&
        agentsHomeSnapshotClearGeneration(captured.uid) !==
          captured.clearGeneration
      )
      applyUpdatedChatAgentToCache(queryClient, updated, captured?.uid, {
        skipSnapshot: clearedSinceStart,
      })
      if (vars.input.status === "archived") emitAgentsGone([vars.agentId])
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      const deleted = deletedChatMessage(error)
      if (deleted)
        queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      if (options.notify === false) return
      if (deleted) toast.error(t(deleted))
      else
        notifyError(error, t, { operation: t(msg("Failed to update agent")) })
    },
  }))
}

/** Creates a normal thread under an agent; used lazily on first message send. */
export function useCreateChatAgentThread() {
  const t = useT()
  const queryClient = useQueryClient()
  const kgID = useActiveGraphKgID()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input?: CreateAgentThreadInput
    }) =>
      unwrap(
        await createChatAgentThread(vars.agentId, vars.input, kgID()),
        "Failed to create thread"
      ),
    onSuccess: (_thread, vars) => {
      queryClient.invalidateQueries({
        queryKey: [CHAT_AGENT_THREADS_QUERY_KEY, vars.agentId],
      })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["sessions"] })
    },
    onError: (error: Error) => {
      notifyError(error, t, { operation: t(msg("Failed to create thread")) })
    },
  }))
}

export function useCreateAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: CreateAgentConnectionInput
    }): Promise<AgentConnection> =>
      unwrap(
        await createAgentConnection(vars.agentId, vars.input),
        "Failed to create connection"
      ),
    onSuccess: (_conn, vars) => {
      queryClient.invalidateQueries({
        queryKey: [AGENT_CONNECTIONS_QUERY_KEY, vars.agentId],
      })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      toast.success(t(msg("Connection added")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to create connection")),
      })
    },
  }))
}

export function useUpdateAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      connectionId: string
      input: UpdateAgentConnectionInput
    }) =>
      unwrap(
        await updateAgentConnection(
          vars.agentId,
          vars.connectionId,
          vars.input
        ),
        "Failed to update connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_CONNECTIONS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection updated")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to update connection")),
      })
    },
  }))
}

export function useRevokeAgentConnection() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { agentId: string; connectionId: string }) =>
      unwrap(
        await revokeAgentConnection(vars.agentId, vars.connectionId),
        "Failed to revoke connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_CONNECTIONS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: ["mcpKeys"] })
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      toast.success(t(msg("Connection revoked")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to revoke connection")),
      })
    },
  }))
}

export function useUpdateOAuthGrant() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      grantId: string
      input: UpdateOAuthGrantInput
    }): Promise<OAuthGrant> =>
      unwrap(
        await updateOAuthGrant(vars.grantId, vars.input),
        "Failed to update connection"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection updated")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to update connection")),
      })
    },
  }))
}

export function useRevokeOAuthGrant() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (grantId: string) => {
      const result = await revokeOAuthGrant(grantId)
      if (result.err) throw result.err
      if (!("ok" in result)) throw new Error("Failed to revoke connection")
      // Revocation returns 204; an empty success must still invalidate the list.
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [OAUTH_GRANTS_QUERY_KEY] })
      queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
      toast.success(t(msg("Connection revoked")))
    },
    onError: (error: Error) => {
      notifyError(error, t, {
        operation: t(msg("Failed to revoke connection")),
      })
    },
  }))
}

/** Pending outgoing transfer for one agent, or null when there is none (404). */
export function useAgentTransfer(
  agentId: Accessor<string>,
  kg?: Accessor<string | undefined>
) {
  const scope = () => kg?.() || ""
  return useDittoQuery({
    queryKey: () => [AGENT_TRANSFERS_QUERY_KEY, agentId(), scope()],
    url: () => {
      const path = `/api/v5/chat-agents/${encodeURIComponent(agentId())}/transfer`
      return scope() ? `${path}?kg=${encodeURIComponent(scope())}` : path
    },
    schema: AgentTransferSchema.nullable(),
    enabled: () => agentId().length > 0,
    fallback: null,
    fallbackOnError: (error) =>
      error instanceof DittoHTTPError && error.status === 404,
    staleTime: 15 * 1000,
    retry: false,
  })
}

/** Agent transfers other accounts have addressed to the signed-in user. */
export function useIncomingAgentTransfers() {
  return useDittoQuery({
    queryKey: [AGENT_TRANSFERS_QUERY_KEY, "incoming"],
    url: "/api/v5/agent-transfers/incoming",
    schema: IncomingAgentTransfersResponseSchema,
    staleTime: 30 * 1000,
  })
}

/**
 * Everything a move / merge / accepted transfer can reshuffle: the agent lists
 * of both graphs, the sidebar thread list, per-agent threads / sessions /
 * connections, and the inference endpoints + keys that travel with an agent.
 */
// The sidebar reads agents AND the sessions list; refetch both before the
// mutation settles so the moved agent shows up once, with its threads, rather
// than flickering as the two queries land at different times.
async function invalidateAfterAgentMove(
  queryClient: ReturnType<typeof useQueryClient>
) {
  for (const key of [
    CHAT_AGENTS_QUERY_KEY,
    CHAT_AGENT_THREADS_QUERY_KEY,
    CHAT_AGENT_SESSIONS_QUERY_KEY,
    AGENT_CONNECTIONS_QUERY_KEY,
    AGENT_TRANSFERS_QUERY_KEY,
    INFERENCE_ENDPOINTS_QUERY_KEY,
    INFERENCE_KEYS_QUERY_KEY,
    BITTENSOR_DISCORD_QUERY_KEY,
    "chat-sections",
    "agentModel",
    "agent-projects",
    "recipes",
    "sessions",
    "conversations",
  ]) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
  await Promise.all([
    queryClient.refetchQueries({
      queryKey: [CHAT_AGENTS_QUERY_KEY],
      type: "active",
    }),
    queryClient.refetchQueries({ queryKey: ["sessions"], type: "active" }),
  ])
}

/** "Moved 3 threads, 12 memories and 1 endpoint" — the non-zero parts only. */
export function moveSummaryText(
  summary: MoveSummary,
  t: ReturnType<typeof useT>
): string {
  const parts: string[] = []
  if (summary.threads)
    parts.push(t(msg("{{n}} threads"), { n: summary.threads }))
  const memories =
    summary.pairs + summary.subjectsMoved + summary.subjectsCloned
  if (memories) parts.push(t(msg("{{n}} memories"), { n: memories }))
  if (summary.artifacts)
    parts.push(t(msg("{{n}} artifacts"), { n: summary.artifacts }))
  if (summary.jobs) parts.push(t(msg("{{n}} jobs"), { n: summary.jobs }))
  if (summary.endpoints)
    parts.push(t(msg("{{n}} endpoints"), { n: summary.endpoints }))
  if (summary.keys) parts.push(t(msg("{{n}} keys"), { n: summary.keys }))
  return parts.join(", ")
}

/** The caller reports a failure: notifications wait behind an open dialog. */
export function useMoveChatAgent() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: MoveChatAgentInput
      /** The agent's CURRENT graph (omit for personal main). */
      kg?: string
      destinationLabel?: string
      onOpenDestination?: () => void
    }): Promise<ChatAgentMoveResult> =>
      unwrap(
        await moveChatAgent(vars.agentId, vars.input, vars.kg),
        "Failed to move agent"
      ),
    onSuccess: async (result, vars) => {
      emitAgentsGone([vars.agentId])
      await invalidateAfterAgentMove(queryClient)
      const detail = moveSummaryText(result.moved, t)
      const space = vars.destinationLabel?.trim()
      const message = space
        ? detail
          ? t(msg("Moved to {{space}}: {{detail}}"), { space, detail })
          : t(msg("Moved to {{space}}"), { space })
        : detail
          ? t(msg("Agent moved: {{detail}}"), { detail })
          : t(msg("Agent moved"))
      toast.success(
        message,
        vars.onOpenDestination
          ? {
              duration: 8_000,
              action: {
                label: t(msg("Open Space")),
                onClick: vars.onOpenDestination,
              },
            }
          : undefined
      )
    },
  }))
}

/** The caller reports a failure: notifications wait behind an open dialog. */
export function useMergeChatAgents() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      targetAgentId: string
      input: MergeChatAgentsInput
      /** The target's graph (omit for personal main). */
      kg?: string
    }): Promise<ChatAgentMoveResult> =>
      unwrap(
        await mergeChatAgents(vars.targetAgentId, vars.input, vars.kg),
        "Failed to merge agents"
      ),
    onSuccess: (result, vars) => {
      emitAgentsGone(vars.input.sourceAgentIds)
      invalidateAfterAgentMove(queryClient)
      const detail = moveSummaryText(result.moved, t)
      toast.success(
        detail
          ? t(msg("Agents merged: {{detail}}"), { detail })
          : t(msg("Agents merged"))
      )
    },
  }))
}

/** The caller reports the result: notifications wait behind an open dialog. */
export function useCreateAgentTransfer() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      agentId: string
      input: CreateAgentTransferInput
      kg?: string
    }): Promise<AgentTransfer> =>
      unwrap(
        await createAgentTransfer(vars.agentId, vars.input, vars.kg),
        "Failed to send transfer"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_TRANSFERS_QUERY_KEY] })
    },
  }))
}

/** The caller reports the result: notifications wait behind an open dialog. */
export function useCancelAgentTransfer() {
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { agentId: string; kg?: string }) =>
      unwrap(
        await cancelAgentTransfer(vars.agentId, vars.kg),
        "Failed to cancel transfer"
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_TRANSFERS_QUERY_KEY] })
    },
  }))
}

export function useAcceptAgentTransfer() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      transferId: number
      input?: AcceptAgentTransferInput
    }): Promise<ChatAgentMoveResult> =>
      unwrap(
        await acceptAgentTransfer(vars.transferId, vars.input),
        "Accept failed"
      ),
    onSuccess: async (result) => {
      await invalidateAfterAgentMove(queryClient)
      toast.success(
        t(msg("{{name}} is now your agent"), {
          name:
            agentNameInSentence(result.agent.name.trim()) ||
            t(msg("The agent")),
        })
      )
    },
    onError: (error: Error) => {
      notifyError(error, t, { operation: t(msg("Accept failed")) })
    },
  }))
}

export function useDeclineAgentTransfer() {
  const t = useT()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (transferId: number) =>
      unwrap(await declineAgentTransfer(transferId), "Decline failed"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [AGENT_TRANSFERS_QUERY_KEY] })
      toast.success(t(msg("Transfer declined")))
    },
    onError: (error: Error) => {
      notifyError(error, t, { operation: t(msg("Decline failed")) })
    },
  }))
}
