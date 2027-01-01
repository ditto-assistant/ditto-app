import type {
  ConversationInfiniteData,
  ConversationPage,
} from "./conversationCacheUpdates"

export interface ConversationBoundary {
  id: string
  timestamp: string
}
export type ConversationPageParam =
  | string
  | {
      cursor: string
      through: ConversationBoundary
      refreshSize?: number
    }

/** Rows a history read asks for by default (see fetchConversationHistoryPage). */
export const CONVERSATION_PAGE_SIZE = 5
/** The most the server returns at once. */
export const CONVERSATION_PAGE_SIZE_MAX = 20

/**
 * The size to ask for so that a refresh of `count` cached rows ends where they
 * did: a smaller read needs several round trips, a larger one shifts every
 * older page. Undefined for the default size.
 */
export function conversationRefreshSize(
  count: number,
  hasOlder: boolean
): number | undefined {
  if (count <= 0 || count > CONVERSATION_PAGE_SIZE_MAX) return
  if (count > CONVERSATION_PAGE_SIZE) return count
  return hasOlder && count < CONVERSATION_PAGE_SIZE ? count : undefined
}

export function oldestLoadedConversation(
  data: ConversationInfiniteData | undefined
): ConversationBoundary | undefined {
  let oldest
  for (let i = (data?.pages.length ?? 0) - 1; i >= 0; i--) {
    oldest = data!.pages[i].items.at(-1)
    if (oldest) break
  }
  if (!oldest) return
  const timestamp = new Date(oldest.timestamp)
  if (!Number.isFinite(timestamp.getTime())) return
  return { id: oldest.id, timestamp: timestamp.toISOString() }
}

// Preserve each cached page's boundary, including pages currently hidden by
// progressive reveal. Preserving only the final page retains the total cache
// but moves already visible rows into a hidden page after new head arrivals.
export function conversationRefreshBoundary(
  previous: ConversationInfiniteData | undefined,
  pageIndex: number
): ConversationBoundary | undefined {
  const page = previous?.pages[pageIndex]
  return page
    ? oldestLoadedConversation({ pages: [page], pageParams: [] })
    : undefined
}

// fetchNextPage already has all previous pages, so ordinary pagination keeps
// its plain cursor. A refetch extends each planned page to its old boundary.
export function nextConversationPageParam(
  lastPage: ConversationPage,
  pages: ConversationPage[],
  previous: ConversationInfiniteData | undefined
): ConversationPageParam | undefined {
  if (!lastPage.nextCursor) return
  const through = conversationRefreshBoundary(previous, pages.length)
  if (!through) return lastPage.nextCursor
  // An unknown burst can push a refresh into the next cached page. Only
  // request its remaining suffix, then preserve that smaller page on future
  // refreshes. Never derive a cursor from a row ID.
  const cached = previous?.pages[pages.length]
  const lastID = lastPage.items.at(-1)?.id
  if (cached && lastID) {
    const index = cached.items.findIndex((item) => item.id === lastID)
    const refreshSize = conversationRefreshSize(
      cached.items.length - index - 1,
      !!cached.nextCursor
    )
    if (refreshSize)
      return { cursor: lastPage.nextCursor, through, refreshSize }
  }
  return { cursor: lastPage.nextCursor, through }
}

export function reachesConversationBoundary(
  page: ConversationPage,
  through: ConversationBoundary
): boolean {
  const boundaryTime = Date.parse(through.timestamp)
  return page.items.some((item) => {
    const time = new Date(item.timestamp).getTime()
    // Postgres timestamps can differ below Date's millisecond precision. An
    // ID comparison in the same millisecond could stop before the old anchor.
    return item.id === through.id || time < boundaryTime
  })
}
