import {
  type InfiniteData,
  type Query,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import {
  type ChatSidebarList,
  ChatSidebarListSchema,
  chatSidebarListUrl,
  dedupeAgents,
} from "@/api/chatSidebar"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { getActiveAuth } from "@/lib/firebase"
import { timestampMs } from "@/lib/chatTimeDistance"
import { onMemoryUpdated } from "@/lib/memoryEvents"
import {
  agentsHomeAgentPatchEpoch,
  agentsHomeDirectoryEpoch,
  agentsHomeSnapshotClearGeneration,
  bumpAgentsHomeDirectoryEpoch,
  clearAgentUnreadInHomeSnapshot,
  patchAgentReadInHomeSnapshot,
  readAgentsHomeSnapshot,
  writeAgentsHomeDirectorySnapshot,
} from "@/lib/agentsHomeSnapshot"
import {
  isOptimisticAgentCreationPending,
  isOptimisticAgentId,
} from "@/lib/optimisticAgentCreation"

/**
 * Agents per directory page. The first page stays small: it is what the pane
 * and the contacts list wait on before showing anything, and the contacts
 * list pages the rest only on request. Continuation pages ask for the
 * backend's directory cap, 500 (`sidebarDirectoryAgentLimit` in backend
 * pkg/api/v3/chat_sidebar.go; larger values are clamped to it), so the agent
 * pane reads a heavy account's whole directory in one more round trip. An
 * older backend clamps to 100 and the pane simply pages more.
 */
export const AGENT_DIRECTORY_FIRST_PAGE = 50
export const AGENT_DIRECTORY_NEXT_PAGE = 500

/** The directory's cache key: ["sessions", kg, uid, "agent-directory", q]. */
export const isAgentDirectoryKey = (key: QueryKey): boolean =>
  key[0] === "sessions" && key[3] === "agent-directory"

export async function fetchAgentDirectoryPage(
  key: QueryKey,
  cursor: string,
  /** To read as a signed-in account that is not the open one. */
  user?: User
): Promise<ChatSidebarList> {
  const kg = key[1]
  const uid = key[2]
  if (typeof uid !== "string" || !uid || typeof kg !== "string")
    return Promise.reject(new Error("Agent scope is not resolved"))
  const q = typeof key[4] === "string" ? key[4] : ""
  const clearGen = agentsHomeSnapshotClearGeneration(uid)
  const dirEpoch = agentsHomeDirectoryEpoch(uid, kg)
  const result = await fetchDittoAPIOrThrow(
    () =>
      chatSidebarListUrl(uid, {
        kgID: kg,
        view: "agents",
        excludeConnectors: true,
        agentLimit: cursor
          ? AGENT_DIRECTORY_NEXT_PAGE
          : AGENT_DIRECTORY_FIRST_PAGE,
        agentCursor: cursor || undefined,
        q: q || undefined,
      }),
    ChatSidebarListSchema,
    { expectedUserID: uid, user }
  )
  if (
    !cursor &&
    !q &&
    Array.isArray(result?.agents) &&
    headRefreshesInFlight === 0 &&
    agentsHomeSnapshotClearGeneration(uid) === clearGen &&
    agentsHomeDirectoryEpoch(uid, kg) === dirEpoch &&
    getActiveAuth().currentUser?.uid === uid
  ) {
    writeAgentsHomeDirectorySnapshot(uid, kg, result)
  }
  return result
}

/**
 * Put a fresh first page in front of the pages already loaded, without
 * re-reading them. Agents the new page carries are taken out of the later
 * pages (they moved up). Agents the new page pushed off its end stay where
 * they were, so the first page keeps its old cursor and nothing is skipped.
 * With a single page loaded the fresh page simply replaces it, cursor and all.
 *
 * What this cannot see is an agent removed below the first page; that waits
 * for the next full read (a resync, a scope change or the minute-long
 * staleTime on remount).
 */
export function mergeAgentDirectoryHead(
  old: InfiniteData<ChatSidebarList>,
  head: ChatSidebarList
): InfiniteData<ChatSidebarList> {
  const [first, ...rest] = old.pages
  const pendingOptimistic =
    first?.agents.filter(
      (agent) =>
        isOptimisticAgentId(agent.id) &&
        isOptimisticAgentCreationPending(agent.id)
    ) ?? []
  const withPendingOptimistic = (
    agents: ChatSidebarList["agents"]
  ): { agents: ChatSidebarList["agents"]; added: number } => {
    if (pendingOptimistic.length === 0) return { agents, added: 0 }
    const existing = new Set(agents.map((agent) => agent.id))
    const missing = pendingOptimistic.filter((agent) => !existing.has(agent.id))
    if (missing.length === 0) return { agents, added: 0 }
    let insertAt = 0
    while (
      insertAt < agents.length &&
      (agents[insertAt]!.kind === "main" || agents[insertAt]!.pinned)
    ) {
      insertAt += 1
    }
    return {
      agents: [
        ...agents.slice(0, insertAt),
        ...missing,
        ...agents.slice(insertAt),
      ],
      added: missing.length,
    }
  }
  if (!first || rest.length === 0) {
    const pending = withPendingOptimistic(head.agents)
    return {
      pages: [
        {
          ...head,
          agents: pending.agents,
          ...(typeof head.agentsTotal === "number" && pending.added > 0
            ? { agentsTotal: head.agentsTotal + pending.added }
            : {}),
        },
      ],
      pageParams: old.pageParams.slice(0, 1),
    }
  }
  const fresh = new Set(head.agents.map((agent) => agent.id))
  const notFresh = (agent: { id: string }) => !fresh.has(agent.id)
  const pending = withPendingOptimistic(head.agents)
  return {
    pageParams: old.pageParams,
    pages: [
      {
        ...head,
        agents: [
          ...pending.agents,
          ...first.agents.filter(
            (agent) =>
              notFresh(agent) &&
              !(
                isOptimisticAgentId(agent.id) &&
                isOptimisticAgentCreationPending(agent.id)
              )
          ),
        ],
        ...(typeof head.agentsTotal === "number" && pending.added > 0
          ? { agentsTotal: head.agentsTotal + pending.added }
          : {}),
        agentNextCursor: first.agentNextCursor,
      },
      ...rest.map((page) => ({
        ...page,
        agents: page.agents.filter(notFresh),
      })),
    ],
  }
}

/** How long a head refresh waits for an in-flight directory read. */
const DIRECTORY_SETTLE_TIMEOUT_MS = 30_000

/** Resolves true once the query has no read in flight; false on timeout. */
function directorySettled(
  client: QueryClient,
  query: Query<unknown, Error, unknown, QueryKey>
): Promise<boolean> {
  if (query.state.fetchStatus === "idle") return Promise.resolve(true)
  return new Promise((resolve) => {
    const finish = (settled: boolean) => {
      clearTimeout(timer)
      unsubscribe()
      resolve(settled)
    }
    const timer = setTimeout(() => finish(false), DIRECTORY_SETTLE_TIMEOUT_MS)
    const unsubscribe = client.getQueryCache().subscribe((event) => {
      if (event.query === query && query.state.fetchStatus === "idle")
        finish(true)
    })
  })
}

/**
 * Refresh every loaded agent directory by its first page only. An infinite
 * query's invalidation re-reads every loaded page in sequence, which for a
 * large directory is several requests per socket subscribe. New or newly
 * active agents sort to the top, so the first page is what can have changed.
 *
 * The head read starts now, after the event. A directory read already in
 * flight (the first page, or the pane paging in the rest) may have started
 * before it, so the merge waits for that read to land and goes on top of it;
 * merging earlier would be overwritten by its older pages. A directory with
 * nothing loaded, one nothing observes, or a read that fails, never settles
 * or keeps restarting, is invalidated instead.
 */
export async function refreshAgentDirectoryHeads(
  client: QueryClient
): Promise<void> {
  const queries = client
    .getQueryCache()
    .findAll({ predicate: (query) => isAgentDirectoryKey(query.queryKey) })
  await Promise.allSettled(
    queries.map(async (query) => {
      // Nothing shows an unobserved directory (an old search, another
      // Space): mark it stale and read it if it is shown again.
      if (query.getObserversCount() === 0) {
        await client.invalidateQueries({
          queryKey: query.queryKey,
          exact: true,
        })
        return
      }
      headRefreshesInFlight += 1
      try {
        await refreshDirectoryHead(client, query)
      } finally {
        headRefreshesInFlight -= 1
        if (headRefreshesInFlight === 0) localReads.clear()
      }
    })
  )
}

async function refreshDirectoryHead(
  client: QueryClient,
  query: Query<unknown, Error, unknown, QueryKey>
): Promise<void> {
  const key = query.queryKey
  const keyKg = typeof key[1] === "string" ? key[1] : ""
  const keyUid = typeof key[2] === "string" ? key[2] : ""
  const keyQ = typeof key[4] === "string" ? key[4] : ""
  const clearGen = keyUid ? agentsHomeSnapshotClearGeneration(keyUid) : 0
  const agentPatchEpoch = keyUid ? agentsHomeAgentPatchEpoch(keyUid, keyKg) : 0
  const readsBefore = localReadSeq
  // Settled now so a failure cannot go unhandled while the merge waits.
  const page = await fetchAgentDirectoryPage(key, "").catch(() => undefined)
  // A page read can start between the settle check and the write, and would
  // land older pages over the merge; wait for it and merge again.
  for (let attempt = 0; page && attempt < 3; attempt += 1) {
    if (!(await directorySettled(client, query))) break
    const loaded = client.getQueryData<InfiniteData<ChatSidebarList>>(key)
    if (!loaded?.pages.length) break
    // A local rename or agent mutation landed while the head request was in
    // flight: skip merging the pre-mutation page and let invalidation refetch.
    if (keyUid && agentsHomeAgentPatchEpoch(keyUid, keyKg) !== agentPatchEpoch)
      break
    const next = keepLocalReads(
      mergeAgentDirectoryHead(loaded, page),
      loaded,
      key,
      readsBefore
    )
    client.setQueryData<InfiniteData<ChatSidebarList>>(key, next)
    if (
      !keyQ &&
      keyUid &&
      agentsHomeSnapshotClearGeneration(keyUid) === clearGen &&
      getActiveAuth().currentUser?.uid === keyUid &&
      Array.isArray(page.agents) &&
      Array.isArray(next.pages[0]?.agents)
    ) {
      bumpAgentsHomeDirectoryEpoch(keyUid, keyKg)
      const mergedById = new Map(
        next.pages[0]!.agents.map((current) => [current.id, current])
      )
      const mergedAppsById = new Map(
        (next.pages[0]!.firstPartyApps ?? []).map((current) => [
          current.id,
          current,
        ])
      )
      writeAgentsHomeDirectorySnapshot(keyUid, keyKg, {
        ...page,
        agents: page.agents.map((agent) => mergedById.get(agent.id) ?? agent),
        ...(page.firstPartyApps !== undefined
          ? {
              firstPartyApps: page.firstPartyApps.map(
                (app) => mergedAppsById.get(app.id) ?? app
              ),
            }
          : {}),
      })
    }
    if (query.state.fetchStatus === "idle") return
  }
  await client.invalidateQueries({ queryKey: key, exact: true })
}

/**
 * The socket's sessions refresh: every sessions lane is invalidated as before,
 * except agent directories, which refresh by their first page only.
 */
export async function refreshSessionsKeepingDirectoryPages(
  client: QueryClient
): Promise<void> {
  await Promise.all([
    client.invalidateQueries({
      queryKey: ["sessions"],
      predicate: (query) => !isAgentDirectoryKey(query.queryKey),
    }),
    refreshAgentDirectoryHeads(client),
  ])
}

/**
 * When to re-read the directory after a delete. The endpoint answers 202 and
 * removes the message, with its files, afterwards, and nothing announces the
 * end. The first read is usually late enough; the others cover a slow delete.
 */
const AFTER_DELETE_REFRESH_DELAYS_MS = [1_000, 4_000, 15_000]

/**
 * Keep each agent's newest-message line (and unread count) right after a
 * message is deleted: the deleted one may be what the row shows. A further
 * delete starts the reads over, so a run of deletes shares them. Returns the
 * cleanup.
 */
export function refreshAgentDirectoryAfterDeletes(
  client: QueryClient
): () => void {
  let timers: ReturnType<typeof setTimeout>[] = []
  const cancel = () => {
    timers.forEach(clearTimeout)
    timers = []
  }
  const stopListening = onMemoryUpdated(({ detail }) => {
    if (detail?.action !== "deleted") return
    cancel()
    timers = AFTER_DELETE_REFRESH_DELAYS_MS.map((delay) =>
      setTimeout(() => void refreshAgentDirectoryHeads(client), delay)
    )
  })
  return () => {
    stopListening()
    cancel()
  }
}

/**
 * Reads marked here while a head refresh is in flight, numbered in order,
 * each with what the agent looked like just before it: its counts and when
 * it was last active. A head is compared with the first read made after it
 * was requested: if it carries that same agent back, it predates the read
 * and the merge keeps the cache's read-adjusted counts. A head that differs
 * in any of it (new activity moves the times even when counts happen to
 * match) saw activity after the read, so its counts stand. The markers only
 * exist while a refresh could need them: they are dropped when the last one
 * finishes.
 */
type AgentSnapshot = {
  unreadChats: number
  unreadMessages: number
  pendingApprovals: number
  lastActivityAt: number | null
  lastMessageAt: number | null
}
type LocalRead = AgentSnapshot & { seq: number }
const snapshotOf = (agent: {
  unreadChats?: number
  unreadMessages?: number
  pendingApprovals?: number
  lastActivityAt?: Date | null
  lastMessage?: { at: Date }
}): AgentSnapshot => ({
  unreadChats: agent.unreadChats ?? 0,
  unreadMessages: agent.unreadMessages ?? 0,
  pendingApprovals: agent.pendingApprovals ?? 0,
  // Dates restored from the persisted cache can be strings.
  lastActivityAt: timestampMs(agent.lastActivityAt),
  lastMessageAt: timestampMs(agent.lastMessage?.at),
})
const sameSnapshot = (a: AgentSnapshot, b: AgentSnapshot): boolean =>
  a.unreadChats === b.unreadChats &&
  a.unreadMessages === b.unreadMessages &&
  a.pendingApprovals === b.pendingApprovals &&
  a.lastActivityAt === b.lastActivityAt &&
  a.lastMessageAt === b.lastMessageAt
let localReadSeq = 0
let headRefreshesInFlight = 0
const localReads = new Map<string, LocalRead[]>()
const LOCAL_READS_PER_AGENT = 20
const localReadKey = (kgID: unknown, uid: unknown, agentId: string): string =>
  `${String(uid)}\u0000${String(kgID)}\u0000${agentId}`

function keepLocalReads(
  merged: InfiniteData<ChatSidebarList>,
  before: InfiniteData<ChatSidebarList>,
  key: QueryKey,
  readsBefore: number
): InfiniteData<ChatSidebarList> {
  if (localReadSeq === readsBefore) return merged
  const cached = new Map(
    before.pages
      .flatMap((page) => [...page.agents, ...(page.firstPartyApps ?? [])])
      .map((agent) => [agent.id, agent])
  )
  const keepAgentRead = <T extends ChatSidebarList["agents"][number]>(
    agent: T
  ): T => {
    const read = localReads
      .get(localReadKey(key[1], key[2], agent.id))
      ?.find((entry) => entry.seq > readsBefore)
    const prior = cached.get(agent.id)
    if (!read || !prior) return agent
    return sameSnapshot(snapshotOf(agent), read)
      ? {
          ...agent,
          unreadChats: prior.unreadChats,
          unreadMessages: prior.unreadMessages,
          pendingApprovals: prior.pendingApprovals,
        }
      : agent
  }
  return {
    ...merged,
    pages: merged.pages.map((page) => ({
      ...page,
      agents: page.agents.map(keepAgentRead),
      ...(page.firstPartyApps !== undefined
        ? { firstPartyApps: page.firstPartyApps.map(keepAgentRead) }
        : {}),
    })),
  }
}

/**
 * Take one chat's unread messages off its agent's count, when that chat is
 * marked read. The directory is not refetched for this. A chat that carried
 * no unread messages changes nothing.
 */
export function markAgentDirectoryChatRead(
  client: QueryClient,
  scope: { kgID: string; uid: string },
  agentId: string,
  unreadMessages: number
): void {
  if (!agentId || unreadMessages <= 0) return
  const hasUnread = (agent: {
    unreadChats?: number
    unreadMessages?: number
  }): boolean => (agent.unreadChats ?? 0) > 0 || (agent.unreadMessages ?? 0) > 0
  client.setQueriesData<InfiniteData<ChatSidebarList>>(
    {
      queryKey: ["sessions", scope.kgID, scope.uid, "agent-directory"],
    },
    (old) => {
      const target = old?.pages
        .flatMap((page) => [...page.agents, ...(page.firstPartyApps ?? [])])
        .find((agent) => agent.id === agentId && hasUnread(agent))
      if (!old || !target) return undefined
      if (headRefreshesInFlight > 0) {
        localReadSeq += 1
        const readKey = localReadKey(scope.kgID, scope.uid, agentId)
        // Bounded per agent: a refresh that never settles must not let one
        // agent's markers grow for the life of the tab.
        localReads.set(
          readKey,
          [
            ...(localReads.get(readKey) ?? []),
            { ...snapshotOf(target), seq: localReadSeq },
          ].slice(-LOCAL_READS_PER_AGENT)
        )
      }
      const decrementUnread = <T extends ChatSidebarList["agents"][number]>(
        agent: T
      ): T =>
        agent.id === agentId && hasUnread(agent)
          ? {
              ...agent,
              unreadChats: Math.max(0, (agent.unreadChats ?? 0) - 1),
              unreadMessages: Math.max(
                0,
                (agent.unreadMessages ?? 0) - unreadMessages
              ),
            }
          : agent
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          agents: page.agents.map(decrementUnread),
          ...(page.firstPartyApps !== undefined
            ? { firstPartyApps: page.firstPartyApps.map(decrementUnread) }
            : {}),
        })),
      }
    }
  )
  patchAgentReadInHomeSnapshot(scope.uid, scope.kgID, agentId, unreadMessages)
}

