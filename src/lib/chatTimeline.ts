import { messageRenderKey } from "./messageRenderKeys"
import type { ChatSocketEvent } from "@/api/chatSocket"
import {
  compactionEntryKey,
  compactionEntryTimestamp,
  type ThreadCompactionEntry,
} from "@/api/threadCompaction"
import {
  type ConversationStart,
  conversationStartOf,
} from "@/lib/conversationStart"
import { localDayKey } from "@/lib/chatTimeDistance"
import type { FoldedThreadMarker } from "@/lib/foldedThreads"
import type { Memory } from "@/types/memory"

export type ChatTimelineEntry =
  | {
      key: string
      kind: "memory"
      message: Memory
    }
  | {
      key: string
      kind: "failed"
      message: ChatSocketEvent
    }
  | {
      key: string
      kind: "compaction"
      entry: ThreadCompactionEntry
    }
  | {
      key: string
      kind: "conversation-start"
      start: ConversationStart
      at: Date
      /** The pair the conversation starts with: the one the divider sits above. */
      pairId: string
    }
  | {
      /** `folded-thread:<threadId>`: one of the agent's other chats. */
      key: string
      kind: "folded-thread"
      thread: FoldedThreadMarker
      at: Date
    }
  | {
      /** `day:2026-09-30`: stable while older rows of that day page in above. */
      key: string
      kind: "day"
      /** The first row of the day, which the divider sits above. */
      at: Date
    }
  | {
      /** `home-opening`: Ditto's opening turn when Home is Main (DITTO-3082). */
      key: typeof HOME_OPENING_KEY
      kind: "home-opening"
    }

/** One opening turn per feed, so its row keeps one identity. */
export const HOME_OPENING_KEY = "home-opening"

export interface ChatTimelineOptions {
  /**
   * The thread has older messages that are not loaded yet. A conversation that
   * starts at the top of the loaded window still follows something, so its
   * divider is drawn; without older messages it opens the thread and a divider
   * above it would separate it from nothing.
   */
  hasEarlierMessages?: boolean
  /**
   * Mark where each calendar day begins. Only a timeline that spans more than
   * one day gets any: a chat held in a single sitting has nothing to separate.
   */
  dayDividers?: boolean
  /**
   * The agent's other chats, drawn as pills at the time each began
   * (DITTO-2110). A pill older than the loaded window waits until older
   * messages load, so it never appears out of order above them; one newer
   * than every loaded row closes the timeline.
   */
  foldedThreads?: readonly FoldedThreadMarker[]
  /**
   * Ditto's opening turn when Home is Main (DITTO-3082). It sits directly
   * after the row it was opened on (`afterKey`, a timeline key), so turns sent
   * afterwards land below it and it scrolls away as the chat continues. With
   * no anchor (an empty chat, or the anchor row gone) it closes the timeline.
   */
  homeOpening?: { afterKey: string | null }
}

const FAILED_MESSAGE_TOAST_MAX_AGE_MS = 2 * 60 * 1000

const timestampOrInfinity = (value: Date | string | undefined) => {
  const timestamp =
    value instanceof Date ? value.getTime() : Date.parse(value ?? "")
  return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY
}

const failedMessageTimestamp = (message: ChatSocketEvent) =>
  timestampOrInfinity(message.createdAt)

/**
 * The feed key of a turn's row. A turn is ONE row from send to finish: its
 * pending, streaming, finished and failed phases all render under the key of
 * the id it was first drawn with (see messageRenderKeys), so a phase change
 * updates that row instead of removing it and adding another.
 */
export const turnRowKey = (id: string) => `memory:${messageRenderKey(id)}`

/** A client-side id for a turn not yet saved as a pair. */
const isSyntheticTurnID = (id: string) =>
  id.startsWith("pending-") || id.startsWith("remote-")

const failedMessageKey = (message: ChatSocketEvent, index: number) => {
  // A failed command turn streamed as `remote-<turnID>`; its durable failure
  // is the same turn, so it takes over that row rather than replacing it.
  const turnID = message.messageID || message.id
  if (turnID) return turnRowKey(`remote-${turnID}`)
  return `failed:${
    message.clientMessageID ||
    `${message.sequence}:${message.createdAt || message.updatedAt}:${index}`
  }`
}

/**
 * Merge completed conversation pairs, durable failures and compaction markers
 * into one oldest-first timeline. Failed rows use createdAt deliberately:
 * updatedAt changes when a row is retried or otherwise touched and must never
 * make an old prompt look newly sent. A compaction marker sorts just after the
 * newest pair it folded (its anchor). Only the nearest boundary before the
 * loaded window belongs at the top; older passes remain in summary history
 * and regain their timeline positions when older messages are loaded.
 *
 * A pair that began a new conversation in this thread (see
 * `@/lib/conversationStart`) gets a divider entry directly above it.
 */
