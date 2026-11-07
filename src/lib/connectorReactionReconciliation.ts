import type { ConnectorMessage, ConnectorReaction } from "@/api/connectors"
import {
  connectorReactionIdentity,
  parseGroupMeReactionKey,
} from "./connectorReactionIdentity"

export const CONNECTOR_REACTION_INTENT_TTL_MS = 15_000

export type ConnectorReactionSource = "http" | "refetch" | "socket"

export interface ConnectorReactionScope {
  uid: string
  sessionID: string
  messageID: string
}

interface ReactionIntent {
  sequence: number
  requestID: string
  desiredEmoji: string
  previous: ConnectorReaction[]
  expiresAt: number
  acknowledged: boolean
}

const intents = new Map<string, ReactionIntent>()
const latestSequences = new Map<string, number>()

const scopeKey = (scope: ConnectorReactionScope) =>
  `${scope.uid}\u0000${scope.sessionID}\u0000${scope.messageID}`

const ownEmoji = (reactions: readonly ConnectorReaction[]) => {
  const own = reactions.find((reaction) => reaction.byMe)
  return own ? connectorReactionIdentity(own) : ""
}

const log = (
  scope: ConnectorReactionScope,
  intent: ReactionIntent,
  source: ConnectorReactionSource | "optimistic" | "error" | "expired",
  state: string,
  at: number
) => {
  // IDs and ordering metadata only: never include message or chat content.
  console.debug("[connector-reaction-reconcile]", {
    at,
    source,
    state,
    requestID: intent.requestID,
    sequence: intent.sequence,
    sessionID: scope.sessionID,
    messageID: scope.messageID,
  })
}

export function optimisticConnectorReactions(
  reactions: readonly ConnectorReaction[],
  emoji: string
): ConnectorReaction[] {
  const next = reactions.map((reaction) => ({ ...reaction }))
  for (let index = next.length - 1; index >= 0; index--) {
    if (!next[index].byMe) continue
    next[index].byMe = false
    next[index].count = Math.max(0, next[index].count - 1)
    if (next[index].count === 0) next.splice(index, 1)
  }
  if (!emoji) return next
  const existing = next.find(
    (reaction) => connectorReactionIdentity(reaction) === emoji
  )
  if (existing) {
    existing.count += 1
    existing.byMe = true
  } else {
    const custom = !!parseGroupMeReactionKey(emoji)
    next.push({
      emoji: custom ? "" : emoji,
      customEmojiId: custom ? emoji : "",
      count: 1,
      byMe: true,
    })
  }
  return next
}

export function beginConnectorReactionIntent(
  scope: ConnectorReactionScope,
  message: ConnectorMessage,
  desiredEmoji: string,
  requestID: string,
  now = Date.now()
): { message: ConnectorMessage; sequence: number } {
  const key = scopeKey(scope)
  const sequence = (latestSequences.get(key) ?? 0) + 1
  latestSequences.set(key, sequence)
  const intent: ReactionIntent = {
    sequence,
    requestID,
    desiredEmoji,
    previous: message.reactions.map((reaction) => ({ ...reaction })),
    expiresAt: now + CONNECTOR_REACTION_INTENT_TTL_MS,
    acknowledged: false,
  }
  intents.set(key, intent)
  log(scope, intent, "optimistic", "pending", now)
  return {
    sequence,
    message: {
      ...message,
      reactions: optimisticConnectorReactions(message.reactions, desiredEmoji),
    },
  }
}

/**
 * Projects an incoming canonical row through the newest local intent.
 * `null` means an out-of-order HTTP response must not touch the cache.
 */
export function reconcileConnectorReactionMessage(
  scope: ConnectorReactionScope,
  message: ConnectorMessage,
  source: ConnectorReactionSource,
  sequence?: number,
  now = Date.now()
): ConnectorMessage | null {
  const key = scopeKey(scope)
  const latestSequence = latestSequences.get(key) ?? 0
  if (source === "http" && sequence !== undefined && sequence < latestSequence)
    return null

  const intent = intents.get(key)
  if (!intent) {
    // Once an intent has expired or failed, its original mutation response is
    // never authoritative. The expiry path requests a fresh REST read; only
    // that read or a socket frame may settle the visible canonical state.
    if (
      source === "http" &&
      sequence !== undefined &&
      sequence <= latestSequence
    )
      return null
    return message
  }
  if (now >= intent.expiresAt) {
    // Do not let a severely delayed copy of the mutation response become the
    // post-timeout authority. Leave the cache untouched until the expiry timer
    // launches its fresh refetch.
    if (source === "http") return null
    intents.delete(key)
    log(scope, intent, "expired", "accepted-canonical", now)
    return message
  }
  if (ownEmoji(message.reactions) === intent.desiredEmoji) {
    // Keep a short-lived confirmed intent until the bounded TTL. A duplicate
    // stale socket frame or refetch cannot undo the acknowledgement onscreen.
    intent.acknowledged = true
    log(scope, intent, source, "acknowledged", now)
    return message
  }
  log(scope, intent, source, "preserved-latest-intent", now)
  return {
    ...message,
    reactions: optimisticConnectorReactions(
      message.reactions,
      intent.desiredEmoji
    ),
  }
}

export function failConnectorReactionIntent(
  scope: ConnectorReactionScope,
  sequence: number,
  now = Date.now()
): { acknowledged: boolean; rollback: ConnectorReaction[] | null } | null {
  const key = scopeKey(scope)
  const intent = intents.get(key)
  if (!intent || intent.sequence !== sequence) return null
  // A matching socket frame proves the provider accepted the reaction even if
  // the HTTP response was lost. Keep that acknowledged intent until the
  // existing TTL so the invalidation triggered by the transport error cannot
  // let an older refetch or socket projection flicker it away.
  if (!intent.acknowledged) intents.delete(key)
  log(
    scope,
    intent,
    "error",
    intent.acknowledged ? "kept-acknowledged" : "rolled-back",
    now
  )
  return {
    acknowledged: intent.acknowledged,
    rollback: intent.acknowledged ? null : intent.previous,
  }
}

export function expireConnectorReactionIntent(
  scope: ConnectorReactionScope,
  sequence: number,
  now = Date.now()
): boolean {
  const key = scopeKey(scope)
  const intent = intents.get(key)
  if (!intent || intent.sequence !== sequence || now < intent.expiresAt)
    return false
  intents.delete(key)
  log(scope, intent, "expired", "refresh-requested", now)
  return true
}

export function resetConnectorReactionReconciliationForTests(): void {
  intents.clear()
  latestSequences.clear()
}
