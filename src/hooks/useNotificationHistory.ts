import { type Accessor, createEffect, createSignal } from "solid-js"
import { useInfiniteQuery } from "@tanstack/solid-query"
import {
  type InboxList,
  listNotifications,
  normalizeInboxRow,
} from "@/api/notifications"
import { FLAG_NOTIFICATIONS } from "@/api/features"
import { upsertV2Notification } from "@/components/v2/v2Notifications"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import {
  notificationInboxKey,
  toStoreEntry,
} from "@/hooks/useNotificationInbox"
import {
  type NotificationFilter,
  serverQueryForFilter,
} from "@/lib/notificationFilters"
import { queryClient } from "@/lib/queryClient"
import { useQueryCacheRevision } from "@/lib/untrackedQueryData"

/** Rows per "Show older" page. The server caps a page at 100. */
const NOTIFICATION_HISTORY_PAGE_SIZE = 50

const notificationHistoryKey = ["notifications", "history"] as const

export interface NotificationHistory {
  /** There may be rows older than the ones the center holds. */
  canLoadOlder: Accessor<boolean>
  /** A page of older rows is on its way. */
  loadingOlder: Accessor<boolean>
  /** The last request for older rows failed. */
  failed: Accessor<boolean>
  /** Every older row has been loaded. */
  reachedEnd: Accessor<boolean>
  /** How many older rows have been loaded, for the status line. */
  olderCount: Accessor<number>
  /** Load the next page of older rows (the first click starts the history). */
  loadOlder: () => void
  /** Try the failed page again. */
  retry: () => void
}

/**
 * Older notifications for the full-screen center, a page at a time.
 *
 * The inbox (useNotificationInbox) keeps the newest window of the feed in the
 * store and is what the bell and the popover read; it never pages, because
 * nothing that is always mounted should hold an unbounded list. This hook is
 * the part that goes further back, and only when someone asks: nothing is
 * fetched until "Show older" is pressed, and the first page starts exactly
 * where the inbox window ends, at the inbox's own `nextBefore`.
 *
 * Loaded rows go into the same store as the inbox's, through the same
 * `toStoreEntry`, so a row reads, opens, dismisses and marks read the same way
 * whichever page it came from.
 *
 * Mount it in the center only. It is cheap when idle, but it has no business
 * in the popover, which shows the newest rows and nothing else.
 */
export function useNotificationHistory(
  filter: Accessor<NotificationFilter>
): NotificationHistory {
  const enabled = useFeature(FLAG_NOTIFICATIONS)
  const { user: authUser } = useAuth()
  const uid = () => authUser()?.uid ?? ""
  const [requested, setRequested] = createSignal(false)
  const unreadOnly = () => serverQueryForFilter(filter()).unreadOnly

  // Where the inbox window ends. Read from the cache rather than through a
  // second observer on the inbox query: an observer here would refetch the
  // inbox on every mount of the center. The revision makes it reactive.
  const inboxKey = () => [...notificationInboxKey, uid()]
  const inboxRevision = useQueryCacheRevision(inboxKey)
  const inboxCursor = (): string => {
    inboxRevision()
    return queryClient.getQueryData<InboxList>(inboxKey())?.nextBefore ?? ""
  }

  const query = useInfiniteQuery(() => ({
    queryKey: [...notificationHistoryKey, unreadOnly()],
    queryFn: ({ pageParam }) =>
      listNotifications(NOTIFICATION_HISTORY_PAGE_SIZE, {
        before: pageParam,
        unreadOnly: unreadOnly(),
      }),
    initialPageParam: inboxCursor(),
    // The server sets nextBefore only when the page came back full; an empty
    // string (the schema default) is the end of the feed.
    getNextPageParam: (lastPage) => lastPage.nextBefore || undefined,
    enabled: enabled() && requested() && uid() !== "" && inboxCursor() !== "",
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  }))

  // Older rows join the store from an effect, the same way the inbox's own
  // rows do.
  createEffect(() => {
    if (!enabled() || !query.isSuccess) return
    const owner = uid()
    for (const page of query.data?.pages ?? []) {
      for (const row of page.items) {
        // Approval rows from older pages are not offered in place: whether an
        // approval is still open is only known for the inbox window, and a
        // button that 409s is worse than opening it from Tool approvals.
        upsertV2Notification(toStoreEntry(normalizeInboxRow(row), owner, null))
      }
    }
  })

  return {
    canLoadOlder: () =>
      enabled() &&
      inboxCursor() !== "" &&
      (!requested() || query.hasNextPage) &&
      !query.isFetching,
    loadingOlder: () => query.isFetching,
    failed: () => query.isError,
    reachedEnd: () => requested() && query.isSuccess && !query.hasNextPage,
    olderCount: () =>
      query.isSuccess
        ? (query.data?.pages ?? []).reduce(
            (total, page) => total + page.items.length,
            0
          )
        : 0,
    loadOlder: () => {
      if (!requested()) {
        setRequested(true)
        return
      }
      if (query.hasNextPage && !query.isFetchingNextPage) {
        void query.fetchNextPage()
      }
    },
    retry: () => {
      if (query.hasNextPage) void query.fetchNextPage()
      else void query.refetch()
    },
  }
}