/**
 * Clear unread badges on one agent or every agent in the directory cache after
 * a bulk mark-all-read action so the sidebar reflects the change immediately.
 */
export function clearAgentDirectoryUnread(
  client: QueryClient,
  scope: { kgID: string; uid: string },
  options?: { agentId?: string }
): void {
  const targetAgentId = options?.agentId?.trim() || ""
  // Mark all read also acknowledges the approval cards the agent parked so
  // far (the backend stops counting them toward "Needs you"); the approvals
  // themselves stay pending and decidable in the thread.
  // "main" is how the menu and the backend name the Space's Main agent; its
  // directory row can carry the Space-scoped id `main:<kgID>`.
  const isTarget = (agent: {
    id: string
    kind?: string
    kgId?: string
  }): boolean =>
    !targetAgentId ||
    agent.id === targetAgentId ||
    (targetAgentId === "main" &&
      (agent.kgId || "") === scope.kgID &&
      (agent.kind === "main" ||
        (!!scope.kgID && agent.id === `main:${scope.kgID}`)))
  const matches = (agent: {
    id: string
    kind?: string
    kgId?: string
    unreadChats?: number
    unreadMessages?: number
    pendingApprovals?: number
  }): boolean =>
    ((agent.unreadChats ?? 0) > 0 ||
      (agent.unreadMessages ?? 0) > 0 ||
      (agent.pendingApprovals ?? 0) > 0) &&
    isTarget(agent)

  client.setQueriesData<InfiniteData<ChatSidebarList>>(
    {
      queryKey: ["sessions", scope.kgID, scope.uid, "agent-directory"],
    },
    (old) => {
      if (
        !old?.pages.some(
          (page) =>
            page.agents.some((agent) => matches(agent)) ||
            (page.firstPartyApps ?? []).some((agent) => matches(agent))
        )
      ) {
        return undefined
      }
      if (headRefreshesInFlight > 0) {
        const seen = new Set<string>()
        for (const page of old.pages) {
          for (const agent of [
            ...page.agents,
            ...(page.firstPartyApps ?? []),
          ]) {
            if (!matches(agent) || seen.has(agent.id)) continue
            seen.add(agent.id)
            localReadSeq += 1
            const readKey = localReadKey(scope.kgID, scope.uid, agent.id)
            localReads.set(
              readKey,
              [
                ...(localReads.get(readKey) ?? []),
                { ...snapshotOf(agent), seq: localReadSeq },
              ].slice(-LOCAL_READS_PER_AGENT)
            )
          }
        }
      }
      const zeroUnread = <T extends ChatSidebarList["agents"][number]>(
        agent: T
      ): T =>
        matches(agent)
          ? {
              ...agent,
              unreadChats: 0,
              unreadMessages: 0,
              ...(agent.pendingApprovals !== undefined
                ? { pendingApprovals: 0 }
                : {}),
            }
          : agent
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          agents: page.agents.map(zeroUnread),
          ...(page.firstPartyApps !== undefined
            ? { firstPartyApps: page.firstPartyApps.map(zeroUnread) }
            : {}),
        })),
      }
    }
  )
  clearAgentUnreadInHomeSnapshot(scope.uid, scope.kgID, options)
}

