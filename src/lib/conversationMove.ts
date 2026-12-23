import type { Session } from "@/api/sessions"
import type { ConversationInfiniteData } from "@/lib/conversationCacheUpdates"
import { conversationStartOf } from "@/lib/conversationStart"
import { mainAgentDisplayName } from "@/lib/mainAgentIdentity"
import type { Memory } from "@/types/memory"

// A feed restored from the persisted cache holds its timestamps as the strings
// they were saved as, not as Dates, so this never calls a Date method on one.
// NaN for a timestamp that cannot be read.
const timeOf = (memory: Memory): number => new Date(memory.timestamp).getTime()

// A pair whose time cannot be read has no place in a conversation's order.
// Guessing one could sweep it into, or out of, the conversation being moved,
// so the early update is skipped and the refetch shows the server's answer.
const allPlaceable = (items: readonly Memory[]): boolean =>
  items.every((item) => Number.isFinite(timeOf(item)))

/**
 * Split a thread's cached feed the way the backend moves a conversation: the
 * pair it starts with and every later pair, up to the next conversation that
 * started in the thread, leave; everything else stays.
 *
 * This lets the move show at once. The source feed drops the conversation and
 * the new chat opens already holding it, while both are refetched behind the
 * scenes for the authoritative result. Returns null when the pair is not in
 * the cache, in which case there is nothing to show early.
 */
export function splitCachedConversation(
  data: ConversationInfiniteData | undefined,
  fromPairId: string
): { remaining: ConversationInfiniteData; moved: Memory[] } | null {
  if (!data) return null
  const loaded = data.pages.flatMap((page) => page.items)
  if (!allPlaceable(loaded)) return null
  const ordered = loaded.toSorted((a, b) => timeOf(a) - timeOf(b))
  const start = ordered.findIndex((item) => item.id === fromPairId)
  if (start < 0) return null
  const next = ordered.findIndex(
    (item, index) => index > start && conversationStartOf(item) !== undefined
  )
  const moved = ordered.slice(start, next < 0 ? undefined : next)
  const movedIds = new Set(moved.map((item) => item.id))
  return {
    moved,
    remaining: {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.filter((item) => !movedIds.has(item.id)),
      })),
    },
  }
}

/** A feed cache holding just the moved conversation, newest pair first. */
export function conversationCacheFor(
  moved: readonly Memory[]
): ConversationInfiniteData {
  return {
    pages: [{ items: moved.toReversed(), nextCursor: "" }],
    pageParams: [""],
  }
}

/**
 * Put a conversation back into the cached feed of the chat it came from: the
 * reverse of `splitCachedConversation`, for a move that is being undone.
 *
 * The pairs keep the times they were said, so they slot back in where they
 * were. When the cached feed has older pages still to load, pairs older than
 * anything loaded are left out: they belong above the loaded window and will
 * arrive with it. Returns null when there is no cached feed to merge into.
 */
export function mergeCachedConversation(
  data: ConversationInfiniteData | undefined,
  returning: readonly Memory[]
): ConversationInfiniteData | null {
  const [first, ...rest] = data?.pages ?? []
  if (!data || !first) return null
  if (
    !allPlaceable(returning) ||
    !allPlaceable(data.pages.flatMap((page) => page.items))
  ) {
    return null
  }
  const present = new Set(
    data.pages.flatMap((page) => page.items.map((item) => item.id))
  )
  const hasOlderPages = !!data.pages[data.pages.length - 1]?.nextCursor
  // A window emptied by the move out has nothing to be older than, so every
  // returning pair belongs in it.
  const loadedTimes = data.pages.flatMap((page) => page.items.map(timeOf))
  const oldestLoaded = loadedTimes.length
    ? Math.min(...loadedTimes)
    : Number.NEGATIVE_INFINITY
  const joining = returning.filter(
    (item) =>
      !present.has(item.id) && (!hasOlderPages || timeOf(item) >= oldestLoaded)
  )
  if (joining.length === 0) return data
  return {
    ...data,
    pages: [
      {
        ...first,
        items: [...first.items, ...joining].toSorted(
          (a, b) => timeOf(b) - timeOf(a)
        ),
      },
      ...rest,
    ],
  }
}

/**
 * Where the open chat's conversation was moved from, when the chat was created
 * by a move: the origin chat's id and, when it can be named, the name to show
 * for it. Undefined for an ordinary chat.
 *
 * `main` is the workspace's Main as the rest of the app names it. Main is
 * called by its agent's name everywhere else (the header, the sidebar, the
 * "Added to …" notice), not by its thread's stored title, so it is here too.
 */
export function movedFromOrigin(
  threadId: string | null,
  sessions: readonly Session[],
  main?: { mainThreadId: string; name: string }
): { threadId: string; title?: string } | undefined {
  if (!threadId) return undefined
  const originId = sessions.find((session) => session.id === threadId)?.metadata
    ?.movedFrom?.threadID
  if (!originId) return undefined
  if (main && originId === main.mainThreadId) {
    return { threadId: originId, title: main.name }
  }
  const origin = sessions.find((session) => session.id === originId)
  if (!origin) {
    // The account's own Main has no row of its own in the list.
    return originId === "main"
      ? { threadId: originId, title: main?.name ?? mainAgentDisplayName() }
      : { threadId: originId }
  }
  const title =
    origin.threadKind === "main"
      ? mainAgentDisplayName(origin.title)
      : origin.title.trim()
  return { threadId: originId, ...(title ? { title } : {}) }
}
