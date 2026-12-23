# Chat History Pagination

This note documents how older-message pagination works in `ditto-app` for the v5 conversation feed (`GET /api/v5/users/{user_id}/conversations`) and connector chat history, how overlapping refreshes are handled, and how failed page loads recover.

## Feed Model and Bounded Window

`ConversationProvider` (`src/hooks/useConversationHistory.tsx`) uses TanStack Solid Query's `useInfiniteQuery` without `maxPages`:

- Page 0 is the newest window (`cursor=""`). Each call to `fetchNextPage` appends an older page using the previous page's `nextCursor`.
- `visiblePageCount` bounds how many cached pages are projected into `messages()`. When the reader returns to the latest message and settles, `releaseScrolledHistory` trims off-screen older pages from the cache so memory stays bounded.
- `ChatFeed` (`src/components/ChatFeed.tsx`) triggers `fetchApproachingOlderMessages` when `ChatScroller` nears the oldest rendered row (`onApproachingOlder`) or when the initial window does not fill the viewport (`onUnderfilled`). It never pages while the transcript is hidden (`canPageHistory()`).

## Cancellation Is Not a Failure

Background invalidations can overlap an in-flight older-page fetch. Common examples at startup or reconnect include the away-digest endpoint (`POST /api/v5/home/away-digest`), WebSocket `pair.created` / `sync.required` events, and visibility/focus refetches.

In `@tanstack/query-core`, `invalidateQueries` / `refetch` defaults to `cancelRefetch: true`, which cancels the active retryer silently and swaps `query.#retryer` to the new head refetch. If a second invalidation cancels that replacement retryer, the original `fetchNextPage({ throwOnError: true })` promise rejects directly with `CancelledError`. An explicit `cancelOlderPageFetch()` or `AbortSignal` abort can also reject with `CancelledError` or `AbortError`.

To prevent false `"Couldn't load older messages"` alerts and state drift:

1. `isRequestCancelledError` (`src/lib/errors/userFacingError.ts`) detects TanStack's `CancelledError` (`isCancelledError`), `AbortError`, and wrapped `cause` chains.
2. `useConversationHistory`'s `loadMore` catches cancellations (and checks `attempt.cancelled`), rolls back the optimistic `visiblePageCount + 1` increment to the actual held page count, and resolves `false` instead of throwing.
3. If a single superseding head refetch resolves without appending a new page (`pagesAfter <= pagesBefore`), `loadMore` also restores `visiblePageCount` and returns `false` so callers know no older page landed.
4. `useConnectorMessages`'s `fetchOlder` applies the same `isRequestCancelledError` guard before propagating errors to `ConnectorChatSurface`.
5. When `fetchApproachingOlderMessages` receives `false` without an error, `ChatFeed` does not mark `autoLoadFailed` or alert the user. If the feed is still fetching, it records `resumeOlderPage` so the post-fetch effect resumes once the head refresh completes; if idle, it schedules a bounded retry (at most 2 frames) for explicit user scroll or underfill attempts.

## Error Classification and Retry Flow

Real failures (network offline, 5xx / `conversation_feed_unavailable`, auth expiry, or 400 `conversation_feed_invalid`) propagate to `ChatFeed`:

- `toUserFacingError` maps `conversation_feed_invalid` to a retryable stale-cursor message (pinned to `action: "retry"`, `retryable: true`) and `conversation_feed_unavailable` to a retryable unavailable message.
- `ChatFeed` reports the error through `notifyError` (toast + notification inbox with a working `onRetry` callback) and stores a per-scope `olderLoadError` rendered inline at the top of `MessagesList` via `OlderHistoryErrorRow` (`src/components/chat/OlderHistoryErrorRow.tsx`).
- Because a reader parked at the top of the transcript cannot trigger another `onScroll` event after the toast auto-dismisses, `OlderHistoryErrorRow` keeps the reason and retry button visible in the feed without carrying `.message-pair` or `data-timeline-entry` (preserving `overflow-anchor: none` in `ChatFeed.css`).
- When retrying after `conversation_feed_invalid`, `retryOlderMessages` refreshes the head window (`conversationHistory.refetch({ cancelRefetch: false, throwOnError: true })`) before paging older messages so the dead cursor is replaced instead of re-sent. If `hasActivePendingMessage()` is true, that refresh is deferred via `resumeOlderPage` until the pending turn settles so server data cannot replace the optimistic pair.
- `jumpToReplyTarget` also ignores `isRequestCancelledError`, supplies an `onRetry` callback to `notifyError` (refreshing the head first on `conversation_feed_invalid` unless a pending turn defers it), and clears any stale `olderLoadError` once an older page succeeds.