/** Query actions that can change a directory's data or reset its status. */
const DATA_ACTIONS: ReadonlySet<string> = new Set([
  "success",
  "error",
  "setState",
])

/** Agent identities page independently of the activity of their chats. */
export function useChatAgentDirectory(
  enabled: Accessor<boolean>,
  search: Accessor<string>
) {
  const auth = useAuth()
  const { user } = auth
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const [queryText, setQueryText] = createSignal("")
  createEffect(
    () => search().trim().slice(0, 128),
    (next) => {
      if (!next) {
        setQueryText("")
        return
      }
      const timer = setTimeout(() => setQueryText(next), 250)
      return () => clearTimeout(timer)
    }
  )
  const queryKey = () =>
    [
      "sessions",
      kgID() ?? "",
      user()?.uid ?? "",
      "agent-directory",
      queryText(),
    ] as const
  const query = useInfiniteQuery(() => ({
    queryKey: queryKey(),
    enabled: enabled() && !!user()?.uid && kgID() !== undefined,
    queryFn: ({ pageParam, queryKey: key }) =>
      fetchAgentDirectoryPage(key, pageParam),
    initialPageParam: "",
    getNextPageParam: (page) => page.agentNextCursor || undefined,
    staleTime: 60_000,
    retry: false,
  }))
  const [revision, setRevision] = createSignal(0, {
    // Bumped from query-cache events, which query-core can emit while a
    // query compute builds its cache entry, i.e. inside an owned scope.
    ownedWrite: true,
  })
  // Only events that can change what `agents` reads (the data, or the status
  // a reset leaves) re-derive the list: fetch, failed, pause, continue and
  // invalidate only move the fetch status, and re-deriving a heavy account's
  // directory on each of them rebuilt every agent row's inputs for nothing.
  //
  // Any directory's, not only the one this hook's key names right now. A
  // space switch that overlaps an access refetch is held as one transition
  // until the refetch lands, and `agents` runs inside it with the NEW key
  // before that directory's first page arrives. The page then lands while
  // the settled key still names the old space; matched against it, the event
  // was dropped and nothing ever re-ran `agents`, so the pane listed no
  // agents until a reload (DITTO-2802). `agents` reads its own current key,
  // so an event for another directory costs one re-derive and nothing else.
  onCleanup(
    client.getQueryCache().subscribe((event) => {
      if (
        event.type !== "updated" &&
        event.type !== "removed" &&
        event.type !== "added"
      )
        return
      if (!isAgentDirectoryKey(event.query.queryKey)) return
      if (event.type === "updated" && !DATA_ACTIONS.has(event.action.type))
        return
      if (event.type === "added" && event.query.state.data === undefined) return
      setRevision((value) => value + 1)
    })
  )
  // During cold boot while Firebase Auth is restoring from IndexedDB, the
  // active account registry in localStorage already knows the signed-in uid.
  // Use it strictly for read-only local snapshot display until auth settles;
  // once auth settles signed-out, it immediately clears.
  const bootSnapshotUid = (): string => {
    const liveUid = user()?.uid
    if (liveUid) return liveUid
    if (!auth.isLoading?.()) return ""
    const activeID = auth.activeAccountID?.()
    if (!activeID) return ""
    return (
      auth.accountSessions?.().find((account) => account.id === activeID)
        ?.uid ?? ""
    )
  }
  let retained:
    | { scope: string; data: InfiniteData<ChatSidebarList> }
    | undefined
  const agents = createMemo(() => {
    revision()
    const key = queryKey()
    const kg = kgID()
    const liveUid = user()?.uid ?? ""
    const scope = JSON.stringify(key)
    if (retained?.scope !== scope || kg === undefined || !liveUid)
      retained = undefined
    if (liveUid && kg !== undefined) {
      const data = client.getQueryData<InfiniteData<ChatSidebarList>>(key)
      if (data) {
        retained = { scope, data }
        return dedupeAgents(data.pages.flatMap((page) => page.agents))
      }
      // A reset clears the cache before Solid Query's pending flag changes.
      // Keep same-scope settled rows through that transient; never retain an
      // authoritative empty response or leak rows across users/spaces/searches.
      const status = client.getQueryState(key)?.status
      if (status === "pending" && retained?.data) {
        return dedupeAgents(retained.data.pages.flatMap((page) => page.agents))
      }
      if (!queryText() && status !== "error") {
        const snapshot = readAgentsHomeSnapshot(liveUid, kg)
        if (snapshot?.agents) return dedupeAgents(snapshot.agents)
      }
      return []
    }
    if (!liveUid && kg !== undefined && !queryText()) {
      const uid = bootSnapshotUid()
      if (uid) {
        const snapshot = readAgentsHomeSnapshot(uid, kg)
        if (snapshot?.agents) return dedupeAgents(snapshot.agents)
      }
    }
    return []
  })
  const firstPartyApps = createMemo(() => {
    revision()
    const key = queryKey()
    const kg = kgID()
    const liveUid = user()?.uid ?? ""
    const scope = JSON.stringify(key)
    if (retained?.scope !== scope || kg === undefined || !liveUid)
      retained = undefined
    if (liveUid && kg !== undefined) {
      const data = client.getQueryData<InfiniteData<ChatSidebarList>>(key)
      if (data) {
        retained = { scope, data }
        return dedupeAgents(data.pages[0]?.firstPartyApps ?? [])
      }
      const status = client.getQueryState(key)?.status
      if (status === "pending" && retained?.data) {
        return dedupeAgents(retained.data.pages[0]?.firstPartyApps ?? [])
      }
      if (!queryText() && status !== "error") {
        const snapshot = readAgentsHomeSnapshot(liveUid, kg)
        if (snapshot?.firstPartyApps)
          return dedupeAgents(snapshot.firstPartyApps)
      }
      return []
    }
    if (!liveUid && kg !== undefined && !queryText()) {
      const uid = bootSnapshotUid()
      if (uid) {
        const snapshot = readAgentsHomeSnapshot(uid, kg)
        if (snapshot?.firstPartyApps)
          return dedupeAgents(snapshot.firstPartyApps)
      }
    }
    return []
  })
  return {
    agents,
    firstPartyApps,
    isPending: () => query.isPending,
    isError: () => query.isError,
    // Read fetchStatus directly so sidebar/rail chrome never subscribes to
    // dataStore via solid-query's isPending(() => data()) probe.
    isFetching: () => query.fetchStatus === "fetching",
    hasNextPage: () => !!query.hasNextPage,
    fetchNextPage: () => query.fetchNextPage(),
    // A refetch only refreshes pages already loaded. Resume a failed
    // continuation at its original cursor instead.
    retry: () => {
      if (query.fetchStatus === "fetching") return
      return query.isFetchNextPageError
        ? query.fetchNextPage()
        : query.refetch()
    },
    refetch: () => query.refetch(),
  }
}