export function buildChatTimeline(
  messages: Memory[],
  failedMessages: ChatSocketEvent[],
  compactions: ThreadCompactionEntry[] = [],
  options: ChatTimelineOptions = {}
): ChatTimelineEntry[] {
  // A failed command turn has two representations: the live `remote-<turnID>`
  // row that streamed (and ended with the error text), and the durable failed
  // queue row with Retry. Show the actionable one only, or the prompt appears
  // twice and the visible error row offers no way to recover. Match by row
  // key, not raw id: once the live row is renamed to a saved pair id it still
  // renders under its `remote-<turnID>` key.
  const failedLiveRowKeys = new Set(
    failedMessages.flatMap((message) => {
      const turnID = message.messageID || message.id
      return turnID ? [turnRowKey(`remote-${turnID}`)] : []
    })
  )
  const visibleMessages = failedLiveRowKeys.size
    ? messages.filter(
        (message) => !failedLiveRowKeys.has(turnRowKey(message.id))
      )
    : messages
  const entries = [
    ...visibleMessages.map((message, index) => ({
      entry: {
        key: turnRowKey(message.id),
        kind: "memory" as const,
        message,
      },
      timestamp: timestampOrInfinity(message.timestamp),
      kindOrder: 0,
      stableOrder: index,
    })),
    ...failedMessages.map((message, index) => ({
      entry: {
        key: failedMessageKey(message, index),
        kind: "failed" as const,
        message,
      },
      timestamp: failedMessageTimestamp(message),
      kindOrder: 1,
      stableOrder: message.sequence || index,
    })),
    ...compactions.map((entry, index) => ({
      entry: {
        key: compactionEntryKey(entry),
        kind: "compaction" as const,
        entry,
      },
      timestamp: compactionEntryTimestamp(entry),
      kindOrder: 2,
      stableOrder: entry.id || index,
    })),
  ]

  // One row per key. Two representations of one turn (a synthetic
  // `pending-*`/`remote-*` row and its saved pair that the cache has not
  // dropped yet) must not both claim a row: a repeated key would make the
  // feed's <For> place one row in two slots. The row keeps the first slot in
  // render order and shows the saved pair's data when both are present.
  const slotByKey = new Map<string, number>()
  const timeline: ChatTimelineEntry[] = []
  for (const { entry } of entries.sort(
    (a, b) =>
      a.timestamp - b.timestamp ||
      a.kindOrder - b.kindOrder ||
      a.stableOrder - b.stableOrder
  )) {
    const slot = slotByKey.get(entry.key)
    if (slot === undefined) {
      slotByKey.set(entry.key, timeline.length)
      timeline.push(entry)
      continue
    }
    const kept = timeline[slot]!
    if (
      kept.kind === "memory" &&
      entry.kind === "memory" &&
      isSyntheticTurnID(kept.message.id) &&
      !isSyntheticTurnID(entry.message.id)
    )
      timeline[slot] = { ...kept, message: entry.message }
  }

  // The history endpoint returns all passes, independently of message paging.
  // Keep one leading boundary, not a pile of markers for unloaded messages.
  // Failed prompts are real timeline rows too. With no rows, retain one summary.
  const firstMessage = timeline.findIndex(
    (entry) => entry.kind !== "compaction"
  )
  const boundary = firstMessage < 0 ? timeline.length - 1 : firstMessage - 1
  const withStarts = withConversationStarts(
    timeline.slice(Math.max(0, boundary)),
    options.hasEarlierMessages === true
  )
  const withFolded = options.foldedThreads?.length
    ? withFoldedThreads(
        withStarts,
        options.foldedThreads,
        options.hasEarlierMessages === true
      )
    : withStarts
  const withDays = options.dayDividers
    ? withDayDividers(withFolded)
    : withFolded
  return options.homeOpening
    ? withHomeOpening(withDays, options.homeOpening.afterKey)
    : withDays
}

function withHomeOpening(
  timeline: ChatTimelineEntry[],
  afterKey: string | null
): ChatTimelineEntry[] {
  const opening: ChatTimelineEntry = {
    key: HOME_OPENING_KEY,
    kind: "home-opening",
  }
  const anchor =
    afterKey === null
      ? -1
      : timeline.findIndex((entry) => entry.key === afterKey)
  if (anchor < 0) return [...timeline, opening]
  return [
    ...timeline.slice(0, anchor + 1),
    opening,
    ...timeline.slice(anchor + 1),
  ]
}

