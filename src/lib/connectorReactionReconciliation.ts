import type { ConnectorMessage, ConnectorReaction } from "@/api/connectors"
import {
  connectorReactionIdentity,
  parseDiscordReactionKey,
  parseGroupMeReactionKey,
} from "./connectorReactionIdentity"

export const CONNECTOR_REACTION_INTENT_TTL_MS = 15_000

export type ConnectorReactionSource = "http" | "refetch" | "socket"

/**
 * How the provider applies a reaction request.
 *
 * - `replace`: each person holds one reaction; a key replaces it and "" clears
 *   it (Telegram, Slack, GroupMe).
 * - `toggle`: each person can hold several; a key adds or removes that one
 *   reaction and leaves the others, and "" removes the first one the person
 *   holds (desktop-relayed Discord: backend `reactDesktopDiscordMessage`).
 */
export type ConnectorReactionMode = "replace" | "toggle"

export interface ConnectorReactionScope {
  uid: string
  sessionID: string
  messageID: string
}

interface ReactionIntent {
  sequence: number
  requestID: string
  mode: ConnectorReactionMode
  /** The user's own reactions once the provider applies this tap (`ownState`). */
  desired: string
  previous: ConnectorReaction[]
  expiresAt: number
  acknowledged: boolean
  /**
   * Whether a socket frame or refetch that shows `desired` proves the
   * provider applied this tap. It does not when an earlier request asked for
   * the same reactions or the row already showed them when the tap landed:
   * such a row may come from that request or that moment, so only this tap's
   * own HTTP response confirms it (DITTO-3893).
   */
  confirmable: boolean
}

const intents = new Map<string, ReactionIntent>()
const latestSequences = new Map<string, number>()
/** Per message: what the user held when each tap landed and what each asked for. */
const seenOwnStates = new Map<string, Set<string>>()

const scopeKey = (scope: ConnectorReactionScope) =>
  `${scope.uid}\u0000${scope.sessionID}\u0000${scope.messageID}`

const ownEmoji = (reactions: readonly ConnectorReaction[]) => {
  const own = reactions.find((reaction) => reaction.byMe)
  return own ? connectorReactionIdentity(own) : ""
}

/** Every reaction the user holds, by identity, in row order. */
const ownIdentities = (reactions: readonly ConnectorReaction[]) => {
  const own: string[] = []
  for (const reaction of reactions) {
    const identity = connectorReactionIdentity(reaction)
    if (reaction.byMe && identity && !own.includes(identity)) own.push(identity)
  }
  return own
}

/**
 * What the user holds, comparable across rows: the one reaction for `replace`
 * (the first one marked mine), the set of them for `toggle`.
 */
const ownState = (
  mode: ConnectorReactionMode,
  reactions: readonly ConnectorReaction[]
) =>
  mode === "toggle"
    ? ownIdentities(reactions).sort().join("\n")
    : ownEmoji(reactions)

const ownList = (state: string) => (state ? state.split("\n") : [])

/** A reaction the user just gave, stored as the provider stores that key. */
const givenReaction = (key: string): ConnectorReaction => {
  if (parseGroupMeReactionKey(key))
    return { emoji: "", customEmojiId: key, count: 1, byMe: true }
  const discord = parseDiscordReactionKey(key)
  if (discord)
    return {
      emoji: `:${discord.name}:`,
      customEmojiId: key,
      count: 1,
      byMe: true,
    }
  return { emoji: key, customEmojiId: "", count: 1, byMe: true }
}

/**
 * The row with exactly `own` as the user's reactions: a reaction the user no
 * longer holds loses their count, one they now hold gains it, and other
 * people's counts are kept.
 */
function projectOwnConnectorReactions(
  reactions: readonly ConnectorReaction[],
  own: readonly string[]
): ConnectorReaction[] {
  const next: ConnectorReaction[] = []
  for (const reaction of reactions) {
    const held = own.includes(connectorReactionIdentity(reaction))
    if (reaction.byMe && !held) {
      if (reaction.count > 1)
        next.push({ ...reaction, byMe: false, count: reaction.count - 1 })
    } else if (!reaction.byMe && held) {
      next.push({ ...reaction, byMe: true, count: reaction.count + 1 })
    } else next.push({ ...reaction })
  }
  for (const key of own)
    if (!next.some((reaction) => connectorReactionIdentity(reaction) === key))
      next.push(givenReaction(key))
  return next
}

