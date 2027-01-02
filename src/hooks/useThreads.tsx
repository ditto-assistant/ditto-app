import {
  type InfiniteData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  flush,
  onCleanup,
  useContext,
} from "solid-js"
import type { ChatAgent } from "@/api/chatAgents"
import { DittoBackendError, hasErrorStatus } from "@/types/errors"
import { parseDittoErrorResponse } from "@/lib/fetchDittoAPI"
import {
  chatSocketCapabilities,
  chatSocketConnected,
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
} from "@/api/chatSocket"
import {
  type ChatSidebarCounts,
  ChatSidebarCountsSchema,
  chatSidebarCountsUrl,
  chatSidebarItemUrl,
  type ChatSidebarList,
  ChatSidebarListSchema,
  chatSidebarListUrl,
  ChatSidebarMarkReadSchema,
  type ChatSidebarReadAll,
  type ChatSidebarReadAllRequest,
  ChatSidebarReadAllSchema,
  chatSidebarReadAllUrl,
  chatSidebarReadUrl,
  type ChatSidebarSelectedItem,
  ChatSidebarSelectedItemSchema,
  type ChatSidebarUnread,
  ChatSidebarUnreadSchema,
  chatSidebarUnreadUrl,
  dedupeAgents,
  dedupeSessions,
} from "@/api/chatSidebar"
import {
  CreateSessionParams,
  isSearchCardSession,
  Session,
  type SessionList,
  SessionSchema,
  ThreadMetadataSchema,
  UpdateSessionParams,
} from "@/api/sessions"
import { emitAgentRestored, onAgentsGone } from "@/lib/agentGoneEvents"
import { toast } from "@/lib/toast"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { removeChatCards } from "@/components/notifications/notificationList"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { getActiveAuth } from "@/lib/firebase"
import { optimisticMutate } from "@/lib/optimisticMutate"
import { untrackedSettled } from "@/lib/untrackedQueryData"
import { notifyError } from "@/lib/errors"
import { msg, useT } from "@/i18n"
import { getAPIBaseURL } from "@/firebaseConfig"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  applyUpdatedChatAgentToCache,
  CHAT_AGENTS_QUERY_KEY,
} from "@/hooks/useChatAgents"
import {
  clearAgentDirectoryUnread,
  markAgentDirectoryChatRead,
  refreshAgentDirectoryHeads,
} from "@/hooks/useChatAgentDirectory"
import { isOptimisticAgentId } from "@/lib/optimisticAgentCreation"
import { createdSessionIdFor } from "@/lib/optimisticAgentId"
import { CreationRefusedError, settleCreation } from "@/lib/settleCreation"
import {
  confirmOwnThread,
  getSharedAgentForThread,
  isSharedOwnerPending,
} from "@/api/agentShares"
import { requestDeadline } from "@/lib/requestDeadline"
import { registerGraphScopedStateReset } from "@/hooks/activeGraphParam"
import {
  sessionAgentId,
  synthesizeAgentMainThread,
} from "@/components/threads/agentFolders"
import { sharedChatAgent } from "@/components/threads/sharedChatAgent"
import { clearChatSurfaceReturn } from "@/lib/chat/scrollController"
import { noteUnreadableThreadReported } from "@/lib/chat/unreadableThreads"
import { readLocalDraft } from "@/lib/composerDrafts"
import {
  deletedChat,
  type DeletedChat,
  deletedChatFromError,
  markChatDeleted,
} from "@/lib/deletedChats"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { clearThreadTitlePending } from "@/hooks/useThreadTitlePending"
import {
  agentsHomeCountsEpoch,
  agentsHomeSnapshotClearGeneration,
  bumpAgentsHomeCountsEpoch,
  readAgentsHomeSnapshot,
  writeAgentsHomeCountsSnapshot,
} from "@/lib/agentsHomeSnapshot"
import type { JSX } from "@solidjs/web"

const RECENT_PAGE_SIZE = 50
const PINNED_PAGE_SIZE = 10
const UNREAD_PAGE_SIZE = 50
const IGNORED_LANE_SIZE = 1
const MAIN_SESSION_ID = "main"
/**
 * Creating a chat answers in well under a second. The new agent is already on
 * screen by then, looking real, so a request stuck in transit must end: the
 * browser alone can wait minutes on a dead connection (DITTO-4373).
 */
const CREATE_THREAD_TIMEOUT_MS = 30_000
const FIND_CREATED_THREAD_TIMEOUT_MS = 8_000
const SAVE_DESCRIPTION_TIMEOUT_MS = 15_000
const SELECTED_METADATA_MAX_ATTEMPTS = 3
const RECONCILE_RETRY_DELAY_MS = 3_000
const RECONCILE_MAX_RETRIES = 2
const PIN_ERROR_AUTO_CLEAR_MS = 8_000
const supersededPinErrors = new WeakSet<object>()
export const isSupersededPinError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && supersededPinErrors.has(error)
export const CONNECTOR_SESSIONS_RECOVERY_POLL_MS = 60_000

export const connectorSessionsRecoveryInterval = (
  socketConnected: boolean,
  connectorEventsSupported: boolean
): number | false =>
  socketConnected && connectorEventsSupported
    ? false
    : CONNECTOR_SESSIONS_RECOVERY_POLL_MS

const recentSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "recent", ""] as const
const pinnedSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "pinned", ""] as const
const unreadSessionsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "unread", ""] as const
const countsKey = (kgID: string, uid: string) =>
  ["sessions", kgID, uid, "counts", ""] as const
const selectedSessionKey = (kgID: string, uid: string, id: string) =>
  ["sessions", kgID, uid, "selected", id] as const
const searchSessionsKey = (kgID: string, uid: string, q: string) =>
  ["sessions", kgID, uid, "search", q] as const
/**
 * The Archive page's list. It is not under the `["sessions", kgID, uid]` prefix
 * the sidebar lanes share, so writes here must refresh it by name (DITTO-4242).
 * `useDittoQuery` appends the uid to the base key.
 */
export const archivedSessionsBaseKey = (kgID: string | undefined) =>
  ["sessions", "archived", kgID] as const
const archivedSessionsKey = (kgID: string, uid: string) =>
  [...archivedSessionsBaseKey(kgID), uid] as const
type SidebarSearchPageParam = {
  cursor?: string
  pinnedCursor?: string
  agentCursor?: string
  recentDone?: boolean
  pinnedDone?: boolean
  agentsDone?: boolean
}

/** An account/graph scope captured for a write that lands asynchronously. */
export type ThreadWriteScope = {
  uid: string
  kgID: string
  /** Whether the account, graph and account-state version are unchanged. */
  inScope: () => boolean
  /** Patch every loaded copy of the row if still in scope; false if not. */
  patch: (sessionId: string, patch: Partial<Session>) => boolean
}

/** An editor window that is open before the agent it edits has loaded. */
export interface EditingLoad {
  failed: boolean
  retry: () => void
  cancel: () => void
}

interface ThreadContextType {
  activeThreadId: Accessor<string | null>
  setActiveThreadId: (
    id: string | null,
    options?: {
      invalidateConversations?: boolean
      /**
       * The space whose loaded data `id` was resolved from (Main read from
       * that space's directory, say). If its lookup then fails while another
       * space is active, the selection was left behind by a space switch and
       * falls back to Main without an error toast (DITTO-2802). Leave it out
       * for anything the user picked or linked: those failures are reported.
       */
      resolvedIn?: string
    }
  ) => void
  editingSession: Accessor<Session | null>
  /** Also ends a load shown with `setEditingLoad`. */
  setEditingSession: (session: Session | null) => void
  /** The agent the open editor window waits for, if it is still loading. */
  editingLoad: Accessor<EditingLoad | null>
  setEditingLoad: (load: EditingLoad | null) => void
  sessions: Accessor<Session[]>
  isLocallyArchived: (id: string) => boolean
  /** Query has no data yet (disabled or first load) */
  isPending: Accessor<boolean>
  /** First load with no cached data, actively fetching */
  isLoading: Accessor<boolean>
  /** Any fetch in progress (initial or background refetch) */
  isFetching: Accessor<boolean>
  /** Fetching additional thread pages */
  isFetchingNextPage: Accessor<boolean>
  /** Sessions fetch failed (after retries) with no data */
  isError: Accessor<boolean>
  /** Retry the sessions fetch after an error */
  refetchThreads: () => Promise<unknown>
  /** More thread pages are available */
  hasNextPage: Accessor<boolean>
  fetchNextPage: () => Promise<unknown>
  /** More pinned metadata pages are available */
  hasPinnedNextPage: Accessor<boolean>
  isFetchingPinnedNextPage: Accessor<boolean>
  fetchNextPinnedPage: () => Promise<unknown>
  /** Authoritative sidebar counts from the bounded metadata endpoint. */
  sidebarCounts: Accessor<ChatSidebarCounts | null>
  /** Bounded unread metadata rows. */
  unreadSessions: Accessor<Session[]>
  isFetchingUnreadNextPage: Accessor<boolean>
  hasUnreadNextPage: Accessor<boolean>
  fetchNextUnreadPage: () => Promise<unknown>
  /**
   * Agents of the loaded rows only. The backend pages standalone agents for
   * search alone, so older agents are reached through `useThreadSearch`.
   */
  sidebarAgents: Accessor<ChatAgent[]>
  /** Register metadata from server search/lookup before activating an old row. */
  registerThreadMetadata: (
    session: Session,
    agents?: readonly ChatAgent[]
  ) => void
  /** Remove previously registered local metadata (for example when a shared agent is revoked). */
  unregisterThreadMetadata: (sessionId: string, agentId?: string) => void
  /** Selected read frontier from rendered metadata lanes, excluding background unread. */
  selectedReadState: Accessor<{
    sessionId: string
    readToken: string
    unread: boolean
    unreadMessages: number
  } | null>
  /** Mark the selected thread read after its conversation content rendered. */
  acknowledgeSelectedThreadRead: (
    sessionId: string,
    observedToken?: string
  ) => Promise<void>
  /**
   * Re-read the selected row's metadata (read token, unread) after a reply
   * lands, so the open chat can be acknowledged. Metadata only: no lane
   * refetch and no conversation body.
   */
  refreshSelectedThreadMetadata: (
    sessionId: string,
    kgID: string,
    uid: string
  ) => Promise<void>
  /**
   * The agent without the unread replies of the chat open in this tab. Returns
   * `agent` itself when its open chat adds nothing, or when that isn't known.
   */
  withoutOpenChatUnread: (agent: ChatAgent) => ChatAgent
  /** Whether message activity landed after this device last viewed the chat. */
  isThreadUnread: (session: Session) => boolean
  /** Legacy compatibility; selected-content-success ack is preferred. */
  markThreadRead: (sessionId: string, readThrough?: string) => void
  /** Mark any sidebar conversation row read without opening it first. */
  markSidebarThreadRead: (session: Session) => Promise<boolean>
  /** Bulk mark all unread chats read for a provider, agent, apps, or all scope. */
  markAllSidebarRead: (
    request: ChatSidebarReadAllRequest
  ) => Promise<ChatSidebarReadAll | null>
  /** Number of active sessions with unseen message activity. */
  unreadCount: Accessor<number>
  /** Connector threads: when the conversation itself last moved. */
  threadActivityAt: (sessionID: string) => string | undefined
  createThread: (params: CreateSessionParams) => Promise<Session>
  /**
   * Publish an already-persisted title onto every loaded copy of a row.
   *
   * The interactive titler (`POST .../threads/{id}/title`) writes the title
   * server-side, so unlike `updateThread` this sends no PATCH: it only stops
   * the sidebar from showing the writer default until the next sessions read.
   */
  applyThreadTitle: (sessionId: string, title: string) => void
  /**
   * Capture the current account, graph and account-state version for an
   * async write that will land later. Every write through the returned
   * scope's `patch` applies only while that scope is still current, so a
   * late success or rollback started in one account cannot patch another
   * account's copy of the same session id (connector session ids carry no
   * user). Undefined while signed out or before the graph resolves.
   */
  captureThreadWriteScope: () => ThreadWriteScope | undefined
  /** Capture request scope/revisions before fetching remote directory titles. */
  captureDirectoryTitleUpdate: () => (
    rows: readonly { threadId: string; title: string; kgID: string }[]
  ) => void
  updateThread: (
    sessionId: string,
    params: UpdateSessionParams
  ) => Promise<void>
  /**
   * The thread's metadata as stored right now, unparsed. PATCH replaces the
   * metadata, and cached rows hold a shortened copy, so a caller that changes
   * one key must start from this.
   */
  readThreadMetadata: (sessionId: string) => Promise<Record<string, unknown>>
  /** In-place pin failure message for a sidebar row, cleared on retry or scope switch. */
  pinErrorFor: (sessionId: string) => string | undefined
  /** Clear any visible in-place pin failure message for a sidebar row. */
  clearPinError: (sessionId: string) => void
  /** Monotonic per-thread pin write sequence in the active scope. */
  pinWriteSequence: (sessionId: string) => number
  /** `kgID` is the thread's Space when it may not be the open one. */
  deleteThread: (
    sessionId: string,
    options?: { kgID?: string }
  ) => Promise<void>
  /**
   * Drop every loaded copy of a thread the server has already retired (moving
   * a conversation back empties and retires the chat it was in). Sends nothing.
   */
  forgetThread: (sessionId: string) => void
  /**
   * Drop a chat that the server says was deleted somewhere else, such as in
   * another tab. Sends nothing. Returns true when the chat is open with unsent
   * text, and so stays on screen until the person has dealt with that text.
   */
  dropDeletedChat: (
    sessionId: string,
    reason: DeletedChat,
    options?: { kgID?: string }
  ) => boolean
  /** Optimistically bump a session's updatedAt to now (e.g. on message send) */
  touchSession: (sessionId: string) => void
}

