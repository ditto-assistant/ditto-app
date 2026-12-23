import { createMemo, createSignal, onSettled, untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { toast } from "@/lib/toast"
import type {
  ConnectorMessage,
  ConnectorReactionOptions,
} from "@/api/connectors"
import type {
  useConnectorMessages,
  UseConnectorMessagesResult,
} from "@/hooks/useConnectorMessages"
import {
  CONNECTOR_QUICK_REACTIONS,
  forgetConnectorLocalAttachments,
  rememberConnectorLocalAttachments,
} from "@/lib/connectorChat"
import {
  bridge,
  channels,
  localSelection,
  markLocalConversationRead,
  resolveConversationAccountId,
  touchLocalConversationActivity,
} from "./local-chat-state"
import {
  extractLocalMessageId,
  localConnectorMessage,
  localError,
  type LocalGuildEmoji,
  type LocalMessage,
  localSessionID,
  sendLocalMessage,
} from "./local-chat-model"

const DISCORD_PAGE_SIZE = 50
const GOOGLE_MESSAGES_PAGE_SIZE = 50
const DEFAULT_PAGE_SIZE = 200
const INITIAL_RECOVERY_MS = 30_000
const MAX_RECOVERY_MS = 300_000

const DISCORD_COMMON_REACTIONS: { emoji: string; title: string }[] = [
  ...CONNECTOR_QUICK_REACTIONS.map((emoji) => ({ emoji, title: emoji })),
  { emoji: "👏", title: "clap" },
  { emoji: "💯", title: "100" },
  { emoji: "👀", title: "eyes" },
  { emoji: "✅", title: "check" },
  { emoji: "❌", title: "x" },
  { emoji: "🚀", title: "rocket" },
  { emoji: "🤔", title: "thinking" },
  { emoji: "😅", title: "sweat smile" },
  { emoji: "🙌", title: "raised hands" },
  { emoji: "😎", title: "sunglasses" },
  { emoji: "🤯", title: "mind blown" },
  { emoji: "🫡", title: "salute" },
  { emoji: "⚡", title: "zap" },
  { emoji: "💡", title: "idea" },
  { emoji: "🛠️", title: "tools" },
  { emoji: "👎", title: "thumbs down" },
]

function isOptimisticRow(row: ConnectorMessage): boolean {
  return row.id.startsWith("optimistic:") && !row.messageId
}

function matchesOptimisticMessage(
  canonical: ConnectorMessage,
  optimistic: ConnectorMessage
): boolean {
  if (!canonical.isFromSelf) return false
  if (canonical.clientActionId && optimistic.clientActionId) {
    return canonical.clientActionId === optimistic.clientActionId
  }
  const cTime = Date.parse(canonical.sentAt) || 0
  const oTime = Date.parse(optimistic.sentAt) || 0
  if (cTime && oTime && (cTime < oTime - 60_000 || cTime > oTime + 240_000)) {
    return false
  }
  const canonicalText = canonical.text.trim()
  const optimisticText = optimistic.text.trim()
  if (
    canonicalText !== optimisticText &&
    !(
      optimisticText.length > 0 &&
      canonicalText.startsWith(`${optimisticText}\n\n`)
    )
  ) {
    return false
  }
  if (
    optimistic.attachments.length > 0 &&
    canonical.attachments.length !== optimistic.attachments.length
  )
    return false
  if (
    optimistic.attachments.length > 0 &&
    !optimistic.attachments.every((opt, i) => {
      const cand = canonical.attachments[i]
      return (
        cand &&
        cand.type === opt.type &&
        (!opt.name || !cand.name || cand.name === opt.name)
      )
    })
  ) {
    return false
  }
  return true
}

export function dedupeAndSortMessages(
  rows: ConnectorMessage[]
): ConnectorMessage[] {
  const canonicalRows = rows.filter((row) => !isOptimisticRow(row))
  const canonicalByActionId = new Map<string, ConnectorMessage>()
  for (const row of canonicalRows) {
    if (row.clientActionId) {
      canonicalByActionId.set(row.clientActionId, row)
    }
  }
  const byId = new Map<string, ConnectorMessage>()
  const matchedCanonicalRows = new Set<ConnectorMessage>()
  for (const row of rows) {
    if (isOptimisticRow(row)) {
      if (row.clientActionId) {
        const exactCanonical = canonicalByActionId.get(row.clientActionId)
        if (exactCanonical) {
          matchedCanonicalRows.add(exactCanonical)
          continue
        }
      }
      const matchedCanonical = canonicalRows.find(
        (c) => !matchedCanonicalRows.has(c) && matchesOptimisticMessage(c, row)
      )
      if (matchedCanonical) {
        matchedCanonicalRows.add(matchedCanonical)
        continue
      }
    }
    byId.set(row.messageId || row.id, row)
  }
  return [...byId.values()].sort((a, b) => {
    const ta = Date.parse(a.sentAt) || 0
    const tb = Date.parse(b.sentAt) || 0
    if (ta !== tb) return ta - tb
    return (a.messageId || a.id).localeCompare(b.messageId || b.id)
  })
}

/** The web transcript/composer owns rendering and drafts; this hook replaces only transport. */
export function useLocalConnectorMessages(
  sessionID: () => string | null,
  opts?: Parameters<typeof useConnectorMessages>[1]
): UseConnectorMessagesResult {
  const selection = untrack(localSelection)
  if (!selection?.conversation)
    throw new Error("No local conversation selected")
  const destination = {
    ...selection,
    conversation: { ...selection.conversation },
  }
  const isDiscord = destination.service === "discord"
  const isGoogleMessages = destination.service === "googlemessages"
  const supportsPagination = isDiscord || isGoogleMessages
  const explicitConvAccountId = destination.conversation.accountId || ""
  const convAccountId =
    explicitConvAccountId ||
    resolveConversationAccountId(destination.service, destination.conversation)
  const pageSize = isDiscord
    ? DISCORD_PAGE_SIZE
    : isGoogleMessages
      ? GOOGLE_MESSAGES_PAGE_SIZE
      : DEFAULT_PAGE_SIZE
  const id = localSessionID(
    destination.service,
    destination.conversation.id,
    explicitConvAccountId || undefined
  )
  const { user } = useAuth()
  const [messages, setMessages] = createSignal<ConnectorMessage[]>([])
  const [pending, setPending] = createSignal(true)
  const [failed, setFailed] = createSignal(false)
  const [sending, setSending] = createSignal(false)
  const [mutating, setMutating] = createSignal(false)
  const [hasMore, setHasMore] = createSignal(false)
  const [fetchingOlder, setFetchingOlder] = createSignal(false)
  const [guildEmojis, setGuildEmojis] = createSignal<LocalGuildEmoji[]>([])
  let oldestRawId = ""
  let disposed = false
  let inFlight: Promise<void> | null = null
  let pendingRefresh = false
  let recoveryBackoffMs = INITIAL_RECOVERY_MS

  const accountId = () =>
    resolveConversationAccountId(destination.service, destination.conversation)

  const toConnector = (row: LocalMessage) =>
    localConnectorMessage(
      destination.service,
      destination.conversation.id,
      row,
      explicitConvAccountId || undefined
    )

  const ackLatest = (rows: readonly LocalMessage[]) => {
    const acct = accountId()
    if (!isDiscord || document.hidden || !acct || !bridge().channelAck) return
    const latest = rows[rows.length - 1]
    if (!latest?.id) return
    markLocalConversationRead(
      destination.service,
      destination.conversation.id,
      latest.id,
      convAccountId || undefined
    )
    void bridge()
      .channelAck?.(
        destination.service,
        destination.conversation.id,
        latest.id,
        acct
      )
      .catch(() => {})
  }

  const computeHasMore = (rows: readonly LocalMessage[]): boolean => {
    if (!supportsPagination) return false
    if (rows.length > 0 && typeof rows[0].hasMoreOlder === "boolean") {
      return rows[0].hasMoreOlder
    }
    return rows.length >= pageSize
  }

  let hasLoadedOlder = false
  let olderInFlight = false
  let pendingRefreshPromise: Promise<void> | null = null
  let resolvePendingRefresh: (() => void) | null = null

  const enqueueTrailingRefresh = (): Promise<void> => {
    pendingRefresh = true
    if (!pendingRefreshPromise) {
      pendingRefreshPromise = new Promise<void>((resolve) => {
        resolvePendingRefresh = resolve
      })
    }
    return pendingRefreshPromise
  }

  const settlePendingRefresh = (): void => {
    const resolve = resolvePendingRefresh
    pendingRefresh = false
    pendingRefreshPromise = null
    resolvePendingRefresh = null
    resolve?.()
  }

  const drainPendingRefresh = (): void => {
    if (!pendingRefresh) return
    if (disposed) {
      settlePendingRefresh()
      return
    }
    if (inFlight || olderInFlight) return
    const resolve = resolvePendingRefresh
    pendingRefresh = false
    pendingRefreshPromise = null
    resolvePendingRefresh = null
    void refresh(true).finally(() => resolve?.())
  }

  const refresh = async (preserveOlder = true) => {
    if (inFlight || olderInFlight) {
      return enqueueTrailingRefresh()
    }
    const request = (async () => {
      try {
        const acct = convAccountId || undefined
        const rows = acct
          ? await bridge().channelMessages(
              destination.service,
              destination.conversation.id,
              pageSize,
              undefined,
              acct
            )
          : await bridge().channelMessages(
              destination.service,
              destination.conversation.id,
              pageSize
            )
        if (!disposed) {
          const latestPage = rows.map(toConnector)
          const pendingOptimistic = messages().filter(isOptimisticRow)
          if (
            preserveOlder &&
            (hasLoadedOlder || messages().length > pageSize)
          ) {
            const latestIds = new Set(
              latestPage.map((m) => m.messageId || m.id)
            )
            const oldestInLatest = latestPage[0]
              ? Date.parse(latestPage[0].sentAt) || 0
              : Infinity
            const keptOlder = messages().filter(
              (m) =>
                !isOptimisticRow(m) &&
                !latestIds.has(m.messageId || m.id) &&
                (Date.parse(m.sentAt) || 0) <= oldestInLatest
            )
            setMessages(
              dedupeAndSortMessages([
                ...keptOlder,
                ...latestPage,
                ...pendingOptimistic,
              ])
            )
            if (keptOlder.length === 0) {
              hasLoadedOlder = false
              if (rows.length > 0) oldestRawId = rows[0].id
            }
            setHasMore(computeHasMore(rows))
          } else {
            hasLoadedOlder = false
            setMessages(
              dedupeAndSortMessages([...latestPage, ...pendingOptimistic])
            )
            if (rows.length > 0) oldestRawId = rows[0].id
            setHasMore(computeHasMore(rows))
          }
          if (!oldestRawId && rows.length > 0) oldestRawId = rows[0].id
          setFailed(false)
          recoveryBackoffMs = INITIAL_RECOVERY_MS
          ackLatest(rows)
        }
      } catch {
        if (!disposed) {
          setFailed(true)
          recoveryBackoffMs = Math.min(recoveryBackoffMs * 2, MAX_RECOVERY_MS)
        }
      } finally {
        if (!disposed) setPending(false)
      }
    })()
    inFlight = request
    try {
      await request
    } finally {
      inFlight = null
      drainPendingRefresh()
    }
  }

  const fetchOlder = async () => {
    if (!supportsPagination || olderInFlight || !hasMore() || !oldestRawId)
      return
    olderInFlight = true
    setFetchingOlder(true)
    try {
      const acct = convAccountId || undefined
      const rows = acct
        ? await bridge().channelMessages(
            destination.service,
            destination.conversation.id,
            pageSize,
            oldestRawId,
            acct
          )
        : await bridge().channelMessages(
            destination.service,
            destination.conversation.id,
            pageSize,
            oldestRawId
          )
      if (!disposed) {
        if (rows.length > 0) {
          hasLoadedOlder = true
          oldestRawId = rows[0].id
          const older = rows.map(toConnector)
          setMessages((current) =>
            dedupeAndSortMessages([...older, ...current])
          )
        }
        setHasMore(computeHasMore(rows))
      }
    } catch (error) {
      if (!disposed) toast.error(localError(error))
    } finally {
      olderInFlight = false
      if (!disposed) {
        setFetchingOlder(false)
      }
      drainPendingRefresh()
    }
  }

  const reactionOptions = createMemo<ConnectorReactionOptions>(() => {
    if (!isDiscord) return { reactions: [], customAllowed: false }
    const custom = guildEmojis().map((e) => ({
      emoji: `${e.animated ? "discord:a:" : "discord:"}${e.name}:${e.id}`,
      title: `:${e.name}:`,
    }))
    return {
      reactions: [...DISCORD_COMMON_REACTIONS, ...custom],
      customAllowed: custom.length > 0,
    }
  })

  let eventTimer: ReturnType<typeof setTimeout> | undefined
  // Listeners start once the owner settles so a scope disposed first leaks none.
  onSettled(() => {
    const unsubscribe = bridge().onChannelEvent((event) => {
      const eventAccountId = event.accountId || event.data?.accountId || ""
      if (
        event.service !== destination.service ||
        event.data?.channelId !== destination.conversation.id
      )
        return
      if (explicitConvAccountId) {
        if (eventAccountId !== explicitConvAccountId) return
      } else if (
        convAccountId &&
        eventAccountId &&
        eventAccountId !== convAccountId
      ) {
        return
      }
      if (event.event === "channel.synced") {
        clearTimeout(eventTimer)
        eventTimer = setTimeout(() => void refresh(true), 50)
        return
      }
      if (event.event === "message.created") {
        if (
          event.data.id &&
          typeof event.data.timestamp === "string" &&
          event.data.timestamp.length > 0
        ) {
          const incoming = toConnector(event.data as LocalMessage)
          setMessages((current) =>
            dedupeAndSortMessages([...current, incoming])
          )
          ackLatest([event.data as LocalMessage])
          return
        }
        clearTimeout(eventTimer)
        eventTimer = setTimeout(() => void refresh(true), 300)
        return
      }
      if (event.event === "message.updated") {
        if (event.data.id) {
          const updatedId = `${id}:message:${event.data.id}`
          setMessages((current) =>
            current.map((msg) => {
              if (msg.messageId !== updatedId) return msg
              const patch = toConnector({
                ...(event.data as LocalMessage),
                timestamp:
                  typeof event.data!.timestamp === "string" &&
                  event.data!.timestamp
                    ? event.data!.timestamp
                    : msg.sentAt,
              })
              return {
                ...msg,
                text: event.data!.content !== undefined ? patch.text : msg.text,
                editedAt: patch.editedAt || msg.editedAt,
                attachments:
                  event.data!.attachments !== undefined
                    ? patch.attachments
                    : event.data!.embeds !== undefined ||
                        event.data!.stickers !== undefined
                      ? [
                          ...msg.attachments,
                          ...patch.attachments.filter(
                            (added) =>
                              !msg.attachments.some(
                                (existing) =>
                                  existing.url && existing.url === added.url
                              )
                          ),
                        ]
                      : msg.attachments,
                reactions:
                  event.data!.reactions !== undefined
                    ? patch.reactions
                    : msg.reactions,
              }
            })
          )
          return
        }
        clearTimeout(eventTimer)
        eventTimer = setTimeout(() => void refresh(true), 300)
        return
      }
      if (event.event === "message.deleted") {
        if (event.data.id) {
          const deletedId = `${id}:message:${event.data.id}`
          setMessages((current) =>
            current.filter((msg) => msg.messageId !== deletedId)
          )
          return
        }
        clearTimeout(eventTimer)
        eventTimer = setTimeout(() => void refresh(true), 300)
        return
      }
      if (
        (event.event === "message.reaction.added" ||
          event.event === "message.reaction.removed") &&
        event.data.messageId
      ) {
        const targetId = `${id}:message:${event.data.messageId}`
        const added = event.event === "message.reaction.added"
        const emoji = event.data.emoji ?? ""
        const customEmojiId = event.data.customEmojiId ?? ""
        const byMe = event.data.isSelf === true
        setMessages((current) =>
          current.map((msg) => {
            if (msg.messageId !== targetId) return msg
            const list = [...(msg.reactions ?? [])]
            const idx = list.findIndex((r) =>
              customEmojiId
                ? r.customEmojiId === customEmojiId
                : r.emoji === emoji
            )
            if (added) {
              if (idx >= 0) {
                const cur = list[idx]
                list[idx] = {
                  ...cur,
                  count: byMe && cur.byMe ? cur.count : cur.count + 1,
                  byMe: cur.byMe || byMe,
                }
              } else {
                list.push({ emoji, customEmojiId, count: 1, byMe })
              }
            } else if (idx >= 0) {
              const cur = list[idx]
              if (byMe && !cur.byMe) return msg
              const nextCount = Math.max(0, cur.count - 1)
              if (nextCount === 0) list.splice(idx, 1)
              else
                list[idx] = {
                  ...cur,
                  count: nextCount,
                  byMe: byMe ? false : cur.byMe,
                }
            }
            return { ...msg, reactions: list }
          })
        )
        return
      }
      if (event.event === "message.reactions.cleared" && event.data.messageId) {
        const targetId = `${id}:message:${event.data.messageId}`
        const emoji = event.data.emoji ?? ""
        const customEmojiId = event.data.customEmojiId ?? ""
        setMessages((current) =>
          current.map((msg) => {
            if (msg.messageId !== targetId) return msg
            if (!emoji && !customEmojiId) return { ...msg, reactions: [] }
            return {
              ...msg,
              reactions: (msg.reactions ?? []).filter((r) =>
                customEmojiId
                  ? r.customEmojiId !== customEmojiId
                  : r.emoji !== emoji
              ),
            }
          })
        )
      }
    })
    void refresh(false)
    if (isDiscord && bridge().channelEmojis) {
      const acct = convAccountId || undefined
      void bridge()
        .channelEmojis?.(
          destination.service,
          destination.conversation.guildId,
          acct
        )
        .then((list) => {
          if (!disposed && Array.isArray(list)) setGuildEmojis(list)
        })
        .catch(() => {})
    }
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined
    const scheduleRecovery = () => {
      if (disposed) return
      clearTimeout(recoveryTimer)
      recoveryTimer = setTimeout(() => {
        recoveryTimer = undefined
        if (disposed) return
        const offline =
          typeof navigator !== "undefined" && navigator.onLine === false
        if (!document.hidden && !offline) {
          void refresh(true).finally(scheduleRecovery)
        } else {
          scheduleRecovery()
        }
      }, recoveryBackoffMs)
    }
    const onOnline = () => {
      if (disposed) return
      recoveryBackoffMs = INITIAL_RECOVERY_MS
      if (!document.hidden) {
        clearTimeout(recoveryTimer)
        recoveryTimer = undefined
        void refresh(true).finally(scheduleRecovery)
      } else {
        scheduleRecovery()
      }
    }
    let lastFocusRefreshAt = 0
    const refreshOnResume = () => {
      if (disposed || document.hidden) return
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false
      if (offline) return
      const now = Date.now()
      if (now - lastFocusRefreshAt < 1_500) return
      lastFocusRefreshAt = now
      recoveryBackoffMs = INITIAL_RECOVERY_MS
      clearTimeout(recoveryTimer)
      recoveryTimer = undefined
      void refresh(true).finally(scheduleRecovery)
    }
    const handleVisibilityChange = () => {
      if (!document.hidden) refreshOnResume()
    }
    window.addEventListener("online", onOnline)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    window.addEventListener("focus", refreshOnResume)
    scheduleRecovery()
    return () => {
      disposed = true
      settlePendingRefresh()
      unsubscribe()
      window.removeEventListener("online", onOnline)
      clearTimeout(recoveryTimer)
      clearTimeout(eventTimer)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      window.removeEventListener("focus", refreshOnResume)
    }
  })

  return {
    messages,
    refresh: async () => {
      if (!disposed) setPending(true)
      await refresh(true)
    },
    hasMore,
    fetchOlder,
    isFetchingOlder: fetchingOlder,
    isPending: pending,
    isError: failed,
    decision: () => "native",
    isSending: sending,
    isMutating: mutating,
    reactionOptions,
    react: (messageID, emoji) => {
      if (!isDiscord || !bridge().channelReact) return
      const rawId = extractLocalMessageId(
        destination.service,
        destination.conversation.id,
        messageID,
        explicitConvAccountId || undefined
      )
      const target = messages().find((m) => m.messageId === messageID)
      let resolvedEmoji = emoji
      let remove = false
      if (!resolvedEmoji) {
        const mine = target?.reactions.find((r) => r.byMe)
        if (!mine) return
        resolvedEmoji = mine.customEmojiId || mine.emoji
        remove = true
      } else {
        const existing = target?.reactions.find(
          (r) =>
            (r.customEmojiId && r.customEmojiId === resolvedEmoji) ||
            (!r.customEmojiId && r.emoji === resolvedEmoji)
        )
        if (existing?.byMe) remove = true
      }
      const acct = accountId()
      if (!acct) return
      setMutating(true)
      void bridge()
        .channelReact?.(
          destination.service,
          destination.conversation.id,
          rawId,
          resolvedEmoji,
          remove,
          acct,
          destination.conversation.guildId
        )
        .then(
          () => {
            if (!disposed) void refresh(true)
          },
          (error) => {
            if (!disposed) toast.error(localError(error))
          }
        )
        .finally(() => {
          if (!disposed) setMutating(false)
        })
    },
    edit: async (messageID, text) => {
      if (!isDiscord || !bridge().channelEdit) return undefined
      const acct = accountId()
      if (!acct) return undefined
      const rawId = extractLocalMessageId(
        destination.service,
        destination.conversation.id,
        messageID,
        explicitConvAccountId || undefined
      )
      setMutating(true)
      try {
        const updated = await bridge().channelEdit!(
          destination.service,
          destination.conversation.id,
          rawId,
          text,
          acct,
          destination.conversation.guildId
        )
        if (disposed || !updated) return undefined
        const mapped = toConnector(updated)
        setMessages((current) =>
          current.map((msg) =>
            msg.messageId === mapped.messageId ? mapped : msg
          )
        )
        return mapped
      } catch (error) {
        if (!disposed) toast.error(localError(error))
        throw error
      } finally {
        if (!disposed) setMutating(false)
      }
    },
    remove: (messageID) => {
      if (!isDiscord || !bridge().channelDelete) return
      const acct = accountId()
      if (!acct) return
      const rawId = extractLocalMessageId(
        destination.service,
        destination.conversation.id,
        messageID,
        explicitConvAccountId || undefined
      )
      const previous = messages()
      setMessages((current) =>
        current.filter((msg) => msg.messageId !== messageID)
      )
      setMutating(true)
      void bridge()
        .channelDelete?.(
          destination.service,
          destination.conversation.id,
          rawId,
          acct,
          destination.conversation.guildId
        )
        .then(
          () => {},
          (error) => {
            if (!disposed) {
              setMessages((current) =>
                current.some((msg) => msg.messageId === messageID)
                  ? current
                  : dedupeAndSortMessages([
                      ...current,
                      ...previous.filter((msg) => msg.messageId === messageID),
                    ])
              )
              toast.error(localError(error))
            }
          }
        )
        .finally(() => {
          if (!disposed) setMutating(false)
        })
    },
    send: (text, options) => {
      const principal = user()
      if (
        (destination.service !== "googlemessages" && !principal) ||
        sending() ||
        sessionID() !== id
      )
        return
      setSending(true)
      const sent = {
        principal: principal ?? null,
        text: text.trim(),
        sessionID: id,
        actionId: options?.retryActionId || crypto.randomUUID(),
        key: ["connector-messages", principal?.uid, id] as const,
        files: [...(options?.files ?? [])],
        replyToMessageId: options?.replyToMessageId ?? "",
        mentions: [...(options?.mentions ?? [])],
      }
      const optimisticId = `optimistic:${sent.actionId}`
      const localPreviews =
        sent.files.length > 0
          ? rememberConnectorLocalAttachments(sent.actionId, sent.files)
          : []
      const optimisticRow: ConnectorMessage = {
        id: optimisticId,
        messageId: "",
        clientActionId: sent.actionId,
        senderId: accountId(),
        senderName: "You",
        senderAvatarUrl: "",
        text: sent.text,
        sentAt: new Date().toISOString(),
        editedAt: "",
        replyToMessageId: sent.replyToMessageId,
        reactions: [],
        isFromSelf: true,
        attachments: localPreviews,
      }
      // A Google web draft may still be awaiting submission. Only insert
      // an outgoing bubble once the connector observes a matching receipt.
      const webDraft =
        destination.service === "googlemessages" &&
        (destination.conversation?.pairingMethod === "web" ||
          channels().googlemessages?.status?.pairingMethod === "web")
      if (!webDraft)
        setMessages((current) =>
          dedupeAndSortMessages([
            ...current.filter((m) => m.id !== optimisticId),
            optimisticRow,
          ])
        )
      void sendLocalMessage(bridge(), destination, text, {
        ...options,
        retryActionId: sent.actionId,
        localAccountId: accountId(),
        status: channels()[destination.service]?.status,
      })
        .then(
          async (receipt) => {
            if (!disposed) {
              opts?.onSendSuccess?.(sent)
              if (
                receipt &&
                typeof receipt === "object" &&
                "id" in receipt &&
                typeof (receipt as LocalMessage).id === "string"
              ) {
                const localMsg = receipt as LocalMessage
                const mapped = toConnector(localMsg)
                const canonical: ConnectorMessage = {
                  ...mapped,
                  clientActionId: mapped.clientActionId || sent.actionId,
                }
                setMessages((current) =>
                  dedupeAndSortMessages([
                    ...current.filter((m) => m.id !== optimisticId),
                    canonical,
                  ])
                )
                touchLocalConversationActivity(
                  destination.service,
                  destination.conversation!.id,
                  {
                    accountId:
                      accountId() || destination.conversation?.accountId,
                    messageId: localMsg.id,
                    timestamp: localMsg.timestamp || new Date().toISOString(),
                    isSelf: true,
                    isViewing: true,
                  }
                )
              }
            }
            await refresh(true)
          },
          (error) => {
            forgetConnectorLocalAttachments(sent.actionId)
            if (!disposed) {
              setMessages((current) =>
                current.filter((m) => m.id !== optimisticId)
              )
              opts?.onSendError?.(
                sent.text,
                id,
                sent.actionId,
                sent.files,
                error,
                options ?? {}
              )
              toast.error(localError(error))
            }
          }
        )
        .finally(() => {
          if (!disposed) setSending(false)
        })
    },
  }
}
