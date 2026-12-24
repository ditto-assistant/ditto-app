import { flush } from "solid-js"
/**
 * Reactive per-session connector-thread messages (native 1:1 chat view).
 *
 * Backed by GET/POST /api/v5/users/{uid}/connector-threads/{session_id}/messages:
 * newest-first pages and `cursor=<nextCursor>` paging older. Live projection
 * changes arrive through the app-session WebSocket; REST remains the source of
 * truth for initial load, pagination, and reconnect recovery. Also owns the
 * send mutation (optimistic append, 422 toast) and the one-shot auto-sync that
 * keeps a freshly-opened thread from showing stale history.
 *
 * ChatFeed and ConnectorChatSurface both call useConnectorMessages for the
 * same session — the shared query key dedupes them into one cache entry, so
 * the branch decision and the surface render from the same data.
 */

import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import { toast } from "@/lib/toast"
import type { User } from "firebase/auth"
import { getErrorCode, getErrorStatus } from "@/types/errors"
import {
  type Connection,
  ConnectionListSchema,
  type ConnectorMention,
  type ConnectorMessage,
  type ConnectorMessagesPage,
  type ConnectorParticipant,
  type ConnectorReactionOptions,
  deleteConnectorMessage,
  editConnectorMessage,
  listConnectorMessages,
  listConnectorParticipants,
  listConnectorReactionOptions,
  loadGroupMePage,
  reactToConnectorMessage,
  sendConnectorMessage,
  syncConnection,
} from "@/api/connectors"
import {
  chatSocketCapabilities,
  chatSocketConnected,
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY,
} from "@/api/chatSocket"
import type { Session } from "@/api/sessions"
import {
  connectionForProvider,
  connectionSyncIsStale,
  connectorSurfaceDecision,
  type ConnectorSurfaceDecision,
  flattenConnectorPages,
  forgetConnectorLocalAttachments,
  rememberConnectorLocalAttachments,
} from "@/lib/connectorChat"
import {
  beginConnectorReactionIntent,
  CONNECTOR_REACTION_INTENT_TTL_MS,
  type ConnectorReactionMode,
  expireConnectorReactionIntent,
  failConnectorReactionIntent,
  optimisticConnectorReactions,
  reconcileConnectorReactionMessage,
} from "@/lib/connectorReactionReconciliation"
import {
  beginConnectorDeleteIntent,
  type ConnectorDeleteIntent,
  retireConnectorDeleteIntent,
} from "@/lib/connectorDeleteIntents"
import { useAuth } from "@/hooks/useAuth"
import { refreshSessionsKeepingDirectoryPages } from "@/hooks/useChatAgentDirectory"
import {
  untrackedQueryData,
  useQueryCacheRevision,
  withCachedQueryData,
} from "@/lib/untrackedQueryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { isRequestCancelledError, toUserFacingError } from "@/lib/errors"
import { msg, type TranslateFn, useT } from "@/i18n"

const CONNECTOR_MESSAGES_PAGE_SIZE = 50
// WebSocket invalidations are the realtime path. While the socket is degraded,
// keep a slow REST recovery sweep so connector history still converges without
// a manual refresh. Polling stops only when a healthy socket explicitly
// negotiated connector-message events, preserving old-backend compatibility.
export const CONNECTOR_MESSAGES_RECOVERY_POLL_MS = 60_000

export const connectorMessagesRecoveryInterval = (
  socketConnected: boolean,
  connectorEventsSupported: boolean
): number | false =>
  socketConnected && connectorEventsSupported
    ? false
    : CONNECTOR_MESSAGES_RECOVERY_POLL_MS

const messagesQueryKey = (uid: string | undefined, sessionID: string | null) =>
  ["connector-messages", uid, sessionID] as const

/** Client errors other than 408/429 (e.g. 422 inactive connection, 404) are terminal until state changes. */
const isRetryableConnectorQueryError = (error: unknown): boolean => {
  const status = getErrorStatus(error)
  if (status === undefined) return true
  return status < 400 || status >= 500 || status === 408 || status === 429
}

/**
 * The user's live connections, for the chat surface. Deliberately NOT the
 * Settings useChatApps hook (a createResource tangled with dialog state) — the
 * surface only needs the list, cached and shared, to resolve capabilities and
 * sync staleness. `fallback: []` is acceptable here: on error the composer
 * degrades to its "no connection" state instead of blanking the thread.
 */
export function useConnectorConnections(enabled?: Accessor<boolean>) {
  const { user } = useAuth()
  const query = useDittoQuery({
    queryKey: "connector-connections",
    url: (uid) => `/api/v5/users/${encodeURIComponent(uid)}/connections`,
    schema: ConnectionListSchema,
    transform: (data) => data.connections,
    fallback: [] as Connection[],
    enabled,
    staleTime: 60 * 1000,
  })
  return withCachedQueryData(query, () => [
    "connector-connections",
    user()?.uid,
  ])
}

/** Strip the transport prefix off a Ditto error for user-facing toasts. */
/**
 * The toast description for a failed connected-chat action: the classifier's
 * copy (never the error's own text) and the reference that finds its log line
 * and error_events row (DITTO-1228).
 */
export function connectorFailureDescription(
  error: unknown,
  t: TranslateFn
): string {
  const failure = toUserFacingError(error, t)
  return failure.referenceId
    ? `${failure.message} ${t(msg("Reference: {{ref}}"), { ref: failure.referenceId })}`
    : failure.message
}