/** What the user holds once a `toggle` provider applies `key`. */
const toggledOwn = (reactions: readonly ConnectorReaction[], key: string) => {
  const own = ownIdentities(reactions)
  if (!key) return own.slice(1)
  return own.includes(key)
    ? own.filter((identity) => identity !== key)
    : [...own, key]
}

const projectIntent = (
  intent: ReactionIntent,
  reactions: readonly ConnectorReaction[]
) =>
  intent.mode === "toggle"
    ? projectOwnConnectorReactions(reactions, ownList(intent.desired))
    : optimisticConnectorReactions(reactions, intent.desired)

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
  } else next.push(givenReaction(emoji))
  return next
}

/**
 * Draws a tap at once and makes it the newest intent for its message. `emoji`
 * is the key the tap sends ("" clears in `replace` mode and removes the first
 * reaction the user holds in `toggle` mode).
 */
export function beginConnectorReactionIntent(
  scope: ConnectorReactionScope,
  message: ConnectorMessage,
  emoji: string,
  requestID: string,
  now = Date.now(),
  mode: ConnectorReactionMode = "replace"
): { message: ConnectorMessage; sequence: number } {
  const key = scopeKey(scope)
  const sequence = (latestSequences.get(key) ?? 0) + 1
  latestSequences.set(key, sequence)
  const reactions =
    mode === "toggle"
      ? projectOwnConnectorReactions(
          message.reactions,
          toggledOwn(message.reactions, emoji)
        )
      : optimisticConnectorReactions(message.reactions, emoji)
  const desired = mode === "toggle" ? ownState(mode, reactions) : emoji
  const held = ownState(mode, message.reactions)
  const seen = seenOwnStates.get(key) ?? new Set<string>()
  seenOwnStates.set(key, seen)
  const confirmable = desired !== held && !seen.has(desired)
  seen.add(held)
  seen.add(desired)
  const intent: ReactionIntent = {
    sequence,
    requestID,
    mode,
    desired,
    previous: message.reactions.map((reaction) => ({ ...reaction })),
    expiresAt: now + CONNECTOR_REACTION_INTENT_TTL_MS,
    acknowledged: false,
    confirmable,
  }
  intents.set(key, intent)
  log(scope, intent, "optimistic", "pending", now)
  return { sequence, message: { ...message, reactions } }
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
  if (ownState(intent.mode, message.reactions) === intent.desired) {
    // The tap's own response always confirms it; another row only when no
    // other request or earlier row could have shown the same reactions.
    if (source !== "http" && !intent.confirmable) {
      log(scope, intent, source, "matched-unconfirmed", now)
      return message
    }
    // Keep a short-lived confirmed intent until the bounded TTL. A duplicate
    // stale socket frame or refetch cannot undo the acknowledgement onscreen.
    intent.acknowledged = true
    log(scope, intent, source, "acknowledged", now)
    return message
  }
  log(scope, intent, source, "preserved-latest-intent", now)
  return { ...message, reactions: projectIntent(intent, message.reactions) }
}

export function failConnectorReactionIntent(
  scope: ConnectorReactionScope,
  sequence: number,
  now = Date.now()
): { acknowledged: boolean; rollback: ConnectorReaction[] | null } | null {
  const key = scopeKey(scope)
  const intent = intents.get(key)
  if (!intent || intent.sequence !== sequence) return null
  // TLA+ counterexample (noRollbackAfterExpiry):
  // State 1 (init) -> State 2 (tapA: seq=1, desired="A", previous="")
  // -> State 3 (expireTimer: now >= expiresAt) -> State 4 (failHttp1: rolled back
  // to stale previous snapshot). Match reconcileConnectorReactionMessage by
  // ignoring late HTTP failures after expiry so the expiry refresh settles state.
  if (now >= intent.expiresAt)
    return intent.acknowledged ? { acknowledged: true, rollback: null } : null
  // A confirming row proves the provider accepted the reaction even if the
  // HTTP response was lost. Keep that acknowledged intent until the existing
  // TTL so the invalidation triggered by the transport error cannot let an
  // older refetch or socket projection flicker it away.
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
  seenOwnStates.clear()
}
