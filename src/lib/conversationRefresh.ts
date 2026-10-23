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

// TanStack refetches the previous number of pages, not the previous ID range.
// Extend its last planned page through the reader's old boundary. fetchNextPage
// already has all previous pages, so ordinary pagination keeps its plain cursor.
export function nextConversationPageParam(
  lastPage: ConversationPage,
  pages: ConversationPage[],
  previous: ConversationInfiniteData | undefined
): ConversationPageParam | undefined {
  if (!lastPage.nextCursor) return
  const through = oldestLoadedConversation(previous)
  return through && previous && pages.length === previous.pages.length - 1
    ? { cursor: lastPage.nextCursor, through }
    : lastPage.nextCursor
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