/** Toast a failed reaction, edit or delete with its own title and the ref. */
function toastConnectorFailure(
  error: unknown,
  t: TranslateFn,
  operation: string
): void {
  const failure = toUserFacingError(error, t, { operation })
  toast.error(failure.title, {
    description: connectorFailureDescription(error, t),
  })
}

export interface UseConnectorMessagesResult {
  /** Flat oldest→newest list, deduped. [] until the first page resolves. */
  messages: Accessor<ConnectorMessage[]>
  /** Refresh after an out-of-band history import. */
  refresh: () => Promise<unknown>
  /** Older history exists — show the "load older" affordance. */
  hasMore: Accessor<boolean>
  fetchOlder: () => Promise<unknown>
  isFetchingOlder: Accessor<boolean>
  isPending: Accessor<boolean>
  isError: Accessor<boolean>
  /** native | legacy | pending — drives the ChatFeed branch. */
  decision: Accessor<ConnectorSurfaceDecision>
  /** Send with optimistic append. `files` attaches uploads (a files-only send
   *  needs no text); pass retryActionId only when retrying the same logical
   *  message after an ambiguous failure. */
  send: (text: string, opts?: ConnectorSendArgs) => void
  /**
   * Send this account's reaction on a message. In `replace` mode (the
   * default) `emoji` becomes the account's one reaction and "" clears it; in
   * `toggle` mode (desktop-relayed Discord) `emoji` adds or removes that one
   * reaction and "" removes the first one the account holds.
   */
  react: (
    messageID: string,
    emoji: string,
    mode?: ConnectorReactionMode
  ) => void
  reactionOptions: Accessor<ConnectorReactionOptions>
  /** Rewrite an owned message; reuse actionId for the same edit's retry. */
  edit: (
    messageID: string,
    text: string,
    actionId?: string
  ) => Promise<ConnectorMessage | undefined>
  /** Delete a message, optionally for everyone in the conversation. */
  remove: (messageID: string, forEveryone: boolean) => void
  isMutating: Accessor<boolean>
  isSending: Accessor<boolean>
}

export interface ConnectorSendErrorAction {
  label: string
  onClick: () => void
}

/**
 * One logical send, fully captured at call time. sessionID and the query key
 * and its Firebase principal ride the mutation variables (never re-read from
 * accessors) because onMutate awaits cancelQueries — switching threads during that await would
 * otherwise post the message to the NEW thread while the optimistic bubble
 * stayed on the old one.
 */
export interface ConnectorSendSuccess {
  principal: User | null
  text: string
  actionId: string
  sessionID: string
  key: ReturnType<typeof messagesQueryKey>
  /** Files to post with the message; the text becomes their caption. */
  files: File[]
  /** The message this one replies to, "" for a normal send. */
  replyToMessageId: string
  /** @mentions the composer resolved to real accounts. */
  mentions: ConnectorMention[]
}

interface ConnectorSendVariables extends ConnectorSendSuccess {
  principal: User
}

interface ConnectorMessageOpVariables {
  principal: User
  sessionID: string
  key: ReturnType<typeof messagesQueryKey>
  messageID: string
}

interface ConnectorReactVariables extends ConnectorMessageOpVariables {
  /** The key the request sends; what "" means depends on `mode`. */
  emoji: string
  mode: ConnectorReactionMode
  requestID: string
}
export { optimisticConnectorReactions }

interface ConnectorEditVariables extends ConnectorMessageOpVariables {
  text: string
  actionId?: string
  receiptOrder: ConnectorEditReceiptOrder
  sequence: number
}

interface ConnectorEditReceiptOrder {
  next: number
  accepted: number
  pending: number
}
// Entries exist only while edits are in flight. QueryClient ownership keeps
// remounted observers and recreated queries on the same receipt order.
const connectorEditReceiptOrders = new WeakMap<
  object,
  Map<string, ConnectorEditReceiptOrder>
>()
const beginConnectorEditReceipt = (
  owner: object,
  key: ReturnType<typeof messagesQueryKey>,
  messageID: string
) => {
  let orders = connectorEditReceiptOrders.get(owner)
  if (!orders) connectorEditReceiptOrders.set(owner, (orders = new Map()))
  const scope = JSON.stringify([key, messageID])
  let order = orders.get(scope)
  if (!order) orders.set(scope, (order = { next: 0, accepted: 0, pending: 0 }))
  const currentOrder = order,
    currentOrders = orders
  currentOrder.pending++
  const sequence = ++currentOrder.next
  return {
    order: currentOrder,
    sequence,
    release: () => {
      const settled = --currentOrder.pending === 0
      if (settled) currentOrders.delete(scope)
      if (!currentOrders.size) connectorEditReceiptOrders.delete(owner)
      return settled && currentOrder.next > 1
    },
  }
}

interface ConnectorDeleteVariables extends ConnectorMessageOpVariables {
  forEveryone: boolean
  deleteIntent?: ConnectorDeleteIntent
}

/** Everything a send can carry beyond its text. */
export interface ConnectorSendArgs {
  files?: readonly File[]
  replyToMessageId?: string
  mentions?: readonly ConnectorMention[]
  /** Only when retrying the same logical message after an ambiguous failure. */
  retryActionId?: string
}