const rowTimestamp = (entry: ChatTimelineEntry) =>
  entry.kind === "memory"
    ? timestampOrInfinity(entry.message.timestamp)
    : entry.kind === "failed"
      ? failedMessageTimestamp(entry.message)
      : entry.kind === "folded-thread"
        ? entry.at.getTime()
        : Number.NaN

/**
 * Place each pill directly above the first row that came after it. Rows that
 * carry no time of their own (compaction markers) and conversation dividers
 * keep their place relative to the row they belong to.
 */
function withFoldedThreads(
  timeline: ChatTimelineEntry[],
  folded: readonly FoldedThreadMarker[],
  hasEarlierMessages: boolean
): ChatTimelineEntry[] {
  const rowTimes = timeline
    .map(rowTimestamp)
    .filter((at) => Number.isFinite(at))
  const windowStart =
    hasEarlierMessages && rowTimes.length > 0
      ? Math.min(...rowTimes)
      : Number.NEGATIVE_INFINITY
  const pending = folded
    .filter((thread) => thread.at.getTime() >= windowStart)
    .map(
      (thread): ChatTimelineEntry => ({
        key: `folded-thread:${thread.threadId}`,
        kind: "folded-thread",
        thread,
        at: thread.at,
      })
    )
  if (pending.length === 0) return timeline
  const result: ChatTimelineEntry[] = []
  let next = 0
  for (const entry of timeline) {
    // A divider sits above its pair; a pill older than that pair goes above
    // the divider, so compare against the pair the divider introduces.
    const at =
      entry.kind === "conversation-start"
        ? entry.at.getTime()
        : rowTimestamp(entry)
    if (Number.isFinite(at)) {
      while (next < pending.length && rowTimestamp(pending[next]) <= at) {
        result.push(pending[next])
        next += 1
      }
    }
    result.push(entry)
  }
  while (next < pending.length) {
    result.push(pending[next])
    next += 1
  }
  return result
}

/**
 * Insert a divider above the first row of each calendar day (the reader's
 * local day). A day that opens with a new conversation needs none: that
 * marker already carries the date.
 */
function withDayDividers(timeline: ChatTimelineEntry[]): ChatTimelineEntry[] {
  const days = new Set<string>()
  for (const entry of timeline) {
    const day = localDayKey(rowTimestamp(entry))
    if (day) days.add(day)
  }
  if (days.size < 2) return timeline

  const result: ChatTimelineEntry[] = []
  let currentDay = ""
  for (const entry of timeline) {
    const at = rowTimestamp(entry)
    const day = localDayKey(at)
    if (day && day !== currentDay) {
      currentDay = day
      if (result.at(-1)?.kind !== "conversation-start") {
        result.push({ key: `day:${day}`, kind: "day", at: new Date(at) })
      }
    }
    result.push(entry)
  }
  return result
}

/**
 * Insert a divider above every pair that began a new conversation. The divider
 * is keyed by its pair, so it keeps its place and identity across refetches
 * exactly as the pair's own row does.
 */
function withConversationStarts(
  timeline: ChatTimelineEntry[],
  hasEarlierMessages: boolean
): ChatTimelineEntry[] {
  const result: ChatTimelineEntry[] = []
  for (const entry of timeline) {
    const start =
      entry.kind === "memory" ? conversationStartOf(entry.message) : undefined
    if (
      entry.kind === "memory" &&
      start &&
      (result.length > 0 || hasEarlierMessages)
    ) {
      result.push({
        key: `conversation-start:${messageRenderKey(entry.message.id)}`,
        kind: "conversation-start",
        start,
        // A feed restored from the persisted cache holds its timestamps as
        // the strings they were saved as, not as Dates.
        at: new Date(entry.message.timestamp),
        pairId: entry.message.id,
      })
    }
    result.push(entry)
  }
  return result
}

/**
 * Historical message replay should restore the inline failure card silently.
 * A toast is only useful for a failure that just happened while the user is
 * present. failedAt is the durable failure-transition time; createdAt may be
 * weeks old when the user explicitly retries an older prompt.
 */
export function shouldToastFailedMessage(
  event: ChatSocketEvent,
  uid: string,
  now = Date.now()
) {
  if (
    event.type !== "message" ||
    event.status !== "failed" ||
    (event.authorUID && event.authorUID !== uid)
  ) {
    return false
  }
  const failedAt = timestampOrInfinity(event.failedAt)
  return (
    Number.isFinite(failedAt) &&
    Math.abs(now - failedAt) <= FAILED_MESSAGE_TOAST_MAX_AGE_MS
  )
}