// A null default (not undefined) so an optional read outside the provider
// returns null instead of throwing: Solid 2 throws for a missing provider
// only when the context has no default.
const ThreadContext = createContext<ThreadContextType | null>(null)

export function ThreadProvider(props: {
  children: JSX.Element
  directoryOnly?: boolean
}) {
  const [activeThreadId, setActiveThreadIdSignal] = createSignal<string | null>(
    null
  )
  const [editingSession, setLoadedEditingSession] =
    createSignal<Session | null>(null)
  const [editingLoad, setEditingLoad] = createSignal<EditingLoad | null>(null)
  const setEditingSession = (session: Session | null) => {
    setEditingLoad(null)
    setLoadedEditingSession(session)
  }
  const [registeredSessions, setRegisteredSessions] = createSignal<Session[]>(
    []
  )
  // A section keeps its chat IDs even when archived rows leave active lanes.
  // Remember successful writes for unloaded IDs only, within this scope.
  const [localArchives, setLocalArchives] = createSignal(new Set<string>())
  const [registeredAgents, setRegisteredAgents] = createSignal<ChatAgent[]>([])
  // The space whose loaded data the current selection was resolved from, when
  // the caller knows it (see `resolvedIn`). Plain state: only the unreadable
  // effect reads it, after the lookup failed.
  let selectionOrigin: { id: string; kgID: string } | undefined
  // Local revisions order title writes against requests already in flight.
  // Session updatedAt describes activity, so it cannot order title-only syncs.
  // Replacing this state on scope changes also rejects an A → B → A response.
  let titleState = {
    revisions: new Map<string, number>(),
    pending: new Map<string, number>(),
  }
  const titleRevision = (id: string) => titleState.revisions.get(id) ?? 0
  const advanceTitleRevision = (id: string) =>
    titleState.revisions.set(id, titleRevision(id) + 1)
  const resetTitleState = () => {
    titleState = { revisions: new Map(), pending: new Map() }
  }
  let graphScopeVersion = 0
  type PinFlight = {
    confirmedPinned: boolean
    seq: number
    inFlight: number
    anySucceeded: boolean
    tail: Promise<void> | undefined
  }
  let pinFlights = new Map<string, PinFlight>()
  let pinWriteSeqs = new Map<string, number>()
  const pinWriteSequence = (sessionId: string): number =>
    pinWriteSeqs.get(sessionId) ?? 0
  const [pinErrors, setPinErrors] = createSignal<Record<string, string>>({})
  const pinErrorTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const clearPinError = (sessionId: string) => {
    const timer = pinErrorTimers.get(sessionId)
    if (timer !== undefined) {
      clearTimeout(timer)
      pinErrorTimers.delete(sessionId)
    }
    setPinErrors((prev) => {
      if (!(sessionId in prev)) return prev
      const next = { ...prev }
      delete next[sessionId]
      return next
    })
  }
  const clearAllPinErrors = () => {
    for (const timer of pinErrorTimers.values()) clearTimeout(timer)
    pinErrorTimers.clear()
    setPinErrors({})
  }
  const setPinError = (sessionId: string, message: string) => {
    const prevTimer = pinErrorTimers.get(sessionId)
    if (prevTimer !== undefined) clearTimeout(prevTimer)
    setPinErrors((prev) => ({ ...prev, [sessionId]: message }))
    pinErrorTimers.set(
      sessionId,
      setTimeout(() => {
        pinErrorTimers.delete(sessionId)
        setPinErrors((prev) => {
          if (!(sessionId in prev)) return prev
          const next = { ...prev }
          delete next[sessionId]
          return next
        })
      }, PIN_ERROR_AUTO_CLEAR_MS)
    )
  }
  const pinErrorFor = (sessionId: string): string | undefined =>
    pinErrors()[sessionId]
  onCleanup(clearAllPinErrors)
  let settledLaneScope = ""
  const settledLanes = new Map<string, unknown>()
  const queryClient = useQueryClient()
  const t = useT()
  const auth = useAuth()
  const { user, accountScopedStateVersion } = auth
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
  const activeKgID = useActiveGraphKgID()
  const readRequestsInFlight = new Map<string, Promise<boolean>>()
  // A successful mark-read can clear unread without moving the read token, so a
  // metadata response that left the server before the ack carries that same
  // token and would resurrect unread. The token names the frontier: once this
  // device has read through it, a response still calling it unread is stale.
  const locallyReadTokens = new Map<string, string>()
  // Loaded-lane rows whose metadata was invalidated by a background event while
  // viewing another chat; refreshed once when the user returns to that row.
  const staleLaneRows = new Map<string, number>()
  let staleLaneVersion = 0
  // Tracks the last agent-directory unread signature already checked for an
  // open thread so sibling-thread unreads do not loop metadata refetches.
  const agentUnreadReconciled = new Map<string, string>()
  const [reconcileRetryVersion, setReconcileRetryVersion] = createSignal(0)
  let reconcileRetryTimer: ReturnType<typeof setTimeout> | undefined
  let reconcileRetryRowKey = ""
  let reconcileRetryKey = ""
  let reconcileRetryCount = 0
  const clearReconcileRetry = () => {
    if (reconcileRetryTimer !== undefined) {
      clearTimeout(reconcileRetryTimer)
      reconcileRetryTimer = undefined
    }
    reconcileRetryRowKey = ""
    reconcileRetryKey = ""
    reconcileRetryCount = 0
  }
  const [documentVisible, setDocumentVisible] = createSignal(
    typeof document === "undefined" || document.visibilityState === "visible"
  )
  if (typeof document !== "undefined") {
    const handleVisibilityChange = () => {
      setDocumentVisible(document.visibilityState === "visible")
    }
    document.addEventListener("visibilitychange", handleVisibilityChange)
    onCleanup(() => {
      document.removeEventListener("visibilitychange", handleVisibilityChange)
    })
  }
  onCleanup(clearReconcileRetry)

  const sessionEndpoint = (uid: string, kgID: string, sessionId?: string) => {
    const suffix = sessionId ? `/${encodeURIComponent(sessionId)}` : ""
    const url = `${getAPIBaseURL()}/api/v3/users/${uid}/sessions${suffix}`
    if (!kgID) return url
    return `${url}?${new URLSearchParams({ kg: kgID })}`
  }

  createEffect(
    accountScopedStateVersion,
    () => {
      resetTitleState()
      pinFlights = new Map()
      pinWriteSeqs = new Map()
      clearAllPinErrors()
      staleLaneRows.clear()
      agentUnreadReconciled.clear()
      clearReconcileRetry()
      selectionOrigin = undefined
      setActiveThreadIdSignal(null)
      setEditingSession(null)
      setLocalArchives(new Set<string>())
      setRegisteredSessions([])
      setRegisteredAgents([])
    },
    { defer: true }
  )

  const connectorRecoveryInterval = () =>
    connectorSessionsRecoveryInterval(
      chatSocketConnected(),
      chatSocketCapabilities().includes(CONNECTOR_MESSAGE_EVENTS_CAPABILITY)
    )

  const recentQuery = useInfiniteQuery<ChatSidebarList, Error>(() => {
    // One principal for the key, the URL and the token, read in the
    // same reactive snapshot (as useDittoQuery does). Reading `user()`
    // again inside queryFn, and letting the token resolve later still,
    // sent a path naming one account with the other's token when an
    // account switch landed mid-request (DITTO-2482).
    const principal = user()
    return {
      queryKey: recentSessionsKey(activeKgID() ?? "", principal?.uid ?? ""),
      queryFn: async ({ pageParam = "" }) => {
        const uid = principal?.uid
        if (!uid) throw new Error("Not authenticated")
        const kgID = activeKgID()
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        return fetchDittoAPIOrThrow(
          () =>
            chatSidebarListUrl(uid, {
              kgID,
              limit: RECENT_PAGE_SIZE,
              pinnedLimit: IGNORED_LANE_SIZE,
              cursor: pageParam as string,
            }),
          ChatSidebarListSchema,
          { user: principal ?? undefined }
        )
      },
      initialPageParam: "",
      getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
      enabled:
        !props.directoryOnly && !!principal?.uid && activeKgID() !== undefined,
      // A compatible socket delivers both message-row and durable-thread-shell
      // events. Until that capability is negotiated, retain a slow sweep of the
      // bounded recent, unread and counts metadata so a frontend-first rollout or
      // a degraded socket still reveals brand-new connector conversations without
      // a manual reload. The sweep never touches message bodies or read tokens
      // of the selected item.
      refetchInterval: connectorRecoveryInterval(),
      staleTime: 5 * 60 * 1000, // 5 min — show cached threads while refetching
      gcTime: 30 * 60 * 1000, // 30 min — keep threads in cache for offline use
    }
  })

  const pinnedQuery = useInfiniteQuery<ChatSidebarList, Error>(() => {
    const principal = user()
    return {
      queryKey: pinnedSessionsKey(activeKgID() ?? "", principal?.uid ?? ""),
      queryFn: async ({ pageParam = "" }) => {
        const uid = principal?.uid
        if (!uid) throw new Error("Not authenticated")
        const kgID = activeKgID()
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        return fetchDittoAPIOrThrow(
          () =>
            chatSidebarListUrl(uid, {
              kgID,
              limit: IGNORED_LANE_SIZE,
              pinnedLimit: PINNED_PAGE_SIZE,
              pinnedCursor: pageParam as string,
            }),
          ChatSidebarListSchema,
          { user: principal ?? undefined }
        )
      },
      initialPageParam: "",
      getNextPageParam: (lastPage) => lastPage.pinned.nextCursor || undefined,
      enabled:
        !props.directoryOnly && !!principal?.uid && activeKgID() !== undefined,
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
    }
  })

  const unreadQuery = useInfiniteQuery<ChatSidebarUnread, Error>(() => {
    const principal = user()
    return {
      queryKey: unreadSessionsKey(activeKgID() ?? "", principal?.uid ?? ""),
      queryFn: async ({ pageParam = "" }) => {
        const uid = principal?.uid
        if (!uid) throw new Error("Not authenticated")
        const kgID = activeKgID()
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        return fetchDittoAPIOrThrow(
          () =>
            chatSidebarUnreadUrl(uid, {
              kgID,
              limit: UNREAD_PAGE_SIZE,
              cursor: pageParam as string,
            }),
          ChatSidebarUnreadSchema,
          { user: principal ?? undefined }
        )
      },
      initialPageParam: "",
      getNextPageParam: (lastPage) => lastPage.nextCursor || undefined,
      enabled:
        !props.directoryOnly && !!principal?.uid && activeKgID() !== undefined,
      refetchInterval: connectorRecoveryInterval(),
      staleTime: 60 * 1000,
      gcTime: 30 * 60 * 1000,
    }
  })

  const countsQuery = useQuery(() => {
    const principal = user()
    return {
      queryKey: countsKey(activeKgID() ?? "", principal?.uid ?? ""),
      queryFn: async ({ signal }) => {
        const uid = principal?.uid
        if (!uid) throw new Error("Not authenticated")
        const kgID = activeKgID()
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        const clearGen = agentsHomeSnapshotClearGeneration(uid)
        const epochAtStart = agentsHomeCountsEpoch(uid, kgID)
        const counts = await fetchDittoAPIOrThrow(
          () => chatSidebarCountsUrl(uid, kgID),
          ChatSidebarCountsSchema,
          { user: principal ?? undefined, signal }
        )
        if (
          !signal?.aborted &&
          agentsHomeSnapshotClearGeneration(uid) === clearGen &&
          agentsHomeCountsEpoch(uid, kgID) === epochAtStart &&
          getActiveAuth().currentUser?.uid === uid &&
          counts &&
          Array.isArray(counts.providers)
        ) {
          writeAgentsHomeCountsSnapshot(uid, kgID, counts)
        }
        return counts
      },
      enabled:
        !props.directoryOnly && !!principal?.uid && activeKgID() !== undefined,
      refetchInterval: connectorRecoveryInterval(),
      staleTime: 60 * 1000,
      gcTime: 30 * 60 * 1000,
      retry: false,
    }
  })

  const selectedQuery = useQuery(() => {
    const principal = user()
    return {
      queryKey: selectedSessionKey(
        activeKgID() ?? "",
        principal?.uid ?? "",
        selectedSessionId()
      ),
      queryFn: async ({ signal }) => {
        const uid = principal?.uid
        const selected = selectedSessionId()
        if (!uid || !selected) throw new Error("No selected thread")
        const kgID = activeKgID()
        if (kgID === undefined)
          throw new Error("Workspace scope is not resolved")
        const observedTitleRevision = titleRevision(selected)
        const observedToken = cachedSessionById(selected)?.readToken
        const result = await fetchDittoAPIOrThrow(
          () => chatSidebarItemUrl(uid, selected, kgID),
          ChatSidebarSelectedItemSchema,
          { signal, user: principal ?? undefined }
        )
        // A cancelled fetch's result is discarded by the query; do no more work.
        if (signal.aborted || user()?.uid !== uid || activeKgID() !== kgID)
          return result
        const current = cachedSessionById(selected)
        if (current && current.readToken !== observedToken)
          return { ...result, item: current }
        const item = withLocalRead(uid, kgID, {
          ...result.item,
          ...(current && titleRevision(selected) !== observedTitleRevision
            ? { title: current.title }
            : {}),
        })
        if (current && item.title !== current.title)
          advanceTitleRevision(selected)
        return { ...result, item }
      },
      // Without global lanes, keep ONE selected metadata item live. Registered
      // creation/search/agent-directory snapshots cannot refresh server-generated
      // titles or read tokens on invalidation. Its own cached item must never
      // switch this query off.
      enabled:
        !!principal?.uid &&
        activeKgID() !== undefined &&
        !isOptimisticAgentId(selectedSessionId()) &&
        // A chat shared with this account is in its owner's directory, so this
        // one has no item for it. The shared list decides who may open it.
        !(
          activeKgID() === "" && getSharedAgentForThread(selectedSessionId())
        ) &&
        (props.directoryOnly || !loadedLaneSessionById(selectedSessionId())),
      staleTime: 5 * 60 * 1000,
      gcTime: 30 * 60 * 1000,
      retry: false,
    }
  })

  const setActiveThreadId = (
    id: string | null,
    options: { invalidateConversations?: boolean; resolvedIn?: string } = {}
  ) => {
    // Selecting a chat is an explicit "take me to the newest message", so it
    // drops any remembered leave-and-return position — including a re-select of
    // the thread that is already active. See chat-scroll.ts.
    clearChatSurfaceReturn()
    if (id !== activeThreadId()) clearReconcileRetry()
    selectionOrigin =
      id !== null && options.resolvedIn !== undefined
        ? { id, kgID: options.resolvedIn }
        : undefined
    setActiveThreadIdSignal(id)
    // Opening a real thread abandons any not-yet-created agent thread the user
    // started from a write icon; nothing was persisted, so nothing to clean up.
    if (id !== null) clearPendingAgentThread()
    // Switching threads is now invalidation-FREE by default: the conversations
    // query is keyed by [conversations, uid, kgID, sessionId], so changing the
    // active thread re-keys to that thread's own cache entry on its own —
    // refetchOnMount:true then serves the cache when fresh or refetches when
    // stale. The old unconditional invalidateQueries(["conversations", uid])
    // forced a refetch of the just-re-keyed query on EVERY switch (the duplicate
    // in-flight request / lost caching). Callers that genuinely need a forced
    // refresh can opt in with invalidateConversations:true; that's scoped to the
    // newly-active key so it never nukes sibling threads' caches.
    if (options.invalidateConversations !== true) return
    const uid = user()?.uid
    if (uid) {
      queryClient.invalidateQueries({
        queryKey: ["conversations", uid, activeKgID(), id ?? "main"],
      })
    }
  }

  /**
   * An open chat that is gone, but has unsent text: leaving it would take the
   * text off the screen, with no chat in the sidebar to get back to it. The
   * composer says what happened and offers Copy instead (DITTO-5440).
   */
  const keepForUnsentText = (
    id: string,
    reason: DeletedChat = "unknown"
  ): boolean => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return false
    if (deletedChat(uid, kgID, id)) {
      markChatDeleted(uid, kgID, id, reason)
      return true
    }
    const draft = readLocalDraft({
      accountVersion: accountScopedStateVersion(),
      uid,
      agentID: id,
      kgID,
    })
    if (!draft?.prompt.trim()) return false
    markChatDeleted(uid, kgID, id, reason)
    return true
  }

  // The selected item lookup is the one request that asks the server whether
  // an unloaded selection exists in this workspace. A 404/403 there (a link to
  // a deleted chat, an id from another space or account) means every surface
  // reading the active thread would keep asking for it, and a send would go
  // to it. Fall back to Main and say why, with the reference (DITTO-2150).
  createEffect(
    () => {
      const id = activeThreadId()
      if (!id || selectedQuery.status !== "error") return undefined
      // Not in this directory, but the shared list can still have it: stay until
      // that is known.
      if (
        activeKgID() === "" &&
        (getSharedAgentForThread(id) || isSharedOwnerPending(id))
      )
        return undefined
      const error = selectedQuery.error
      return hasErrorStatus(error, 404) || hasErrorStatus(error, 403)
        ? { id, error }
        : undefined
    },
    (unreadable) => {
      if (!unreadable || activeThreadId() !== unreadable.id) return
      if (loadedLaneSessionById(unreadable.id)) return
      if (
        hasErrorStatus(unreadable.error, 404) &&
        keepForUnsentText(unreadable.id)
      ) {
        noteUnreadableThreadReported(unreadable.id)
        return
      }
      const origin = selectionOrigin
      setActiveThreadId(null)
      // A selection resolved from ANOTHER space's data (DITTO-2802: Main read
      // from the directory of the space being left) is not a broken link the
      // user followed: falling back to this space's Main is the whole answer,
      // and "Couldn't open that chat" would blame a chat they never asked for
      // here. Only the resolver knows where an id came from, so a selection
      // without an origin (a link, a row, a deep link to another space's
      // chat) and one resolved in this space still say why.
      // Either way the chat was handled here, so the socket's refusal of its
      // topic must not add a generic notice of its own.
      noteUnreadableThreadReported(unreadable.id)
      if (origin?.id === unreadable.id && origin.kgID !== activeKgID()) return
      notifyError(unreadable.error, t, {
        operation: t(msg("Couldn't open that chat")),
        where: "Chat",
        id: `chat-unreadable-${unreadable.id}`,
        transient: true,
      })
    }
  )

  // A shared chat opened by a link has no row in this account's lanes. Its name
  // comes from the shared list, for as long as it is open and shared.
  const openShared = createMemo(
    () => {
      const id = activeThreadId()
      const shared = getSharedAgentForThread(id)
      return shared && shared.mainThreadId === id ? shared : undefined
    },
    { equals: (a, b) => a?.id === b?.id && a?.name === b?.name }
  )
  function openSharedAgent(kgID: string): ChatAgent[] {
    const shared = kgID === "" ? openShared() : undefined
    return shared ? [sharedChatAgent(shared)] : []
  }

  // A chat in this account's directory never waits for the shared list.
  createEffect(
    () => {
      const id = activeThreadId()
      const uid = user()?.uid
      if (!id || !uid || activeKgID() !== "") return undefined
      void selectedQuery.dataUpdatedAt
      void recentQuery.dataUpdatedAt
      void pinnedQuery.dataUpdatedAt
      return loadedLaneSessionById(id) ||
        queryClient.getQueryData(selectedSessionKey("", uid, id))
        ? { id, uid }
        : undefined
    },
    (own) => {
      if (own) confirmOwnThread(own.id)
    }
  )

  onCleanup(
    registerGraphScopedStateReset(() => {
      graphScopeVersion += 1
      resetTitleState()
      pinFlights = new Map()
      pinWriteSeqs = new Map()
      clearAllPinErrors()
      staleLaneRows.clear()
      agentUnreadReconciled.clear()
      clearReconcileRetry()
      selectionOrigin = undefined
      setActiveThreadIdSignal(null)
      setEditingSession(null)
      setLocalArchives(new Set<string>())
      setRegisteredSessions([])
      setRegisteredAgents([])
      clearPendingAgentThread()
      clearThreadTitlePending()
    })
  )

  const createThread = async (
    params: CreateSessionParams
  ): Promise<Session> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const kgID = activeKgID()
    if (kgID === undefined) throw new Error("Workspace scope is not resolved")
    const signal = requestDeadline(CREATE_THREAD_TIMEOUT_MS)
    const request = async () => {
      const res = await fetchWithDittoHeaders(sessionEndpoint(uid, kgID), {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: params.title || "",
          thoughtTrainItems: params.thoughtTrainItems || [],
          ...(params.metadata ? { metadata: params.metadata } : {}),
          ...(params.clientRequestID
            ? { clientRequestID: params.clientRequestID }
            : {}),
          allowedTools: params.allowedTools || [],
          ...(params.welcome ? { welcome: true } : {}),
        }),
      })
      // A gateway can answer 5xx after the chat was made; a 4xx never does.
      if (!res.ok)
        throw res.status >= 400 && res.status < 500
          ? new CreationRefusedError("Failed to create thread")
          : new Error("Failed to create thread")
      return SessionSchema.parse(await res.json())
    }
    const answer = request().catch((error: unknown) => {
      // A lost or broken answer doesn't mean the chat wasn't made: show it if
      // it was.
      queryClient.invalidateQueries({
        queryKey: recentSessionsKey(kgID, uid),
        exact: true,
      })
      void refreshAgentDirectoryHeads(queryClient)
      if (!signal?.aborted) throw error
      // Some browsers reject with a plain AbortError instead of the reason.
      throw signal.reason
    })
    const { clientRequestID } = params
    const session = await (clientRequestID
      ? settleCreation(answer, () =>
          findCreatedThread(uid, kgID, clientRequestID)
        )
      : answer)
    await saveNewThreadDescription(uid, kgID, session, params.metadata)
    // A brand-new agent is unpinned and has no unread counts yet, so only the
    // recent lane, authoritative counts, and page 1 of the agent directory need
    // refreshing (avoiding redundant pinned/unread refetches and multi-page
    // directory churn).
    queryClient.invalidateQueries({
      queryKey: recentSessionsKey(kgID, uid),
      exact: true,
    })
    queryClient.invalidateQueries({
      queryKey: countsKey(kgID, uid),
      exact: true,
    })
    void refreshAgentDirectoryHeads(queryClient)
    if (user()?.uid === uid && activeKgID() === kgID) {
      registerThreadMetadata(session)
      if (!kgID) confirmOwnThread(session.id)
    }
    return session
  }

  /**
   * The chat this create request made, or undefined if it isn't there (yet).
   * Throws when the server couldn't say.
   */
  const findCreatedThread = async (
    uid: string,
    kgID: string,
    clientRequestID: string
  ): Promise<Session | undefined> => {
    // Another account is signed in now; it can't read this one's chats.
    if (user()?.uid !== uid) return undefined
    const res = await fetchWithDittoHeaders(
      sessionEndpoint(uid, kgID, createdSessionIdFor(clientRequestID)),
      { signal: requestDeadline(FIND_CREATED_THREAD_TIMEOUT_MS) }
    )
    if (res.status === 404) return undefined
    if (!res.ok) throw new Error("Failed to look for the created thread")
    return SessionSchema.parse(await res.json())
  }

  /**
   * Creating a thread uses its description for the greeting only and does not
   * store it, so save it the way Edit agent does (DITTO-4168). The agent exists
   * by now: a failure here is reported, never thrown, or the caller would drop
   * an agent that was created.
   */
  const saveNewThreadDescription = async (
    uid: string,
    kgID: string,
    session: Session,
    requested: CreateSessionParams["metadata"]
  ) => {
    const description = requested?.description
    if (typeof description !== "string" || !description.trim()) return
    if (session.metadata?.description === description) return
    if (user()?.uid !== uid) return
    // PATCH replaces the metadata, so keep what creation stored in it.
    const metadata = { ...session.metadata, description }
    const saved = await fetchWithDittoHeaders(
      sessionEndpoint(uid, kgID, session.id),
      {
        method: "PATCH",
        signal: requestDeadline(SAVE_DESCRIPTION_TIMEOUT_MS),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metadata }),
      }
    ).then(
      (res) => res.ok,
      () => false
    )
    if (saved) session.metadata = metadata
    else if (user()?.uid === uid)
      toast.error(
        t(msg("The description wasn't saved. Add it again from Edit agent."))
      )
  }

  const applyThreadTitle = (sessionId: string, title: string) => {
    const trimmed = title.trim()
    if (!sessionId || trimmed === "") return
    advanceTitleRevision(sessionId)
    patchSidebarSession(sessionId, { title: trimmed })
  }

  const captureThreadWriteScope = (): ThreadWriteScope | undefined => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return undefined
    const accountVersion = accountScopedStateVersion()
    const graphVersion = graphScopeVersion
    const inScope = () =>
      user()?.uid === uid &&
      activeKgID() === kgID &&
      accountScopedStateVersion() === accountVersion &&
      graphScopeVersion === graphVersion
    return {
      uid,
      kgID,
      inScope,
      patch: (sessionId, patch) => {
        if (!sessionId || !inScope()) return false
        patchSidebarSession(sessionId, patch)
        return true
      },
    }
  }

  const captureDirectoryTitleUpdate = () => {
    const uid = user()?.uid
    const kgID = activeKgID()
    const accountVersion = accountScopedStateVersion()
    const state = titleState
    const revisions = new Map(state.revisions)
    // A fetch begun during PATCH may see the previous server title even if
    // PATCH completes before that fetch does; keep it ineligible throughout.
    const pending = new Set(state.pending.keys())
    return (
      rows: readonly { threadId: string; title: string; kgID: string }[]
    ) => {
      if (
        !uid ||
        kgID === undefined ||
        user()?.uid !== uid ||
        activeKgID() !== kgID ||
        accountScopedStateVersion() !== accountVersion ||
        titleState !== state
      )
        return
      for (const row of rows) {
        if (
          row.kgID !== kgID ||
          pending.has(row.threadId) ||
          state.pending.has(row.threadId) ||
          titleRevision(row.threadId) !== (revisions.get(row.threadId) ?? 0)
        )
          continue
        const title = row.title.trim()
        const current = cachedSessionById(row.threadId)
        if (!title || !current || current.title === title) continue
        advanceTitleRevision(row.threadId)
        patchSidebarSession(row.threadId, { title })
      }
    }
  }

  const cachedPinnedFor = (
    kgID: string,
    uid: string,
    sessionId: string,
    fallback: boolean
  ): boolean => {
    const direct = cachedSessionById(sessionId)
    if (direct) return Boolean(direct.pinned)
    const lanes = queryClient.getQueriesData<InfiniteData<ChatSidebarList>>({
      queryKey: ["sessions", kgID, uid],
      predicate: (query) =>
        ["recent", "pinned", "search", "app-scoped"].includes(
          String(query.queryKey[3])
        ),
    })
    for (const [, data] of lanes) {
      if (!data) continue
      for (const page of data.pages) {
        const hit =
          page.pinned.items.find((s) => s.id === sessionId) ??
          page.items.find((s) => s.id === sessionId)
        if (hit) return Boolean(hit.pinned)
      }
    }
    return fallback
  }

  const readThreadMetadata = async (
    sessionId: string
  ): Promise<Record<string, unknown>> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const kgID = activeKgID()
    if (kgID === undefined) throw new Error("Workspace scope is not resolved")
    const res = await fetchWithDittoHeaders(
      sessionEndpoint(uid, kgID, sessionId)
    )
    if (!res.ok) throw new Error("Failed to read thread")
    const stored = ThreadMetadataSchema.parse(await res.json())
    // A deleted agent can still be read. Say so before anything is written for
    // it. Main can't be deleted, whatever its row says.
    if (
      stored.status === "deleted" &&
      sessionId !== "main" &&
      !sessionId.startsWith("main:")
    ) {
      dropDeletedChat(sessionId, "agent", { kgID })
      throw new DittoBackendError({
        status: 410,
        code: "agent_deleted",
        message: "The agent was deleted",
      })
    }
    return stored.metadata ?? {}
  }

  /** Why an edit failed. A chat deleted somewhere else leaves the lists too. */
  const failedThreadUpdate = async (
    res: Response,
    sessionId: string,
    scope: { uid: string; kgID: string }
  ): Promise<Error> => {
    let error = new Error("Failed to update thread")
    if (res.status !== 410) return error
    error = parseDittoErrorResponse(res, await res.text().catch(() => ""))
    const reason = deletedChatFromError(error)
    if (reason && user()?.uid === scope.uid)
      dropDeletedChat(sessionId, reason, { kgID: scope.kgID })
    return error
  }

  const updateThread = async (
    sessionId: string,
    params: UpdateSessionParams
  ): Promise<void> => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const kgID = activeKgID()
    if (kgID === undefined) throw new Error("Workspace scope is not resolved")
    const isPinOnly =
      params.pinned !== undefined &&
      params.title === undefined &&
      params.status === undefined &&
      params.allowedTools === undefined &&
      params.metadata === undefined
    if (isPinOnly) {
      const scope = captureThreadWriteScope()
      if (!scope) throw new Error("Workspace scope is not resolved")
      const nextPinned = Boolean(params.pinned)
      clearPinError(sessionId)
      const flights = pinFlights
      const seqs = pinWriteSeqs
      let flight = flights.get(sessionId)
      if (!flight) {
        flight = {
          confirmedPinned: cachedPinnedFor(
            scope.kgID,
            scope.uid,
            sessionId,
            !nextPinned
          ),
          seq: 0,
          inFlight: 0,
          anySucceeded: false,
          tail: undefined,
        }
        flights.set(sessionId, flight)
      }
      const mySeq = ++flight.seq
      seqs.set(sessionId, (seqs.get(sessionId) ?? 0) + 1)
      flight.inFlight += 1
      const prevTail = flight.tail
      let releaseTail!: () => void
      flight.tail = new Promise<void>((resolve) => {
        releaseTail = resolve
      })
      let rolledBackOutOfScope = false
      try {
        await optimisticMutate(
          () => {
            // Cancel in-flight sidebar reads so stale server data cannot overwrite
            // the optimistic pin state before this PATCH settles.
            void queryClient.cancelQueries({
              queryKey: ["sessions", scope.kgID, scope.uid],
            })
            scope.patch(sessionId, { pinned: nextPinned })
            return () => {
              if (flight.seq !== mySeq) return
              if (scope.inScope()) {
                scope.patch(sessionId, { pinned: flight.confirmedPinned })
                setPinError(
                  sessionId,
                  nextPinned
                    ? t(msg("Pin did not stick. Try again."))
                    : t(msg("Unpin did not stick. Try again."))
                )
                flush()
              } else {
                // Scope changed while the PATCH was in flight: restore the
                // captured scope's own cached sidebar entries without touching
                // the active scope's UI, registered rows, or error banner.
                rolledBackOutOfScope = true
                patchSidebarCacheForScope(scope.kgID, scope.uid, sessionId, {
                  pinned: flight.confirmedPinned,
                })
              }
            }
          },
          async () => {
            if (prevTail) await prevTail
            const res = await fetchWithDittoHeaders(
              sessionEndpoint(scope.uid, scope.kgID, sessionId),
              {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(params),
              }
            )
            if (!res.ok) throw await failedThreadUpdate(res, sessionId, scope)
            flight.confirmedPinned = nextPinned
            flight.anySucceeded = true
            if (flight.seq !== mySeq || !scope.inScope()) return
            await queryClient.cancelQueries({
              queryKey: selectedSessionKey(scope.kgID, scope.uid, sessionId),
              exact: true,
            })
            if (flight.seq !== mySeq || !scope.inScope()) return
            scope.patch(sessionId, { pinned: nextPinned })
          }
        )
      } catch (error) {
        if (
          flight.seq !== mySeq &&
          typeof error === "object" &&
          error !== null
        ) {
          supersededPinErrors.add(error)
        }
        throw error
      } finally {
        releaseTail()
        flight.inFlight -= 1
        if (flight.inFlight === 0) {
          if (flights.get(sessionId) === flight) flights.delete(sessionId)
          if (flight.anySucceeded || rolledBackOutOfScope) {
            queryClient.invalidateQueries({
              queryKey: ["sessions", scope.kgID, scope.uid],
              refetchType: scope.inScope() ? "active" : "none",
            })
          }
        }
      }
      return
    }
    const accountVersion = accountScopedStateVersion()
    // These fields are persisted directly by PATCH. Keep the same snapshot
    // for the request and the local metadata update after it succeeds.
    const patch: Partial<Session> = {
      ...(params.title !== undefined ? { title: params.title } : {}),
      ...(params.status !== undefined ? { status: params.status } : {}),
      ...(params.pinned !== undefined ? { pinned: params.pinned } : {}),
    }
    const state = titleState
    const inScope = () =>
      user()?.uid === uid &&
      activeKgID() === kgID &&
      titleState === state &&
      accountScopedStateVersion() === accountVersion
    if (params.title !== undefined) {
      state.pending.set(sessionId, (state.pending.get(sessionId) ?? 0) + 1)
    }
    let succeeded = false
    try {
      const res = await fetchWithDittoHeaders(
        sessionEndpoint(uid, kgID, sessionId),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params),
        }
      )
      if (!res.ok) throw await failedThreadUpdate(res, sessionId, { uid, kgID })
      succeeded = true
      if (params.status === "active") emitAgentRestored(sessionId)
      if (!inScope()) return
      await queryClient.cancelQueries({
        queryKey: selectedSessionKey(kgID, uid, sessionId),
        exact: true,
      })
      if (!inScope()) return
      // Directory-only mode has no active global lane to refetch. Publish
      // successful edits to every loaded copy, including registered rows.
      if (patch.status === "archived" || patch.status === "active") {
        setLocalArchives((previous) => {
          const next = new Set(previous)
          if (patch.status === "archived") next.add(sessionId)
          else next.delete(sessionId)
          return next
        })
      }
      patchSidebarSession(sessionId, patch)
      patchAgentFromMainThread(kgID, uid, sessionId, params)
      if (patch.status !== undefined && patch.status !== "active") {
        pruneRegisteredSession(sessionId, kgID, uid)
      }
    } finally {
      if (params.title !== undefined) {
        const remaining = (state.pending.get(sessionId) ?? 1) - 1
        if (remaining) state.pending.set(sessionId, remaining)
        else state.pending.delete(sessionId)
        // Failed attempts did not write a title. A successful write fences
        // every read already in flight, including one begun during PATCH.
        if (succeeded)
          state.revisions.set(
            sessionId,
            (state.revisions.get(sessionId) ?? 0) + 1
          )
      }
      if (succeeded) {
        // Always mark the persisted scope stale, but an abandoned scope must
        // not cancel/refetch a new generation's request under the same key.
        queryClient.invalidateQueries({
          queryKey: ["sessions", kgID, uid],
          refetchType: inScope() ? "active" : "none",
        })
        if (params.status !== undefined) {
          refreshArchivedSessions(kgID, uid, {
            removedId: params.status === "archived" ? undefined : sessionId,
            refetchType: inScope() ? "active" : "none",
          })
        }
      }
    }
  }

  const touchSession = (sessionId: string) => {
    const uid = user()?.uid
    if (!uid) return
    const activityAt = new Date().toISOString()
    patchSidebarSession(sessionId, {
      updatedAt: activityAt,
      lastActivityAt: activityAt,
    })
  }

  function cachedSessionById(id: string): Session | null {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return null
    const rawSelected = queryClient.getQueryData<ChatSidebarSelectedItem>(
      selectedSessionKey(kgID, uid, id)
    )?.item
    const selected = rawSelected?.id === id ? rawSelected : null
    const lane = loadedLaneSessionById(id)
    const registered = registeredSessionById(id)
    // The displayed selected metadata and its read frontier must agree.
    // Registered rows are provisional snapshots (e.g. synthesized agent main
    // threads) that lack server read tokens, so real lane/selected rows take
    // precedence over them.
    return props.directoryOnly
      ? (selected ?? lane ?? registered)
      : (lane ?? selected ?? registered)
  }

  // A row kept fresh by a loaded server lane (recent or pinned).
  function loadedLaneSessionById(id: string): Session | null {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return null
    return (
      loadedLaneSessions(kgID, uid).find((session) => session.id === id) ?? null
    )
  }

  function registeredSessionById(id: string): Session | null {
    return registeredSessions().find((session) => session.id === id) ?? null
  }

  function cachedDirectoryStateFor(
    kgID: string,
    uid: string,
    session: Session
  ): { hasDirectory: boolean; agent: ChatAgent | null } {
    const agentId = sessionAgentId(session)
    const matches = (agent: ChatAgent) =>
      agent.id === agentId ||
      (agent.mainThreadId !== "" && agent.mainThreadId === session.id)
    const base = listLane(kgID, uid, [
      "sessions",
      kgID,
      uid,
      "agent-directory",
      "",
    ])
    const hasDirectory = !!base
    if (base) {
      for (const page of base.pages) {
        const hit = page.agents.find(matches)
        if (hit) return { hasDirectory: true, agent: hit }
      }
    }
    const queries = queryClient.getQueriesData<InfiniteData<ChatSidebarList>>({
      queryKey: ["sessions", kgID, uid, "agent-directory"],
    })
    for (const [key, data] of queries) {
      if (key[4] === "" || !data) continue
      for (const page of data.pages) {
        const hit = page.agents.find(matches)
        if (hit) return { hasDirectory: true, agent: hit }
      }
    }
    return { hasDirectory, agent: null }
  }

  function cachedDirectoryAgentFor(
    kgID: string,
    uid: string,
    session: Session
  ): ChatAgent | null {
    return cachedDirectoryStateFor(kgID, uid, session).agent
  }

  /**
   * An agent takes its name and description from its main thread, so saving
   * them on that thread renames the agent too. The sidebar draws the cached
   * agent, not the thread, and re-reading a long directory page by page can be
   * slow or fail: carry the saved values over now (DITTO-4104).
   */
  function patchAgentFromMainThread(
    kgID: string,
    uid: string,
    sessionId: string,
    params: UpdateSessionParams
  ) {
    // The server keeps the agent's name when the thread's title is blank.
    const name = params.title?.trim() ? params.title : undefined
    const description = params.metadata?.description
    if (name === undefined && description === undefined) return
    const cached = [
      ...queryClient
        .getQueriesData<InfiniteData<ChatSidebarList>>({
          queryKey: ["sessions", kgID, uid, "agent-directory"],
        })
        .flatMap(
          ([, data]) => data?.pages.flatMap((page) => page.agents) ?? []
        ),
      ...queryClient
        .getQueriesData<{ agents: ChatAgent[] }>({
          queryKey: [CHAT_AGENTS_QUERY_KEY],
        })
        .flatMap(([, data]) => data?.agents ?? []),
    ]
    const agent = cached.find(
      (candidate) =>
        candidate.mainThreadId === sessionId && (candidate.kgId || "") === kgID
    )
    if (!agent) return
    applyUpdatedChatAgentToCache(
      queryClient,
      {
        ...agent,
        ...(name !== undefined ? { name } : {}),
        ...(description !== undefined
          ? { metadata: { ...agent.metadata, description } }
          : {}),
      },
      uid
    )
    queryClient.invalidateQueries({ queryKey: [CHAT_AGENTS_QUERY_KEY] })
  }

  function agentUnreadSignature(agent: ChatAgent): string {
    return JSON.stringify([agent.unreadChats ?? 0, agent.unreadMessages ?? 0])
  }

  function selectedSessionId() {
    return activeThreadId() ?? MAIN_SESSION_ID
  }

  // `sessions()` feeds always-mounted chrome (contacts, thread list, TopBar).
  // Never read the Solid Query resource there: a successful read registers the
  // nearest Suspense owner, and a later lane reset remounts the whole shell.
  // Read the cache instead. A reset clears a lane's data BEFORE Solid Query
  // publishes its pending flag, so keep the lane's last settled pages until the
  // replacement lands. Retention is keyed by uid, graph and account-state
  // version, so rows never survive into another account or organization.
  function settledLane<T>(
    kgID: string,
    uid: string,
    key: readonly unknown[],
    read: () => T | undefined
  ): T | undefined {
    const scope = JSON.stringify([uid, kgID, accountScopedStateVersion()])
    if (scope !== settledLaneScope) {
      settledLaneScope = scope
      settledLanes.clear()
    }
    const lane = String(key[3])
    const cached = read()
    if (cached === undefined) {
      if (queryClient.getQueryState(key)?.status === "pending") {
        return settledLanes.get(lane) as T | undefined
      }
      settledLanes.delete(lane)
      return undefined
    }
    settledLanes.set(lane, cached)
    return cached
  }

  function listLane(kgID: string, uid: string, key: readonly unknown[]) {
    return settledLane(kgID, uid, key, () =>
      queryClient.getQueryData<InfiniteData<ChatSidebarList>>(key)
    )
  }

  function unreadLane(kgID: string, uid: string) {
    const key = unreadSessionsKey(kgID, uid)
    return settledLane(kgID, uid, key, () =>
      queryClient.getQueryData<InfiniteData<ChatSidebarUnread>>(key)
    )
  }

  function loadedLaneSessions(kgID: string, uid: string): Session[] {
    const pinned = listLane(kgID, uid, pinnedSessionsKey(kgID, uid))
    const recent = listLane(kgID, uid, recentSessionsKey(kgID, uid))
    return [
      ...(pinned?.pages.flatMap((page) => page.pinned.items) ?? []),
      ...(recent?.pages.flatMap((page) => page.items) ?? []),
    ]
  }

  function collectSessionsFromCache(kgID: string, uid: string): Session[] {
    const selected = queryClient.getQueryData<ChatSidebarSelectedItem>(
      selectedSessionKey(kgID, uid, selectedSessionId())
    )
    const selectedItems =
      selected && selected.item.id !== MAIN_SESSION_ID ? [selected.item] : []
    return dedupeSessions([
      ...(props.directoryOnly ? selectedItems : []),
      ...loadedLaneSessions(kgID, uid),
      ...(!props.directoryOnly ? selectedItems : []),
      ...registeredSessions(),
      ...openSharedAgent(kgID).map(synthesizeAgentMainThread),
    ])
  }

  function collectAgentsFromCache(kgID: string, uid: string): ChatAgent[] {
    // Reuse the bounded identity directory without waking any recent lane.
    const directory = listLane(kgID, uid, [
      "sessions",
      kgID,
      uid,
      "agent-directory",
      "",
    ])
    const pinned = listLane(kgID, uid, pinnedSessionsKey(kgID, uid))
    const recent = listLane(kgID, uid, recentSessionsKey(kgID, uid))
    const unread = unreadLane(kgID, uid)
    const selected = queryClient.getQueryData<ChatSidebarSelectedItem>(
      selectedSessionKey(kgID, uid, selectedSessionId())
    )
    return dedupeAgents([
      ...(directory?.pages.flatMap((page) => page.agents) ?? []),
      ...(pinned?.pages.flatMap((page) => page.agents) ?? []),
      ...(recent?.pages.flatMap((page) => page.agents) ?? []),
      ...(unread?.pages.flatMap((page) => page.agents) ?? []),
      ...(selected?.agents ?? []),
      ...registeredAgents(),
      ...openSharedAgent(kgID),
    ])
  }

  function patchSidebarCacheForScope(
    kgID: string,
    uid: string,
    sessionId: string,
    patch: Partial<Session>
  ) {
    const applyListPatch = (old: InfiniteData<ChatSidebarList> | undefined) => {
      // Returning unchanged data still marks a TanStack query fresh. Leave
      // unrelated lanes untouched so a newly created, not-yet-loaded child
      // cannot cancel the invalidation that will bring it into the list.
      if (
        !old?.pages.some(
          (page) =>
            page.items.some((session) => session.id === sessionId) ||
            page.pinned.items.some((session) => session.id === sessionId)
        )
      )
        return undefined
      return {
        ...old,
        pages: old.pages.map((page) => ({
          ...page,
          items: page.items.map((s) =>
            s.id === sessionId ? { ...s, ...patch } : s
          ),
          pinned: {
            ...page.pinned,
            items: page.pinned.items.map((s) =>
              s.id === sessionId ? { ...s, ...patch } : s
            ),
          },
        })),
      }
    }
    queryClient.setQueriesData<InfiniteData<ChatSidebarList>>(
      {
        queryKey: ["sessions", kgID, uid],
        predicate: (query) =>
          ["recent", "pinned", "search", "app-scoped"].includes(
            String(query.queryKey[3])
          ),
      },
      applyListPatch
    )
    queryClient.setQueryData<ChatSidebarSelectedItem>(
      selectedSessionKey(kgID, uid, sessionId),
      (old) => (old ? { ...old, item: { ...old.item, ...patch } } : old)
    )
  }

  function patchSidebarSession(sessionId: string, patch: Partial<Session>) {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return
    patchSidebarCacheForScope(kgID, uid, sessionId, patch)
    setRegisteredSessions((sessions) =>
      sessions.map((session) =>
        session.id === sessionId ? { ...session, ...patch } : session
      )
    )
  }

  function selectedRowKey(uid: string, kgID: string, sessionId: string) {
    return JSON.stringify([uid, kgID, sessionId])
  }

  function withLocalRead(uid: string, kgID: string, item: Session): Session {
    if (
      !item.readToken ||
      locallyReadTokens.get(selectedRowKey(uid, kgID, item.id)) !==
        item.readToken
    )
      return item
    return { ...item, unread: false, unreadMessages: 0 }
  }

  async function acknowledgeSelectedThreadRead(
    sessionId: string,
    observedToken?: string
  ) {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return
    if (!sessionId || selectedSessionId() !== sessionId) return
    const session = cachedSessionById(sessionId)
    const readToken = observedToken ?? session?.readToken
    if (!readToken) return
    if (session?.readToken !== readToken) return
    if (
      !session.unread &&
      !(session.unreadMessages && session.unreadMessages > 0)
    )
      return
    const provider = session.metadata?.provider
    const agentId =
      cachedDirectoryAgentFor(kgID, uid, session)?.id ?? sessionAgentId(session)
    const unreadBefore = Math.max(
      session.unreadMessages ?? 0,
      session.unread ? 1 : 0
    )
    const requestKey = `${uid}\u0000${kgID}\u0000${sessionId}\u0000${readToken}`
    if (readRequestsInFlight.has(requestKey)) return
    const pending = (async (): Promise<boolean> => {
      try {
        const response = await fetchWithDittoHeaders(
          `${getAPIBaseURL()}${chatSidebarReadUrl(uid, sessionId, kgID, provider)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ readToken }),
          }
        )
        if (!response.ok) throw new Error("Failed to mark thread read")
        const data: unknown = await response.json()
        const marked = ChatSidebarMarkReadSchema.parse(data)
        // Invalidation only cancels refetches that already have cached data.
        // Cancel explicitly so a first item GET cannot undo this successful ack.
        await queryClient.cancelQueries({
          queryKey: selectedSessionKey(kgID, uid, sessionId),
          exact: true,
        })
        if (user()?.uid !== uid || activeKgID() !== kgID) {
          queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
          return true
        }
        // The server persisted this read even if the user switched chats while
        // the request was in flight. Update that row's cache by identity so a
        // quick return cannot show the stale unread state again.
        const latest = cachedSessionById(sessionId)
        if (latest?.readToken !== readToken) {
          // The chat moved on during the request, so how much of it is still
          // unread is the server's to say: cancel any pre-ack counts fetch and
          // re-read the directory's head rather than subtract the count
          // captured before it.
          bumpAgentsHomeCountsEpoch(uid, kgID)
          await queryClient.cancelQueries({
            queryKey: countsKey(kgID, uid),
            exact: true,
          })
          void refreshAgentDirectoryHeads(queryClient)
          queryClient.invalidateQueries({
            queryKey: selectedSessionKey(kgID, uid, sessionId),
          })
          queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
          queryClient.invalidateQueries({
            queryKey: unreadSessionsKey(kgID, uid),
          })
          return true
        }
        bumpAgentsHomeCountsEpoch(uid, kgID)
        await queryClient.cancelQueries({
          queryKey: countsKey(kgID, uid),
          exact: true,
        })
        if (user()?.uid !== uid || activeKgID() !== kgID) {
          queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
          return true
        }
        markAgentDirectoryChatRead(
          queryClient,
          { kgID, uid },
          agentId,
          unreadBefore
        )
        if (unreadBefore > 0) {
          const providerKey = provider?.trim().toLowerCase() ?? ""
          queryClient.setQueryData<ChatSidebarCounts>(
            countsKey(kgID, uid),
            (old) => {
              if (!old) return old
              const providers = providerKey
                ? old.providers.map((entry) =>
                    entry.provider.toLowerCase() === providerKey
                      ? {
                          ...entry,
                          unread: Math.max(0, (entry.unread ?? 0) - 1),
                          unreadMessages: Math.max(
                            0,
                            (entry.unreadMessages ?? 0) - unreadBefore
                          ),
                        }
                      : entry
                  )
                : old.providers
              return {
                ...old,
                providers,
                unreadTotal: Math.max(0, (old.unreadTotal ?? 0) - 1),
                unreadMessages: Math.max(
                  0,
                  (old.unreadMessages ?? 0) - unreadBefore
                ),
              }
            }
          )
          const updatedCounts = queryClient.getQueryData<ChatSidebarCounts>(
            countsKey(kgID, uid)
          )
          if (updatedCounts && getActiveAuth().currentUser?.uid === uid) {
            writeAgentsHomeCountsSnapshot(uid, kgID, updatedCounts)
          }
        }
        const rowKey = selectedRowKey(uid, kgID, sessionId)
        const updatedAgent = cachedDirectoryAgentFor(kgID, uid, session)
        if (
          updatedAgent &&
          ((updatedAgent.unreadMessages ?? 0) > 0 ||
            (updatedAgent.unreadChats ?? 0) > 0)
        ) {
          agentUnreadReconciled.set(rowKey, agentUnreadSignature(updatedAgent))
        } else {
          agentUnreadReconciled.delete(rowKey)
        }
        locallyReadTokens.set(rowKey, readToken)
        if (marked.item?.id === sessionId) {
          patchSidebarSession(sessionId, marked.item)
        } else {
          patchSidebarSession(sessionId, {
            unread: false,
            unreadMessages: marked.unreadMessages ?? 0,
          })
        }
        queryClient.invalidateQueries({
          queryKey: selectedSessionKey(kgID, uid, sessionId),
        })
        queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
        queryClient.invalidateQueries({
          queryKey: unreadSessionsKey(kgID, uid),
        })
        return true
      } finally {
        readRequestsInFlight.delete(requestKey)
      }
    })()
    readRequestsInFlight.set(requestKey, pending)
    await pending
  }

  // A finished reply changes the selected row's read token. When that row
  // already sits in a loaded lane the selected-item query is disabled, so
  // invalidating it does nothing and the open chat keeps a stale frontier (and
  // shows unread) until the recent lane refreshes. Fetch the one item instead.
  //
  // Tokens are opaque, so a response that raced a cache write cannot be
  // ordered against it. Re-read rather than drop it, a bounded number of times.
  // Calls in the same tick join the running request; a call arriving later may
  // stand for a newer reply, so it earns one trailing re-read. Once fetched, the
  // metadata still belongs to its row even if the user selected another one.
  const selectedMetadataRefreshes = new Map<
    string,
    { rerun: boolean; joinable: boolean; done: Promise<boolean> }
  >()
  async function refreshSelectedThreadMetadataInternal(
    sessionId: string,
    kgID: string,
    uid: string
  ): Promise<boolean> {
    if (!sessionId) return false
    if (
      user()?.uid !== uid ||
      activeKgID() !== kgID ||
      selectedSessionId() !== sessionId ||
      !cachedSessionById(sessionId)
    ) {
      // A row in a loaded lane has its selected-item query disabled, so
      // invalidating selectedSessionKey does nothing when the user returns.
      // Remember that its lane copy is stale and re-read it on return.
      if (
        user()?.uid === uid &&
        activeKgID() === kgID &&
        loadedLaneSessions(kgID, uid).some((row) => row.id === sessionId)
      ) {
        staleLaneRows.set(
          selectedRowKey(uid, kgID, sessionId),
          ++staleLaneVersion
        )
      }
      // Not the open, cached row: an enabled selected-item query (if any)
      // owns its own refresh.
      await queryClient.invalidateQueries({
        queryKey: selectedSessionKey(kgID, uid, sessionId),
      })
      return false
    }
    const requestKey = selectedRowKey(uid, kgID, sessionId)
    const running = selectedMetadataRefreshes.get(requestKey)
    if (running) {
      if (!running.joinable) running.rerun = true
      return running.done
    }
    const refresh = {
      rerun: false,
      joinable: true,
      done: Promise.resolve(false),
    }
    selectedMetadataRefreshes.set(requestKey, refresh)
    queueMicrotask(() => {
      refresh.joinable = false
    })
    const state = titleState
    const accountVersion = accountScopedStateVersion()
    const inScope = () =>
      user()?.uid === uid &&
      activeKgID() === kgID &&
      titleState === state &&
      accountScopedStateVersion() === accountVersion
    refresh.done = (async () => {
      try {
        for (
          let attempt = 0;
          attempt < SELECTED_METADATA_MAX_ATTEMPTS;
          attempt++
        ) {
          refresh.rerun = false
          const observedTitleRevision = titleRevision(sessionId)
          const observed = cachedSessionById(sessionId)
          if (!inScope() || !observed) return false
          const fresh = await fetchDittoAPIOrThrow(
            () => chatSidebarItemUrl(uid, sessionId, kgID),
            ChatSidebarSelectedItemSchema,
            { expectedUserID: uid }
          )
          if (!inScope()) return false
          const current = cachedSessionById(sessionId)
          if (!current) return false
          if (current.readToken === observed.readToken) {
            const item = withLocalRead(uid, kgID, {
              ...fresh.item,
              ...(titleRevision(sessionId) !== observedTitleRevision
                ? { title: current.title }
                : {}),
            })
            if (item.title !== current.title) advanceTitleRevision(sessionId)
            staleLaneRows.delete(requestKey)
            patchSidebarSession(sessionId, item)
            if (!refresh.rerun) return true
          }
        }
        return false
      } finally {
        selectedMetadataRefreshes.delete(requestKey)
      }
    })()
    return refresh.done
  }

  async function refreshSelectedThreadMetadata(
    sessionId: string,
    kgID: string,
    uid: string
  ): Promise<void> {
    await refreshSelectedThreadMetadataInternal(sessionId, kgID, uid)
  }

  // Subscribe to cache writes for this scope's lanes: dataUpdatedAt can repeat
  // when two writes land in the same millisecond, and a reset must re-run the
  // projections even though no observer timestamp advances.
  // Query observers can notify synchronously while their options are computed.
  const [sidebarCacheVersion, setSidebarCacheVersion] = createSignal(0, {
    ownedWrite: true,
  })
  const unsubscribeSidebarCache = queryClient
    .getQueryCache()
    .subscribe((event) => {
      if (event.type !== "updated" && event.type !== "removed") return
      // Fetch-start notifications do not change lane data. Feeding them back
      // into the selected query's enabled computation restarts its own fetch.
      if (event.type === "updated" && event.action.type === "fetch") return
      const key = event.query.queryKey
      if (
        key.length === 5 &&
        key[0] === "sessions" &&
        key[1] === activeKgID() &&
        key[2] === user()?.uid
      ) {
        setSidebarCacheVersion((version) => version + 1)
      }
    })
  onCleanup(unsubscribeSidebarCache)
  // Kept copies of opened agents sit outside the cache: drop the ones that
  // were archived, moved or merged, or they still count as namesakes.
  onCleanup(
    onAgentsGone((agentIds) =>
      setRegisteredAgents((agents) =>
        agents.filter((agent) => !agentIds.includes(agent.id))
      )
    )
  )

  const sortedSessions = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sidebarCacheVersion()
    void recentQuery.dataUpdatedAt
    void pinnedQuery.dataUpdatedAt
    void selectedQuery.dataUpdatedAt
    void unreadQuery.dataUpdatedAt

    if (!uid || kgID === undefined) return []

    return collectSessionsFromCache(kgID, uid)
  })

  const sidebarAgents = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sidebarCacheVersion()
    void recentQuery.dataUpdatedAt
    void pinnedQuery.dataUpdatedAt
    void selectedQuery.dataUpdatedAt
    void unreadQuery.dataUpdatedAt
    if (!uid || kgID === undefined) return []
    return collectAgentsFromCache(kgID, uid)
  })

  const unreadSessions = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sidebarCacheVersion()
    void unreadQuery.dataUpdatedAt
    if (!uid || kgID === undefined) return []
    const cached = unreadLane(kgID, uid)
    return dedupeSessions(cached?.pages.flatMap((page) => page.items) ?? [])
  })

  const sidebarCounts = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void countsQuery.dataUpdatedAt
    if (kgID === undefined) return null
    if (uid && countsQuery.status === "success") {
      return (
        queryClient.getQueryData<ChatSidebarCounts>(countsKey(kgID, uid)) ??
        null
      )
    }
    const snapshotUid = uid || bootSnapshotUid()
    if (snapshotUid) {
      return readAgentsHomeSnapshot(snapshotUid, kgID)?.counts ?? null
    }
    return null
  })

  const selectedReadState = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    void sidebarCacheVersion()
    void recentQuery.dataUpdatedAt
    void pinnedQuery.dataUpdatedAt
    void selectedQuery.dataUpdatedAt
    if (!uid || kgID === undefined) return null
    const sessionId = selectedSessionId()
    const session = cachedSessionById(sessionId)
    if (!session?.readToken) return null
    return {
      sessionId,
      readToken: session.readToken,
      unread: !!session.unread,
      unreadMessages: session.unreadMessages ?? 0,
    }
  })

  const isThreadUnread = (session: Session): boolean =>
    !isSearchCardSession(session) &&
    (!!session.unread || (session.unreadMessages ?? 0) > 0)

  // A reply in the open chat is on screen, but the server counts it as unread
  // until this tab has acknowledged it, and the agent's refreshed row can land
  // first: an unread "1" then flashed on the chat being read (DITTO-5378).
  // Count only the agent's other chats instead. The unread lane names them, so
  // this needs no guess about which refresh arrived first. Without the whole
  // lane the agent's own count stands.
  const withoutOpenChatUnread = (agent: ChatAgent): ChatAgent => {
    if (!agent.unreadMessages && !agent.unreadChats) return agent
    const uid = user()?.uid
    const kgID = activeKgID()
    void sidebarCacheVersion()
    void unreadQuery.dataUpdatedAt
    if (!uid || kgID === undefined || !documentVisible()) return agent
    const sessionId = selectedSessionId()
    // The open main chat can go by "main" as well as by its thread's id.
    const ownMain = (id: string) =>
      id === agent.mainThreadId ||
      (agent.kind === "main" && id === MAIN_SESSION_ID)
    const mainIsOpen = ownMain(sessionId)
    const open = cachedSessionById(sessionId)
    if (!mainIsOpen && (!open || sessionAgentId(open) !== agent.id))
      return agent
    const lane = unreadLane(kgID, uid)
    if (!lane || lane.pages.at(-1)?.nextCursor) return agent
    const others = dedupeSessions(
      lane.pages.flatMap((page) => page.items)
    ).filter(
      (session) =>
        session.id !== sessionId &&
        (ownMain(session.id)
          ? !mainIsOpen
          : sessionAgentId(session) === agent.id)
    )
    const unreadChats = Math.min(agent.unreadChats ?? 0, others.length)
    const unreadMessages = Math.min(
      agent.unreadMessages ?? 0,
      others.reduce(
        (total, session) => total + Math.max(1, session.unreadMessages ?? 0),
        0
      )
    )
    return unreadChats === (agent.unreadChats ?? 0) &&
      unreadMessages === (agent.unreadMessages ?? 0)
      ? agent
      : { ...agent, unreadChats, unreadMessages }
  }

  // Reconcile a cached open row whose read state is stale — either because a
  // background event landed while viewing another chat, or because the agent
  // directory refreshed with unread activity ahead of a 5-minute lane/selected
  // cache. Read all reactive dependencies in the compute function.
  createEffect(
    () => {
      const uid = user()?.uid
      const kgID = activeKgID()
      const sessionId = selectedSessionId()
      const fetchStatus = selectedQuery.fetchStatus
      const visible = documentVisible()
      void reconcileRetryVersion()
      void sidebarCacheVersion()
      void recentQuery.dataUpdatedAt
      void pinnedQuery.dataUpdatedAt
      void selectedQuery.dataUpdatedAt
      if (!uid || kgID === undefined || !sessionId || !visible) return null
      if (fetchStatus !== "idle") return null
      const lane = loadedLaneSessionById(sessionId)
      const rawSelected = queryClient.getQueryData<ChatSidebarSelectedItem>(
        selectedSessionKey(kgID, uid, sessionId)
      )?.item
      const selected = rawSelected?.id === sessionId ? rawSelected : null
      const session = props.directoryOnly
        ? (selected ?? lane)
        : (lane ?? selected)
      // A purely registered placeholder (no lane row, no selected cache) is
      // already fetched by `selectedQuery`; do not issue a duplicate GET.
      if (!session) return null
      const rowKey = selectedRowKey(uid, kgID, sessionId)
      const { hasDirectory, agent } = cachedDirectoryStateFor(
        kgID,
        uid,
        session
      )
      const agentHasUnread =
        !!agent &&
        ((agent.unreadMessages ?? 0) > 0 || (agent.unreadChats ?? 0) > 0)
      const signature = agentHasUnread ? agentUnreadSignature(agent) : null
      const staleLaneToken = staleLaneRows.get(rowKey) ?? null
      const fromStaleLane = staleLaneToken !== null
      if (!fromStaleLane) {
        if (isThreadUnread(session)) return null
        if (!hasDirectory) return null
        if (!signature) {
          agentUnreadReconciled.delete(rowKey)
          if (
            reconcileRetryRowKey === rowKey &&
            !selectedMetadataRefreshes.has(rowKey)
          ) {
            clearReconcileRetry()
          }
          return null
        }
        if (agentUnreadReconciled.get(rowKey) === signature) return null
      }
      const conditionKey = JSON.stringify([rowKey, staleLaneToken, signature])
      if (
        (reconcileRetryTimer !== undefined ||
          reconcileRetryCount > RECONCILE_MAX_RETRIES) &&
        reconcileRetryKey === conditionKey
      ) {
        return null
      }
      return {
        uid,
        kgID,
        sessionId,
        rowKey,
        conditionKey,
        staleLaneToken,
        signature,
      }
    },
    (pending) => {
      if (!pending) return
      const state = titleState
      const accountVersion = accountScopedStateVersion()
      if (reconcileRetryKey !== pending.conditionKey) {
        clearReconcileRetry()
        reconcileRetryRowKey = pending.rowKey
        reconcileRetryKey = pending.conditionKey
      }
      if (
        pending.staleLaneToken !== null &&
        staleLaneRows.get(pending.rowKey) === pending.staleLaneToken
      ) {
        staleLaneRows.delete(pending.rowKey)
      }
      if (pending.signature !== null) {
        agentUnreadReconciled.set(pending.rowKey, pending.signature)
      }
      const restoreIfUnchanged = () => {
        if (
          titleState !== state ||
          accountScopedStateVersion() !== accountVersion
        )
          return
        if (
          pending.staleLaneToken !== null &&
          !staleLaneRows.has(pending.rowKey)
        ) {
          staleLaneRows.set(pending.rowKey, pending.staleLaneToken)
        }
        if (
          pending.signature !== null &&
          agentUnreadReconciled.get(pending.rowKey) === pending.signature
        ) {
          agentUnreadReconciled.delete(pending.rowKey)
        }
        if (
          user()?.uid === pending.uid &&
          activeKgID() === pending.kgID &&
          selectedSessionId() === pending.sessionId &&
          reconcileRetryKey === pending.conditionKey &&
          reconcileRetryTimer === undefined
        ) {
          if (reconcileRetryCount < RECONCILE_MAX_RETRIES) {
            reconcileRetryCount += 1
            reconcileRetryTimer = setTimeout(() => {
              reconcileRetryTimer = undefined
              if (
                titleState === state &&
                accountScopedStateVersion() === accountVersion &&
                user()?.uid === pending.uid &&
                activeKgID() === pending.kgID &&
                selectedSessionId() === pending.sessionId
              ) {
                setReconcileRetryVersion((version) => version + 1)
              }
            }, RECONCILE_RETRY_DELAY_MS)
          } else {
            reconcileRetryCount = RECONCILE_MAX_RETRIES + 1
          }
        }
      }
      void refreshSelectedThreadMetadataInternal(
        pending.sessionId,
        pending.kgID,
        pending.uid
      ).then(
        (patched) => {
          if (patched) {
            if (reconcileRetryKey === pending.conditionKey)
              clearReconcileRetry()
          } else {
            restoreIfUnchanged()
          }
        },
        (error: unknown) => {
          if (hasErrorStatus(error, 404) || hasErrorStatus(error, 403)) {
            if (reconcileRetryKey === pending.conditionKey)
              clearReconcileRetry()
            return
          }
          restoreIfUnchanged()
        }
      )
    }
  )

  const markThreadRead = (sessionId: string): void => {
    const session = cachedSessionById(sessionId)
    if (!session?.readToken) return
    void acknowledgeSelectedThreadRead(sessionId, session.readToken)
  }

  const markSidebarThreadRead = async (session: Session): Promise<boolean> => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined || !session.id) return false
    const cached = cachedSessionById(session.id) ?? session
    let readToken = cached.readToken
    let provider = cached.metadata?.provider
    if (!readToken) {
      try {
        const fetched = await fetchDittoAPIOrThrow(
          chatSidebarItemUrl(uid, session.id, kgID),
          ChatSidebarSelectedItemSchema,
          { user: user() ?? undefined }
        )
        readToken = fetched.item.readToken
        provider = fetched.item.metadata?.provider ?? provider
      } catch {
        return false
      }
    }
    if (!readToken) return false
    const requestKey = `${uid}\u0000${kgID}\u0000${session.id}\u0000${readToken}`
    const existing = readRequestsInFlight.get(requestKey)
    if (existing) return existing
    const agentId = sessionAgentId(cached)
    const unreadBefore = cached.unreadMessages ?? 0
    const pending = (async (): Promise<boolean> => {
      try {
        const response = await fetchWithDittoHeaders(
          `${getAPIBaseURL()}${chatSidebarReadUrl(uid, session.id, kgID, provider)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ readToken }),
          }
        )
        if (!response.ok) throw new Error("Failed to mark thread read")
        const data: unknown = await response.json()
        const marked = ChatSidebarMarkReadSchema.parse(data)
        if (user()?.uid !== uid || activeKgID() !== kgID) return true
        await queryClient.cancelQueries({
          queryKey: selectedSessionKey(kgID, uid, session.id),
          exact: true,
        })
        if (user()?.uid !== uid || activeKgID() !== kgID) return true
        const latestCached = cachedSessionById(session.id)
        const advanced = Boolean(
          latestCached?.readToken && latestCached.readToken !== readToken
        )
        if (!advanced) {
          markAgentDirectoryChatRead(
            queryClient,
            { kgID, uid },
            agentId,
            unreadBefore
          )
          locallyReadTokens.set(
            selectedRowKey(uid, kgID, session.id),
            readToken
          )
          if (marked.item?.id === session.id) {
            patchSidebarSession(session.id, marked.item)
          } else {
            patchSidebarSession(session.id, {
              unread: false,
              unreadMessages: marked.unreadMessages ?? 0,
            })
          }
        } else {
          void refreshAgentDirectoryHeads(queryClient)
        }
        queryClient.invalidateQueries({
          queryKey: selectedSessionKey(kgID, uid, session.id),
        })
        queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
        queryClient.invalidateQueries({
          queryKey: unreadSessionsKey(kgID, uid),
        })
        return true
      } finally {
        readRequestsInFlight.delete(requestKey)
      }
    })()
    readRequestsInFlight.set(requestKey, pending)
    return pending
  }

  const markAllSidebarRead = async (
    request: ChatSidebarReadAllRequest
  ): Promise<ChatSidebarReadAll | null> => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return null
    const response = await fetchWithDittoHeaders(
      `${getAPIBaseURL()}${chatSidebarReadAllUrl(uid, kgID)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      }
    )
    if (!response.ok) {
      throw new Error("Failed to mark chats as read")
    }
    const raw: unknown = await response.json()
    const parsed = ChatSidebarReadAllSchema.parse(raw)
    if (user()?.uid !== uid || activeKgID() !== kgID) return parsed
    const currentSelectedId = activeThreadId()
    if (currentSelectedId) {
      await queryClient.cancelQueries({
        queryKey: selectedSessionKey(kgID, uid, currentSelectedId),
        exact: true,
      })
      if (user()?.uid !== uid || activeKgID() !== kgID) return parsed
    }

    const connectorProviders = new Set([
      "telegram",
      "whatsapp",
      "slack",
      "discord",
      "googlemessages",
      "groupme",
    ])
    const normalizedProvider = request.provider?.trim().toLowerCase() ?? ""
    const targetAgentId = request.agentId?.trim() ?? ""
    const matchesSession = (session: Session): boolean => {
      const provider = (
        session.metadata?.provider ??
        session.metadata?.source ??
        "ditto"
      )
        .toString()
        .toLowerCase()
      if (request.scope === "all") return true
      if (request.scope === "apps") return connectorProviders.has(provider)
      if (request.scope === "provider") return provider === normalizedProvider
      if (request.scope === "agent") {
        const sid = sessionAgentId(session)
        return (
          sid === targetAgentId ||
          (targetAgentId === "main" &&
            (session.id === "main" || sid === "main"))
        )
      }
      return false
    }

    // Optimistically clear matching sessions across loaded sidebar lanes.
    queryClient.setQueriesData<InfiniteData<ChatSidebarList>>(
      {
        queryKey: ["sessions", kgID, uid],
        predicate: (query) =>
          ["recent", "pinned", "search", "app-scoped"].includes(
            String(query.queryKey[3])
          ),
      },
      (old) => {
        if (!old) return old
        let changed = false
        const pages = old.pages.map((page) => {
          const items = page.items.map((item) => {
            if (
              !matchesSession(item) ||
              (!item.unread && !(item.unreadMessages ?? 0))
            )
              return item
            changed = true
            return { ...item, unread: false, unreadMessages: 0 }
          })
          const pinnedItems = page.pinned.items.map((item) => {
            if (
              !matchesSession(item) ||
              (!item.unread && !(item.unreadMessages ?? 0))
            )
              return item
            changed = true
            return { ...item, unread: false, unreadMessages: 0 }
          })
          return {
            ...page,
            items,
            pinned: { ...page.pinned, items: pinnedItems },
          }
        })
        return changed ? { ...old, pages } : undefined
      }
    )

    const clearGen = agentsHomeSnapshotClearGeneration(uid)
    bumpAgentsHomeCountsEpoch(uid, kgID)
    await queryClient.cancelQueries({
      queryKey: countsKey(kgID, uid),
      exact: true,
    })

    // Optimistically zero matching provider counts without losing unrepresented totals (e.g. Router).
    queryClient.setQueryData<ChatSidebarCounts>(countsKey(kgID, uid), (old) => {
      if (!old) return old
      let clearedChats = 0
      let clearedMessages = 0
      const providers = old.providers.map((entry) => {
        const key = entry.provider.toLowerCase()
        const shouldClear =
          request.scope === "all" ||
          (request.scope === "apps" && connectorProviders.has(key)) ||
          (request.scope === "provider" && key === normalizedProvider)
        if (!shouldClear) return entry
        clearedChats += entry.unread ?? 0
        clearedMessages += entry.unreadMessages ?? 0
        return { ...entry, unread: 0, unreadMessages: 0 }
      })
      if (request.scope === "all") {
        return {
          ...old,
          providers,
          unreadTotal: 0,
          unreadMessages: 0,
        }
      }
      if (request.scope === "agent") {
        const deltaChats = Math.max(0, parsed.markedChats ?? 0)
        const deltaMessages = Math.max(0, parsed.markedMessages ?? 0)
        if (deltaChats === 0 && deltaMessages === 0) return old
        return {
          ...old,
          unreadTotal: Math.max(0, (old.unreadTotal ?? 0) - deltaChats),
          unreadMessages: Math.max(
            0,
            (old.unreadMessages ?? 0) - deltaMessages
          ),
        }
      }
      if (clearedChats === 0 && clearedMessages === 0) return old
      return {
        ...old,
        providers,
        unreadTotal: Math.max(0, (old.unreadTotal ?? 0) - clearedChats),
        unreadMessages: Math.max(
          0,
          (old.unreadMessages ?? 0) - clearedMessages
        ),
      }
    })
    const updatedCounts = queryClient.getQueryData<ChatSidebarCounts>(
      countsKey(kgID, uid)
    )
    if (updatedCounts && agentsHomeSnapshotClearGeneration(uid) === clearGen) {
      writeAgentsHomeCountsSnapshot(uid, kgID, updatedCounts)
    }

    if (request.scope === "all") {
      clearAgentDirectoryUnread(queryClient, { kgID, uid })
    } else if (request.scope === "agent" && targetAgentId) {
      clearAgentDirectoryUnread(
        queryClient,
        { kgID, uid },
        {
          agentId: targetAgentId,
        }
      )
    }

    if (currentSelectedId) {
      queryClient.invalidateQueries({
        queryKey: selectedSessionKey(kgID, uid, currentSelectedId),
      })
    }
    queryClient.invalidateQueries({ queryKey: countsKey(kgID, uid) })
    queryClient.invalidateQueries({ queryKey: unreadSessionsKey(kgID, uid) })
    void refreshAgentDirectoryHeads(queryClient)
    return parsed
  }

  const unreadCount = (): number => {
    // Prefer live authoritative counts when available. If /counts fails while
    // the live unread lane succeeded, trust the live unread lane instead of an
    // older persisted snapshot; otherwise fall back to snapshot counts on cold
    // or offline boot.
    if (user()?.uid && countsQuery.status === "success") {
      const liveCounts = sidebarCounts()
      if (liveCounts) return liveCounts.unreadTotal
    }
    if (unreadQuery.status === "success") {
      return unreadSessions().filter((session) => isThreadUnread(session))
        .length
    }
    return sidebarCounts()?.unreadTotal ?? 0
  }

  const threadActivityAt = (sessionID: string): string | undefined =>
    cachedSessionById(sessionID)?.lastActivityAt

  /**
   * Refresh the Archive page's list after a write changed what belongs in it.
   * `removedId` leaves the loaded list at once, so a failed or slow refetch
   * cannot keep offering a row that is already gone.
   */
  const refreshArchivedSessions = (
    kgID: string,
    uid: string,
    options: { removedId?: string; refetchType?: "active" | "none" } = {}
  ) => {
    const queryKey = archivedSessionsKey(kgID, uid)
    const { removedId, refetchType = "active" } = options
    if (removedId !== undefined) {
      queryClient.setQueryData<SessionList>(queryKey, (old) =>
        old?.items.some((session) => session.id === removedId)
          ? {
              ...old,
              items: old.items.filter((session) => session.id !== removedId),
            }
          : undefined
      )
    }
    queryClient.invalidateQueries({ queryKey, exact: true, refetchType })
  }

  const deleteThread: ThreadContextType["deleteThread"] = async (
    sessionId,
    options
  ) => {
    const uid = user()?.uid
    if (!uid) throw new Error("Not authenticated")
    const kgID = options?.kgID ?? activeKgID()
    if (kgID === undefined) throw new Error("Workspace scope is not resolved")
    const response = await fetchWithDittoHeaders(
      sessionEndpoint(uid, kgID, sessionId),
      {
        method: "DELETE",
      }
    )
    if (!response.ok) throw new Error("Failed to delete thread")
    pruneRegisteredSession(sessionId, kgID, uid)
    if (
      user()?.uid === uid &&
      activeKgID() === kgID &&
      activeThreadId() === sessionId
    ) {
      setActiveThreadIdSignal(null) // back to main thread
    }
    queryClient.invalidateQueries({ queryKey: ["sessions", kgID, uid] })
    // Agent pickers list agents from here; a deleted main thread is its agent.
    queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
    refreshArchivedSessions(kgID, uid, { removedId: sessionId })
    removeChatCards(kgID, sessionId)
    // Drop only the deleted thread's feed; every other thread's cache is still
    // valid and refetching all of them made the next few switches cold.
    queryClient.removeQueries({
      queryKey: ["conversations", uid, kgID, sessionId],
    })
  }

  const forgetThread = (sessionId: string): void => {
    const uid = user()?.uid
    const kgID = activeKgID()
    if (!uid || kgID === undefined) return
    pruneRegisteredSession(sessionId, kgID, uid)
    removeChatCards(kgID, sessionId)
    removeFromLoadedLanes(sessionId, kgID, uid)
    queryClient.invalidateQueries({ queryKey: ["sessions", kgID, uid] })
    queryClient.removeQueries({
      queryKey: ["conversations", uid, kgID, sessionId],
    })
  }

  const dropDeletedChat: ThreadContextType["dropDeletedChat"] = (
    sessionId,
    reason,
    options
  ) => {
    const uid = user()?.uid
    const kgID = options?.kgID ?? activeKgID()
    if (!uid || kgID === undefined) return false
    const open = activeKgID() === kgID && activeThreadId() === sessionId
    const kept = open && keepForUnsentText(sessionId, reason)
    // The caller says what happened, so "Couldn't open that chat" must not
    // follow when its lookup fails.
    if (open) noteUnreadableThreadReported(sessionId)
    pruneRegisteredSession(sessionId, kgID, uid, { keepOpen: kept })
    removeChatCards(kgID, sessionId)
    removeFromLoadedLanes(sessionId, kgID, uid)
    queryClient.invalidateQueries({ queryKey: ["sessions", kgID, uid] })
    queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
    refreshArchivedSessions(kgID, uid, { removedId: sessionId })
    if (!kept)
      queryClient.removeQueries({
        queryKey: ["conversations", uid, kgID, sessionId],
      })
    return kept
  }

  function removeFromLoadedLanes(
    sessionId: string,
    kgID: string,
    uid: string
  ): void {
    // The lanes are read from the cache, and invalidating only marks them
    // stale: the retired row would stay on screen until a refetch succeeded,
    // and for good while offline. Take it out of the loaded lanes now.
    queryClient.setQueriesData<InfiniteData<ChatSidebarList>>(
      {
        queryKey: ["sessions", kgID, uid],
        predicate: (query) =>
          ["recent", "pinned", "search", "app-scoped"].includes(
            String(query.queryKey[3])
          ),
      },
      (old) => {
        const holds = (items: readonly Session[]) =>
          items.some((session) => session.id === sessionId)
        // Unchanged data would still mark the query fresh and cancel the
        // refetch below, so lanes without the row are left untouched.
        if (
          !old?.pages.some(
            (page) => holds(page.items) || holds(page.pinned.items)
          )
        )
          return undefined
        const without = (items: Session[]) =>
          items.filter((session) => session.id !== sessionId)
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            items: without(page.items),
            pinned: { ...page.pinned, items: without(page.pinned.items) },
          })),
        }
      }
    )
  }

  const registerThreadMetadata = (
    session: Session,
    agents: readonly ChatAgent[] = []
  ) => {
    // Keep a new agent beside its placeholder here: dedupeSessions/dedupeAgents
    // would drop it, and the placeholder is unregistered next. Readers dedupe.
    setRegisteredSessions((previous) => [
      session,
      ...previous.filter(({ id }) => id !== session.id),
    ])
    if (agents.length > 0) {
      const added = new Set(agents.map(({ id }) => id))
      setRegisteredAgents((previous) => [
        ...agents,
        ...previous.filter(({ id }) => !added.has(id)),
      ])
    }
  }

  const unregisterThreadMetadata = (sessionId: string, agentId?: string) => {
    setRegisteredSessions((previous) =>
      previous.filter((session) => session.id !== sessionId)
    )
    if (agentId) {
      setRegisteredAgents((previous) =>
        previous.filter((agent) => agent.id !== agentId)
      )
    }
    // Use a functional updater: in Solid 2, a preceding setActiveThreadId(realId)
    // is deferred until flush, so reading activeThreadId() here still returns
    // the outgoing optimisticId and would overwrite the real agent back to null.
    setActiveThreadIdSignal((current) =>
      current === sessionId ? null : current
    )
  }

  // A row registered from search sits outside every server lane, so no lane
  // refetch can drop it. Remove it once it is deleted or leaves `active`.
  function pruneRegisteredSession(
    sessionId: string,
    kgID: string,
    uid: string,
    options: { keepOpen?: boolean } = {}
  ) {
    if (user()?.uid !== uid || activeKgID() !== kgID) return
    setRegisteredSessions((sessions) =>
      sessions.filter((session) => session.id !== sessionId)
    )
    // Its agent goes with its main chat. Left behind, it still counts as a
    // namesake, and a new agent with the same name shows a code after it.
    setRegisteredAgents((agents) =>
      agents.filter((agent) => (agent.mainThreadId || agent.id) !== sessionId)
    )
    if (options.keepOpen) return
    setActiveThreadIdSignal((current) =>
      current === sessionId ? null : current
    )
    queryClient.removeQueries({
      queryKey: selectedSessionKey(kgID, uid, sessionId),
      exact: true,
    })
  }

  const refetchThreads = async () => {
    if (props.directoryOnly) {
      await queryClient.invalidateQueries({
        queryKey: ["sessions", activeKgID() ?? "", user()?.uid ?? ""],
      })
      return
    }
    await Promise.all([
      recentQuery.refetch(),
      pinnedQuery.refetch(),
      countsQuery.refetch(),
      unreadQuery.refetch(),
    ])
  }

  return (
    <ThreadContext
      value={{
        activeThreadId,
        setActiveThreadId,
        editingSession,
        setEditingSession,
        editingLoad,
        setEditingLoad,
        sessions: sortedSessions,
        isLocallyArchived: (id) => localArchives().has(id),
        isPending: () =>
          !props.directoryOnly &&
          (recentQuery.isPending || pinnedQuery.isPending),
        isLoading: () => recentQuery.isLoading || pinnedQuery.isLoading,
        isFetching: () =>
          recentQuery.isFetching ||
          pinnedQuery.isFetching ||
          countsQuery.isFetching,
        isFetchingNextPage: () => recentQuery.isFetchingNextPage,
        isError: () => recentQuery.isError || pinnedQuery.isError,
        refetchThreads,
        hasNextPage: () => !!recentQuery.hasNextPage,
        fetchNextPage: () => recentQuery.fetchNextPage(),
        hasPinnedNextPage: () => !!pinnedQuery.hasNextPage,
        isFetchingPinnedNextPage: () => pinnedQuery.isFetchingNextPage,
        fetchNextPinnedPage: () => pinnedQuery.fetchNextPage(),
        sidebarCounts,
        unreadSessions,
        isFetchingUnreadNextPage: () => !!unreadQuery.isFetchingNextPage,
        hasUnreadNextPage: () => !!unreadQuery.hasNextPage,
        fetchNextUnreadPage: () => unreadQuery.fetchNextPage(),
        sidebarAgents,
        registerThreadMetadata,
        unregisterThreadMetadata,
        selectedReadState,
        acknowledgeSelectedThreadRead,
        refreshSelectedThreadMetadata,
        withoutOpenChatUnread,
        isThreadUnread,
        markThreadRead,
        markSidebarThreadRead,
        markAllSidebarRead,
        unreadCount,
        threadActivityAt,
        createThread,
        applyThreadTitle,
        captureThreadWriteScope,
        captureDirectoryTitleUpdate,
        updateThread,
        readThreadMetadata,
        pinErrorFor,
        clearPinError,
        pinWriteSequence,
        deleteThread,
        forgetThread,
        dropDeletedChat,
        touchSession,
      }}
    >
      {props.children}
    </ThreadContext>
  )
}

export function useThreads() {
  const ctx = useContext(ThreadContext)
  if (!ctx) throw new Error("useThreads must be used within ThreadProvider")
  return ctx
}

/** The thread context when one is mounted (chat cards also render outside it). */
export function useOptionalThreads(): ThreadContextType | undefined {
  return useContext(ThreadContext) ?? undefined
}

export function useThreadSearch(
  query: Accessor<string>,
  options: {
    /** A picker may browse one bounded page without enabling global Recents. */
    includeEmpty?: boolean
    enabled?: Accessor<boolean>
  } = {}
) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const activeKgID = useActiveGraphKgID()
  const [debouncedSearchQuery, setDebouncedSearchQuery] = createSignal("")
  let debounceTimer: ReturnType<typeof setTimeout> | undefined

  createEffect(
    () => query().trim().slice(0, 128),
    (next) => {
      clearTimeout(debounceTimer)
      if (!next) {
        setDebouncedSearchQuery("")
        return
      }
      debounceTimer = setTimeout(() => setDebouncedSearchQuery(next), 250)
    }
  )
  onCleanup(() => clearTimeout(debounceTimer))

  const searchQuery = debouncedSearchQuery
  const canSearch = () =>
    !!user()?.uid && activeKgID() !== undefined && (options.enabled?.() ?? true)

  const search = useInfiniteQuery<ChatSidebarList, Error>(() => ({
    queryKey: searchSessionsKey(
      activeKgID() ?? "",
      user()?.uid ?? "",
      searchQuery().toLowerCase()
    ),
    queryFn: async ({ pageParam = {}, queryKey }) => {
      const uid = queryKey[2] as string
      if (!uid) throw new Error("Not authenticated")
      const kgID = queryKey[1] as string
      const q = queryKey[4] as string
      if (kgID === undefined) throw new Error("Workspace scope is not resolved")
      const cursors = pageParam as SidebarSearchPageParam
      return fetchDittoAPIOrThrow(
        () =>
          chatSidebarListUrl(uid, {
            kgID,
            q,
            // A dropped cursor restarts a lane at page one, so shrink a
            // finished lane to one (deduped) row rather than re-download it.
            // The agent search page has no size parameter.
            limit: cursors.recentDone ? IGNORED_LANE_SIZE : RECENT_PAGE_SIZE,
            pinnedLimit: cursors.pinnedDone
              ? IGNORED_LANE_SIZE
              : PINNED_PAGE_SIZE,
            cursor: cursors.recentDone ? undefined : cursors.cursor,
            pinnedCursor: cursors.pinnedDone ? undefined : cursors.pinnedCursor,
            agentCursor: cursors.agentsDone ? undefined : cursors.agentCursor,
          }),
        ChatSidebarListSchema,
        { expectedUserID: uid }
      )
    },
    initialPageParam: {} as SidebarSearchPageParam,
    getNextPageParam: (lastPage, _pages, lastPageParam) => {
      const previous = lastPageParam as SidebarSearchPageParam
      const recentDone = previous.recentDone || !lastPage.nextCursor
      const pinnedDone = previous.pinnedDone || !lastPage.pinned.nextCursor
      const agentsDone = previous.agentsDone || !lastPage.agentNextCursor
      if (recentDone && pinnedDone && agentsDone) return undefined
      return {
        recentDone,
        pinnedDone,
        agentsDone,
        cursor: recentDone ? undefined : lastPage.nextCursor,
        pinnedCursor: pinnedDone ? undefined : lastPage.pinned.nextCursor,
        agentCursor: agentsDone ? undefined : lastPage.agentNextCursor,
      } satisfies SidebarSearchPageParam
    },
    enabled: canSearch() && (options.includeEmpty || searchQuery().length > 0),
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
    retry: false,
  }))

  const [revision, setRevision] = createSignal(0, { ownedWrite: true })
  onCleanup(
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" && event.type !== "removed") return
      if (event.type === "updated" && event.action.type === "fetch") return
      // The graph scope can be resolving mid-switch; see untrackedSettled.
      const key = untrackedSettled(() =>
        searchSessionsKey(
          activeKgID() ?? "",
          user()?.uid ?? "",
          searchQuery().toLowerCase()
        )
      )
      if (key && JSON.stringify(event.query.queryKey) === JSON.stringify(key))
        setRevision((value) => value + 1)
    })
  )
  let retained:
    | { scope: string; data: InfiniteData<ChatSidebarList> }
    | undefined
  const visiblePages = createMemo(() => {
    revision()
    const uid = user()?.uid
    const kgID = activeKgID()
    const q = searchQuery().toLowerCase()
    const key = searchSessionsKey(kgID ?? "", uid ?? "", q)
    const scope = JSON.stringify(key)
    if (retained?.scope !== scope || !uid || kgID === undefined)
      retained = undefined
    if (!uid || kgID === undefined || (!q && !options.includeEmpty)) return []
    if (
      hasErrorStatus(search.error, 401) ||
      hasErrorStatus(search.error, 403)
    ) {
      retained = undefined
      return []
    }
    const cached = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(key)
    if (cached) retained = { scope, data: cached }
    const status = queryClient.getQueryState(key)?.status
    return (
      (
        cached ??
        (status === "pending" || status === "error"
          ? retained?.data
          : undefined)
      )?.pages ?? []
    )
  })
  const sessions = createMemo(() => {
    return dedupeSessions([
      ...visiblePages().flatMap((page) => page.pinned.items),
      ...visiblePages().flatMap((page) => page.items),
    ])
  })

  const agents = createMemo(() => {
    const uid = user()?.uid
    const kgID = activeKgID()
    const q = searchQuery().toLowerCase()
    void search.dataUpdatedAt
    if (!uid || kgID === undefined || !q) return []
    const cached = queryClient.getQueryData<InfiniteData<ChatSidebarList>>(
      searchSessionsKey(kgID, uid, q)
    )
    return dedupeAgents(cached?.pages.flatMap((page) => page.agents) ?? [])
  })

  return {
    sessions,
    agents,
    settledQuery: searchQuery,
    isEnabled: canSearch,
    isPending: () => search.isPending,
    isFetching: () => search.isFetching,
    hasNextPage: () => !!search.hasNextPage,
    fetchNextPage: () => search.fetchNextPage(),
    isError: () => search.isError,
    refetch: () => search.refetch(),
  }
}