/**
 * The one place the connector-messages infinite query is configured.
 *
 * Both the surface that renders the transcript and the caller that only needs
 * the native-vs-legacy branch observe the SAME cache entry; sharing the option
 * builder keeps the queryFn, paging and recovery-poll identical so the second
 * observer can never fork the query's behaviour.
 */
function connectorMessagesQueryOptions(
  uid: string | undefined,
  sessionID: string | null
) {
  return {
    // Function-form options so uid and the active session are TRACKED — a
    // frozen key would keep serving thread A's messages after a switch.
    queryKey: messagesQueryKey(uid, sessionID),
    queryFn: async ({ pageParam }: { pageParam: unknown }) => {
      if (!sessionID) throw new Error("No connector thread selected")
      const result = await listConnectorMessages(sessionID, {
        limit: sessionID.startsWith("external:groupme-")
          ? 100
          : CONNECTOR_MESSAGES_PAGE_SIZE,
        cursor: (pageParam as string) || undefined,
      })
      if (result.err) throw result.err
      return {
        ...result.ok,
        messages: result.ok.messages.map(
          (message) =>
            reconcileConnectorReactionMessage(
              { uid: uid ?? "", sessionID, messageID: message.messageId },
              message,
              "refetch"
            ) ?? message
        ),
      }
    },
    initialPageParam: "",
    // Older pages continue from the server's opaque nextCursor.
    getNextPageParam: (lastPage: ConnectorMessagesPage) =>
      lastPage.hasMore || lastPage.groupMePage?.hasMore
        ? lastPage.nextCursor || undefined
        : undefined,
    enabled: !!uid && !!sessionID,
    // Read the socket signal while building reactive Solid Query options.
    // Reading it only inside TanStack's interval callback does not subscribe
    // this options memo, so a later disconnect could leave polling disabled.
    refetchInterval: sessionID?.startsWith("external:groupme-")
      ? false
      : connectorMessagesRecoveryInterval(
          chatSocketConnected(),
          chatSocketCapabilities().includes(CONNECTOR_MESSAGE_EVENTS_CAPABILITY)
        ),
    staleTime: 5_000,
    // TanStack Query's default index-based `replaceEqualDeep` compares shifted
    // newest-first messages by array position and aliases empty `reactions: []`
    // (and `attachments: []`) onto one shared array reference across unrelated
    // messages. Solid Query's `createProjection` tracks raw objects 1-to-1 in
    // its family map, so a reaction on one message then updates every sibling
    // sharing that reference — and any newly sent message aliased onto it.
    // `createProjection` already reconciles rows by `id`, so disable it here.
    structuralSharing: false,
  }
}

/**
 * Only the native-vs-legacy branch decision, without a second copy of the
 * transcript.
 *
 * ChatFeed needs this enum to choose a surface, but taking it from
 * useConnectorMessages gave it a full observer whose Solid Query store holds
 * every loaded message. Solid Query deep-unwraps an observer's result on every
 * notification (updatePath -> unwrap), so a thread receiving messages paid that
 * walk over the whole transcript TWICE per realtime event — once for the
 * surface that renders the rows, once for a caller that only wanted an enum.
 * `select` reduces this observer's stored result to a count while still
 * sharing the cache entry, so the branch decision still costs no extra fetch.
 */
export function useConnectorSurfaceDecision(
  sessionID: Accessor<string | null>,
  nativeWhenEmpty?: Accessor<boolean>
): Accessor<ConnectorSurfaceDecision> {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const query = useInfiniteQuery(() => ({
    ...connectorMessagesQueryOptions(user()?.uid, sessionID()),
    select: (data: InfiniteData<ConnectorMessagesPage>) =>
      flattenConnectorPages(data.pages).length,
  }))
  // The count comes from the CACHE ENTRY, not the observer's `.data`: this
  // memo lives in ChatFeed, above every per-surface boundary, so a tracked
  // `.data` read here would register the shell's boundary and detach the whole
  // feed on the next poll. Nor is an untracked `.data` read safe: `untrack`
  // does not opt out of Solid 2 async reads, and a thread reopened with cached
  // rows (a stale refetch in flight) threw NotReady here, holding the
  // connector skeleton forever. The cache revision re-runs this on every write
  // to the entry, and it is read whatever the status, so rows already loaded
  // keep the native view through a failed refetch. The key is read here too:
  // one realtime event can write two threads' caches in the same millisecond.
  const revision = useQueryCacheRevision(() =>
    messagesQueryKey(user()?.uid, sessionID())
  )
  // A cache reset empties the entry and reports "pending", but it says nothing
  // new about which surface this thread gets. Answering "pending" there swapped
  // ChatFeed's native branch for its skeleton, remounting the surface and
  // dropping composer focus (DITTO-3700). Keep the settled answer for the same
  // user and thread until the refetch settles; a new scope starts over.
  const decision = createMemo(
    (previous?: { scope: string; value: ConnectorSurfaceDecision }) => {
      const uid = user()?.uid
      const id = sessionID()
      void revision()
      const cached = queryClient.getQueryData<
        InfiniteData<ConnectorMessagesPage>
      >(messagesQueryKey(uid, id))
      const scope = JSON.stringify([uid, id])
      const value = connectorSurfaceDecision({
        isSuccess: query.isSuccess,
        isError: query.isError,
        messageCount: flattenConnectorPages(cached?.pages).length,
        nativeWhenEmpty: nativeWhenEmpty?.() ?? false,
      })
      if (
        previous?.scope === scope &&
        (value === "pending" || value === previous.value)
      )
        return previous
      return { scope, value }
    }
  )
  return () => decision().value
}

export function useConnectorMessages(
  sessionID: Accessor<string | null>,
  opts?: {
    /** Called when a platform send fails, with the text, the files, and the
     *  thread it targeted — so the composer can restore the draft and its
     *  attachments (into that thread only). */
    onSendError?: (
      text: string,
      sessionID: string,
      actionId: string,
      files: File[],
      error: unknown,
      composed: ConnectorSendArgs
    ) => ConnectorSendErrorAction | false | undefined
    onSendSuccess?: (sent: ConnectorSendSuccess) => void
  }
): UseConnectorMessagesResult {
  const { user } = useAuth()
  const t = useT()
  const queryClient = useQueryClient()

  const query = useInfiniteQuery<ConnectorMessagesPage, Error>(() =>
    connectorMessagesQueryOptions(user()?.uid, sessionID())
  )

  // Memoized, not a plain derived accessor: flattening walks every loaded page
  // and allocates a fresh array, and this is read from many tracking scopes
  // (the surface's item builder, ChatFeed's branch decision, its own memos).
  // Unmemoized, one inbound message re-flattened the whole transcript ~124
  // times and handed every reader a new array identity, so downstream memos
  // could never short-circuit. Memoizing makes it once per data change.
  //
  // The pages are read UNTRACKED. This memo is created inside the connector
  // surface, under ChatFeed's per-surface <Suspense>; a tracked `.data` read
  // registered that boundary, and every emission on this query — the recovery
  // poll, a realtime push, an invalidation — then swapped the live surface for
  // its skeleton and back within a task. Measured: the scroller went 1390 → 0
  // and the focused composer blurred, with no cleanup and no scroll event.
  // The key is read alongside it: one realtime event writes every cached
  // thread in one loop, so A and B can share `dataUpdatedAt`, and a switch
  // between them would otherwise not recompute this memo. The cache revision
  // covers the other collision — an optimistic row and its reconciled
  // replacement written to THIS entry in the same millisecond.
  const revision = useQueryCacheRevision(() =>
    messagesQueryKey(user()?.uid, sessionID())
  )
  const messages = createMemo(() => {
    void sessionID()
    void user()?.uid
    void revision()
    return query.isPending
      ? []
      : flattenConnectorPages(untrackedQueryData(query)?.pages)
  })

  const decision = createMemo(() =>
    connectorSurfaceDecision({
      isSuccess: query.isSuccess,
      isError: query.isError,
      messageCount: messages().length,
    })
  )

  const reactionOptionsQuery = useQuery(() => ({
    queryKey: ["connector-reaction-options", user()?.uid, sessionID()],
    queryFn: async () => {
      const id = sessionID()
      if (!id) throw new Error("No connector thread selected")
      const result = await listConnectorReactionOptions(id)
      if (result.err) throw result.err
      return result.ok
    },
    enabled: !!user()?.uid && !!sessionID(),
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) =>
      isRetryableConnectorQueryError(error) && failureCount < 3,
    refetchOnWindowFocus: (query) =>
      query.state.status !== "error" ||
      isRetryableConnectorQueryError(query.state.error),
  }))

  // One logical send = {text, actionId}. The actionId is generated ONCE in
  // send() and rides the mutation variables, so any retry of that same message
  // (a TanStack-level retry, or re-mutating with the same variables) carries
  // the same id and the server dedups instead of double-posting.
  const sendMutation = useMutation(() => ({
    // An offline hint must not create an invisible queue of real messages.
    // Attempt once with the API's bounded deadline, then return draft control
    // to the person. Reconnection alone must never post an abandoned intent.
    networkMode: "always",
    retry: false,
    mutationFn: async (input: ConnectorSendVariables) => {
      const result = await sendConnectorMessage(
        input.sessionID,
        input.text,
        input.actionId,
        {
          files: input.files,
          replyToMessageId: input.replyToMessageId,
          mentions: input.mentions,
        },
        input.principal
      )
      if (result.err) throw result.err
      return result.ok
    },
  }))
  const prepareSend = async (input: ConnectorSendVariables) => {
    const key = input.key
    await queryClient.cancelQueries({ queryKey: key })
    const previous =
      queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>(key)
    const optimistic: ConnectorMessage = {
      id: `optimistic-${input.actionId}`,
      messageId: "",
      clientActionId: input.actionId,
      senderId: "",
      senderName: "",
      senderAvatarUrl: "",
      text: input.text,
      sentAt: new Date().toISOString(),
      editedAt: "",
      // The bubble quotes its parent from the moment it appears, exactly as
      // the reconciled row will.
      replyToMessageId: input.replyToMessageId,
      reactions: [],
      isFromSelf: true,
      // Local object-URL previews, so the user's own image is visible the
      // instant they send it — the platform copy is not downloadable until
      // the next sync mirrors the message.
      attachments:
        input.files.length > 0
          ? rememberConnectorLocalAttachments(input.actionId, input.files)
          : [],
    }
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
      key,
      (old) => {
        // Pages are newest-first, and so is each page: the optimistic row
        // goes to the FRONT of the first page.
        if (!old || old.pages.length === 0) {
          return {
            pages: [{ messages: [optimistic], hasMore: false, nextCursor: "" }],
            pageParams: [""],
          }
        }
        return {
          ...old,
          pages: old.pages.map((page, index) =>
            index === 0
              ? { ...page, messages: [optimistic, ...page.messages] }
              : page
          ),
        }
      }
    )
    return { previous, optimisticID: optimistic.id, key }
  }

  const completeSend = (
    message: ConnectorMessage,
    variables: ConnectorSendVariables,
    context: Awaited<ReturnType<typeof prepareSend>>
  ) => {
    opts?.onSendSuccess?.(variables)
    // Reconcile: swap the optimistic row for the server's row in place, so
    // the bubble never flickers out and back in.
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
      context.key,
      (old) => {
        if (!old) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            messages: page.messages.map((m) =>
              m.id === context.optimisticID ? message : m
            ),
          })),
        }
      }
    )
    // A successful send can create/reorder sidebar conversations.
    void refreshSessionsKeepingDirectoryPages(queryClient)
  }

  const failSend = (
    error: Error,
    variables: ConnectorSendVariables,
    context: Awaited<ReturnType<typeof prepareSend>>
  ) => {
    // A canonical socket payload can beat an ambiguous HTTP failure. In that
    // case the platform row proves the send committed: keep it, and do not
    // invite a duplicate retry with an error toast/restored draft.
    const current = context
      ? queryClient.getQueryData<InfiniteData<ConnectorMessagesPage>>(
          context.key
        )
      : undefined
    const confirmed = current?.pages.some((page) =>
      page.messages.some(
        (message) =>
          message.id !== context?.optimisticID &&
          message.clientActionId === variables.actionId
      )
    )
    if (confirmed) {
      opts?.onSendSuccess?.(variables)
      return
    }

    // Roll back only this optimistic row. Restoring the whole pre-send
    // snapshot would discard unrelated socket messages received while the
    // request was pending. A focused recovery read also resolves the case
    // where the HTTP response was lost after the server committed.
    if (context) {
      queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
        context.key,
        (old) =>
          old
            ? {
                ...old,
                pages: old.pages.map((page) => ({
                  ...page,
                  messages: page.messages.filter(
                    (message) => message.id !== context.optimisticID
                  ),
                })),
              }
            : old
      )
      void queryClient.invalidateQueries({ queryKey: context.key })
    }
    forgetConnectorLocalAttachments(variables.actionId)
    const action = opts?.onSendError?.(
      variables.text,
      variables.sessionID,
      variables.actionId,
      variables.files,
      error,
      variables
    )
    if (action === false) return
    toast.error(t(msg("Couldn't send message")), {
      description: connectorFailureDescription(error, t),
      duration: action ? 12_000 : undefined,
      action,
    })
  }

  const runSend = async (input: ConnectorSendVariables) => {
    const context = await prepareSend(input)
    flush()
    try {
      const message = await sendMutation.mutate(input)
      completeSend(message, input, context)
    } catch (error) {
      failSend(
        error instanceof Error ? error : new Error(String(error)),
        input,
        context
      )
    }
  }

  // --- message operations on a message that already exists -----------------
  //
  // Mutation receipts own different fields. Apply them to the current row so
  // an older snapshot cannot undo a separately confirmed mutation.
  const updateMessage = (
    key: ReturnType<typeof messagesQueryKey>,
    message: ConnectorMessage,
    update: (current: ConnectorMessage) => ConnectorMessage
  ): boolean => {
    let matched = false
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(key, (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              messages: page.messages.map((current) => {
                if (
                  current.id !== message.id &&
                  (!current.messageId ||
                    current.messageId !== message.messageId)
                )
                  return current
                matched = true
                return update(current)
              }),
            })),
          }
        : old
    )
    return matched
  }
  const replaceMessage = (
    key: ReturnType<typeof messagesQueryKey>,
    message: ConnectorMessage
  ): void => {
    updateMessage(key, message, () => message)
  }
  const cancelMessageRead = (key: ReturnType<typeof messagesQueryKey>) => {
    const state = queryClient.getQueryState(key)
    const interrupted = !!state && state.fetchStatus !== "idle"
    void queryClient.cancelQueries({ queryKey: key, exact: true })
    return interrupted
  }

  const removeMessage = (
    key: ReturnType<typeof messagesQueryKey>,
    messageID: string
  ): void => {
    queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(key, (old) =>
      old
        ? {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              messages: page.messages.filter(
                (current) => current.messageId !== messageID
              ),
            })),
          }
        : old
    )
  }

  const reactMutation = useMutation(() => ({
    mutationFn: async (input: ConnectorReactVariables) => {
      const result = await reactToConnectorMessage(
        input.sessionID,
        input.messageID,
        input.emoji,
        input.principal
      )
      if (result.err) throw result.err
      return result.ok
    },
  }))
  const prepareReaction = (input: ConnectorReactVariables) => {
    const current = queryClient.getQueryData<
      InfiniteData<ConnectorMessagesPage>
    >(input.key)
    const message = current?.pages
      .flatMap((page) => page.messages)
      .find((candidate) => candidate.messageId === input.messageID)
    if (!message) return { sequence: 0 }
    const optimistic = beginConnectorReactionIntent(
      {
        uid: String(input.key[1] ?? ""),
        sessionID: input.sessionID,
        messageID: input.messageID,
      },
      message,
      input.emoji,
      input.requestID,
      Date.now(),
      input.mode
    )
    replaceMessage(input.key, optimistic.message)
    window.setTimeout(() => {
      if (
        expireConnectorReactionIntent(
          {
            uid: String(input.key[1] ?? ""),
            sessionID: input.sessionID,
            messageID: input.messageID,
          },
          optimistic.sequence
        )
      )
        void queryClient.invalidateQueries({ queryKey: input.key })
    }, CONNECTOR_REACTION_INTENT_TTL_MS)
    return { sequence: optimistic.sequence }
  }

  const completeReaction = (
    message: ConnectorMessage,
    input: ConnectorReactVariables,
    context: ReturnType<typeof prepareReaction>
  ) => {
    const scope = {
      uid: String(input.key[1] ?? ""),
      sessionID: input.sessionID,
      messageID: input.messageID,
    }
    const reconciled = reconcileConnectorReactionMessage(
      scope,
      message,
      "http",
      context.sequence
    )
    if (reconciled)
      updateMessage(input.key, reconciled, (current) => ({
        ...current,
        reactions: reconciled.reactions,
      }))
  }

  const failReaction = (
    error: Error,
    input: ConnectorReactVariables,
    context: ReturnType<typeof prepareReaction>
  ) => {
    const current = queryClient.getQueryData<
      InfiniteData<ConnectorMessagesPage>
    >(input.key)
    const message = current?.pages
      .flatMap((page) => page.messages)
      .find((candidate) => candidate.messageId === input.messageID)
    const failure = context
      ? failConnectorReactionIntent(
          {
            uid: String(input.key[1] ?? ""),
            sessionID: input.sessionID,
            messageID: input.messageID,
          },
          context.sequence
        )
      : null
    if (message && failure?.rollback)
      replaceMessage(input.key, { ...message, reactions: failure.rollback })
    void queryClient.invalidateQueries({ queryKey: input.key })
    if (failure?.acknowledged) return
    if (input.principal.uid === user()?.uid && input.sessionID === sessionID())
      toastConnectorFailure(error, t, t(msg("Couldn't update the reaction")))
  }

  const runReaction = async (input: ConnectorReactVariables) => {
    const context = prepareReaction(input)
    flush()
    try {
      const message = await reactMutation.mutate(input)
      completeReaction(message, input, context)
    } catch (error) {
      failReaction(
        error instanceof Error ? error : new Error(String(error)),
        input,
        context
      )
    }
  }

  const editMutation = useMutation(() => ({
    mutationFn: async (input: ConnectorEditVariables) => {
      const result = await editConnectorMessage(
        input.sessionID,
        input.messageID,
        input.text,
        input.principal,
        input.actionId
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: (message, input) => {
      if (input.sequence < input.receiptOrder.accepted) return
      // Cancellation reverts the read synchronously. Keep it and the receipt
      // write in one turn so a recovery read cannot outlive a newer edit.
      const interrupted = cancelMessageRead(input.key)
      input.receiptOrder.accepted = input.sequence
      const projected = updateMessage(input.key, message, (current) => ({
        ...message,
        reactions: current.reactions,
      }))
      // A restored editor can retain a target outside the current pages. Read
      // canonical pages rather than guessing where its missing row belongs.
      if (interrupted || !projected)
        void queryClient.invalidateQueries({ queryKey: input.key })
    },
    onError: (error, input) => {
      if (
        input.principal.uid === user()?.uid &&
        input.sessionID === sessionID()
      )
        toastConnectorFailure(error, t, t(msg("Couldn't edit the message")))
    },
  }))

  const deleteMutation = useMutation(() => ({
    mutationFn: async (input: ConnectorDeleteVariables) => {
      const result = await deleteConnectorMessage(
        input.sessionID,
        input.messageID,
        input.forEveryone,
        input.principal,
        input.deleteIntent?.actionId
      )
      if (result.err) throw result.err
      return input
    },
    // Removed only once the provider confirms: an optimistic removal that
    // failed would take a message out of a conversation it is still in.
    onSuccess: async (input) => {
      if (input.deleteIntent)
        await retireConnectorDeleteIntent(input.deleteIntent)
      const interrupted = cancelMessageRead(input.key)
      removeMessage(input.key, input.messageID)
      if (interrupted || !queryClient.getQueryData(input.key))
        void queryClient.invalidateQueries({ queryKey: input.key })
    },
    onError: async (error, input) => {
      // Ordinary auth/provider errors can precede replay of an uncertain action.
      // Only this explicit ledger-backed terminal result permits a new gesture.
      if (
        input.deleteIntent &&
        getErrorCode(error) === "connector_delete_rejected"
      )
        await retireConnectorDeleteIntent(input.deleteIntent)
      if (
        input.principal.uid === user()?.uid &&
        input.sessionID === sessionID()
      )
        toastConnectorFailure(error, t, t(msg("Couldn't delete the message")))
    },
  }))

  const [olderRequestRevision, setOlderRequestRevision] = createSignal(0)
  const olderFlights = new Map<string, Promise<unknown>>()
  const olderScope = () => JSON.stringify([user()?.uid, sessionID()])
  const fetchOlder = (): Promise<unknown> => {
    const id = sessionID()
    const uid = user()?.uid
    const scope = JSON.stringify([uid, id])
    const existing = olderFlights.get(scope)
    if (existing) return existing
    const data = untrackedQueryData(query)
    const last = data?.pages.at(-1)
    const state = last?.groupMePage
    const olderFlight = (async () => {
      if (id && !last?.hasMore && state?.hasMore) {
        const result = await loadGroupMePage(id, state.nextBeforeId)
        if (result.err) throw result.err
        queryClient.setQueryData<InfiniteData<ConnectorMessagesPage>>(
          messagesQueryKey(uid, id),
          (old) =>
            old
              ? {
                  ...old,
                  pages: [
                    ...old.pages,
                    {
                      messages: result.ok.messages,
                      hasMore: false,
                      nextCursor: "",
                      groupMePage: result.ok,
                    },
                  ],
                  pageParams: [...old.pageParams, last?.nextCursor ?? ""],
                }
              : old
        )
        return
      }
      // Only this explicit event handler can invoke provider pagination.
      // Refetches and reconnect recovery read stored messages only.
      if (id !== sessionID()) return
      try {
        if (query.hasNextPage) {
          return await query.fetchNextPage({
            cancelRefetch: false,
            throwOnError: true,
          })
        }
        return await query.refetch({ throwOnError: true })
      } catch (error) {
        if (isRequestCancelledError(error)) return
        throw error
      }
    })().finally(() => {
      olderFlights.delete(scope)
      setOlderRequestRevision((value) => value + 1)
    })
    olderFlights.set(scope, olderFlight)
    setOlderRequestRevision((value) => value + 1)
    return olderFlight
  }
  const refreshFlights = new Map<string, Promise<unknown>>()
  const refresh = (): Promise<unknown> => {
    const id = sessionID()
    const uid = user()?.uid
    if (!id?.startsWith("external:groupme-")) return query.refetch()
    // Auth can resolve while a request is pending; never start without an owner key.
    if (!uid) return Promise.resolve()
    const scope = JSON.stringify([uid, id])
    const existing = refreshFlights.get(scope)
    if (existing) return existing
    const flight = (async () => {
      const result = await loadGroupMePage(id, "", true)
      if (result.err) {
        setGroupMeLoadFailure(`${uid}:${id}`, true)
        throw result.err
      }
      setGroupMeLoadFailure(`${uid}:${id}`, false)
      return queryClient.invalidateQueries({
        queryKey: messagesQueryKey(uid, id),
        exact: true,
      })
    })().finally(() => refreshFlights.delete(scope))
    refreshFlights.set(scope, flight)
    return flight
  }
  return {
    messages,
    refresh,
    hasMore: () => {
      void revision()
      const last = untrackedQueryData(query)?.pages.at(-1)
      return (
        !query.isPending &&
        (!!query.hasNextPage || !!last?.groupMePage?.hasMore)
      )
    },
    fetchOlder,
    isFetchingOlder: () => {
      void olderRequestRevision()
      return olderFlights.has(olderScope()) || query.isFetchingNextPage
    },
    isPending: () => query.isPending,
    isError: () => query.isError,
    decision,
    send: (text: string, sendOpts?: ConnectorSendArgs) => {
      const trimmed = text.trim()
      const files = [...(sendOpts?.files ?? [])]
      // Attachments are content: a files-only send is valid, an empty one is not.
      if (!trimmed && files.length === 0) return
      const id = sessionID()
      const principal = user()
      if (!id || !principal) return
      void runSend({
        principal,
        text: trimmed,
        // The dedup id for this logical send; a retry of this message must
        // reuse it (see the mutation above), a NEW send mints a new one.
        actionId: sendOpts?.retryActionId || crypto.randomUUID(),
        // Captured HERE: the send targets the thread the user was on when
        // they hit send, no matter what they switch to afterwards.
        sessionID: id,
        key: messagesQueryKey(principal.uid, id),
        files,
        replyToMessageId: sendOpts?.replyToMessageId ?? "",
        mentions: [...(sendOpts?.mentions ?? [])],
      })
    },
    react: (
      messageID: string,
      emoji: string,
      mode: ConnectorReactionMode = "replace"
    ) => {
      const id = sessionID()
      const principal = user()
      if (!id || !principal || !messageID) return
      void runReaction({
        principal,
        sessionID: id,
        key: messagesQueryKey(principal.uid, id),
        messageID,
        emoji,
        mode,
        requestID: crypto.randomUUID(),
      })
    },
    reactionOptions: () => {
      void sessionID()
      return (
        untrackedQueryData(reactionOptionsQuery) ?? {
          reactions: [],
          customAllowed: false,
        }
      )
    },
    edit: async (messageID: string, text: string, actionId?: string) => {
      const id = sessionID()
      const principal = user()
      const trimmed = text.trim()
      if (!id || !principal || !messageID || !trimmed) return
      const key = messagesQueryKey(principal.uid, id)
      const receipt = beginConnectorEditReceipt(queryClient, key, messageID)
      try {
        return await editMutation.mutate({
          sessionID: id,
          key,
          messageID,
          text: trimmed,
          principal,
          actionId,
          receiptOrder: receipt.order,
          sequence: receipt.sequence,
        })
      } finally {
        // Neither HTTP delivery nor request initiation orders provider writes.
        // One canonical read after an overlapping batch settles covers both.
        if (receipt.release())
          void queryClient.invalidateQueries({ queryKey: key, exact: true })
      }
    },
    remove: async (messageID: string, forEveryone: boolean) => {
      const id = sessionID()
      const principal = user()
      if (!id || !principal || !messageID) return
      const key = messagesQueryKey(principal.uid, id)
      let deleteIntent: ConnectorDeleteIntent | undefined
      try {
        if (id.startsWith("external:groupme-"))
          deleteIntent = await beginConnectorDeleteIntent({
            uid: principal.uid,
            sessionID: id,
            messageID,
            forEveryone,
          })
      } catch {
        if (principal.uid === user()?.uid && id === sessionID())
          toast.error(
            t(
              msg(
                "Your changes couldn't be saved on this device. Try again before submitting."
              )
            )
          )
        return
      }
      deleteMutation.mutate({
        principal,
        sessionID: id,
        key,
        messageID,
        forEveryone,
        deleteIntent,
      })
    },
    isMutating: () =>
      reactMutation.isPending ||
      editMutation.isPending ||
      deleteMutation.isPending,
    isSending: () => sendMutation.isPending,
  }
}

// One flight per session-open across every hook instance: ChatFeed and the
// surface both mount hooks over the same thread, and a module-level registry
// is what keeps the "sync once" promise honest between them.
const autoSyncAttempted = new Set<string>()
const [groupMeLoadFailures, setGroupMeLoadFailures] = createSignal<
  ReadonlySet<string>
>(new Set())
function setGroupMeLoadFailure(key: string, failed: boolean) {
  setGroupMeLoadFailures((previous) => {
    const next = new Set(previous)
    if (failed) next.add(key)
    else next.delete(key)
    return next
  })
}

/**
 * One-shot auto-freshness: when a connector thread opens and its connection
 * last synced more than ~2 minutes ago, fire a single POST sync and refresh
 * the messages + sessions + connections queries when it lands. Debounced per
 * session id for the app's lifetime — never a loop.
 */
/**
 * The people who can be @mentioned in one thread.
 *
 * Fetched lazily — `enabled` stays false until the composer actually needs it
 * (the first "@" the user types), because a group's roster costs the backend a
 * live provider call and nobody opening a thread to read it should pay for one.
 * Cached for the session afterwards: membership does not change mid-sentence.
 */
export function useConnectorParticipants(
  sessionID: Accessor<string | null>,
  enabled: Accessor<boolean>
) {
  const { user } = useAuth()
  return useQuery(() => ({
    queryKey: ["connector-participants", user()?.uid, sessionID()],
    queryFn: async () => {
      const id = sessionID()
      if (!id) return [] as ConnectorParticipant[]
      const result = await listConnectorParticipants(id)
      if (result.err) throw result.err
      return result.ok
    },
    enabled: !!user()?.uid && !!sessionID() && enabled(),
    staleTime: 5 * 60 * 1000,
    retry: (failureCount, error) =>
      isRetryableConnectorQueryError(error) && failureCount < 3,
    refetchOnWindowFocus: (query) =>
      query.state.status !== "error" ||
      isRetryableConnectorQueryError(query.state.error),
  }))
}

export function useConnectorAutoSync(session: Accessor<Session | null>) {
  const { user } = useAuth()
  const [visible, setVisible] = createSignal(
    document.visibilityState === "visible"
  )
  const visibilityChanged = () =>
    setVisible(document.visibilityState === "visible")
  document.addEventListener("visibilitychange", visibilityChanged)
  onCleanup(() =>
    document.removeEventListener("visibilitychange", visibilityChanged)
  )
  const queryClient = useQueryClient()
  const connections = useConnectorConnections(() => !!session())

  createEffect(
    () =>
      [
        session(),
        visible(),
        user()?.uid,
        untrackedQueryData(connections),
        connections.isPending,
      ] as const,
    ([, , , connectionData]) => {
      const current = session()
      const provider = current?.metadata?.provider?.toLowerCase()
      if (!current || !provider) return
      if (provider === "groupme" && !visible()) return
      if (provider.toLowerCase() === "groupme") {
        const uid = user()?.uid
        if (!uid) return
        const key = `${uid}:${current.id}`
        if (autoSyncAttempted.has(key)) return
        autoSyncAttempted.add(key)
        void loadGroupMePage(current.id).then((result) => {
          if (result.err) {
            setGroupMeLoadFailure(key, true)
            return
          }
          setGroupMeLoadFailure(key, false)
          void queryClient.invalidateQueries({
            queryKey: messagesQueryKey(uid, current.id),
          })
          void refreshSessionsKeepingDirectoryPages(queryClient)
        })
        return
      }
      if (connections.isPending) return
      const connection = connectionForProvider(connectionData ?? [], provider)
      if (!connection || connection.status !== "active") return
      if (!connectionSyncIsStale(connection)) return
      if (autoSyncAttempted.has(current.id)) return
      autoSyncAttempted.add(current.id)

      const uid = user()?.uid
      void syncConnection(connection.id).then((result) => {
        if (result.err) return // stale-but-visible beats an error interstitial
        void queryClient.invalidateQueries({
          queryKey: messagesQueryKey(uid, current.id),
        })
        void refreshSessionsKeepingDirectoryPages(queryClient)
        // Private connector chats use the ordinary ChatFeed, whose transcript
        // and context come from the conversation query rather than the native
        // connector-messages projection.
        void queryClient.invalidateQueries({ queryKey: ["conversations"] })
        void queryClient.invalidateQueries({
          queryKey: ["connector-connections"],
        })
      })
    }
  )
  return () => groupMeLoadFailures().has(`${user()?.uid}:${session()?.id}`)
}
