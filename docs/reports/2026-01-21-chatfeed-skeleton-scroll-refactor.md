# ChatFeed Skeleton & Scroll Behavior Refactor

**Author**: Peyton-Spencer\
**Date**: 2026-01-21\
**Topics Covered**: ChatFeed loading skeletons, scroll-to-bottom behavior, pagination scroll preservation, TypingIndicator cleanup, sidebar loading states

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

This session focused on improving the ChatFeed loading experience and scroll behavior after a React-to-SolidJS migration refactor. Key work included creating realistic chat message skeletons that match the actual ChatMessage component structure, fixing scroll-to-bottom behavior when messages load, implementing scroll preservation for "Load more messages" pagination, and cleaning up redundant TypingIndicator usage. Additionally, we fixed the sidebar loading state in DesktopLayout to properly show loading spinners instead of "No subjects found" during initial auth/data loading.

[back to top](#table-of-contents)

---

## Key Accomplishments

- **Created ChatMessageSkeleton component** - A skeleton that mirrors the exact structure of ChatMessage (bubble shape, avatar, timestamp area) for visual consistency during loading
- **Renamed MessageSkeleton to ConversationSkeleton** - Better naming that reflects it contains multiple message skeletons
- **Fixed skeleton layout** - Changed from centered `max-w-3xl mx-auto` to use actual `.messages-list` and `.message-pair` CSS classes for layout parity with real messages
- **Fixed scroll-to-bottom on load** - Added `scrollOnReady` prop to CustomScrollToBottom that triggers scroll when messages finish loading (skeleton → content transition)
- **Implemented pagination scroll preservation** - When clicking "Load more messages", user's scroll position is preserved by calculating height delta and adjusting scrollTop
- **Removed redundant StreamingIndicator** - ChatMessage already handles optimistic/pending states with its built-in skeleton and TypingIndicator
- **Fixed sidebar loading state** - Exposed `isPending` from useTopSubjects hook to properly show loading spinner during auth wait

[back to top](#table-of-contents)

---

## Technical Changes

### ChatMessageSkeleton Component

Created a new skeleton component that mirrors ChatMessage's exact structure:

- Same outer wrapper with `flex flex-col w-full` and `items-end/items-start` alignment
- Same Card component with identical border-radius patterns (`rounded-br-sm` for user, `rounded-bl-sm` for assistant)
- Same gutter area structure (Avatar, timestamp placeholder)
- Configurable line count with varying widths for realistic text appearance
- Staggered animation delays for subtle wave effect

### ConversationSkeleton (formerly MessageSkeleton)

- Renamed for clarity (it contains multiple message skeletons)
- Changed from custom centering (`max-w-3xl mx-auto`) to use `.messages-list` and `.message-pair` classes
- Ensures visual parity between skeleton and loaded message states

### Scroll-to-Bottom Fix

Added `scrollOnReady` prop to CustomScrollToBottom:

```tsx
// In CustomScrollToBottom
createEffect(() => {
  if (!props.scrollOnReady) return
  const el = scrollContainerRef
  if (!el) return
  requestAnimationFrame(() => {
    el.scrollTop = el.scrollHeight
  })
})

// In ChatFeed
<CustomScrollToBottom
  scrollOnReady={hasContent() && !isLoading()}
  ...
>
```

### Pagination Scroll Preservation

Implemented manual scroll preservation since `overflow-anchor` is intentionally disabled:

```tsx
let scrollPreservationData: { scrollHeight: number; scrollTop: number } | null =
  null

const fetchNextPageWithScrollPreservation = () => {
  const scrollContainer = document.querySelector(".messages-scroll-view")
  if (scrollContainer) {
    scrollPreservationData = {
      scrollHeight: scrollContainer.scrollHeight,
      scrollTop: scrollContainer.scrollTop,
    }
  }
  fetchNextPage()
}

// Effect restores position after fetch completes
createEffect(
  on(
    () => conversationHistory.isFetchingNextPage,
    (isFetching, wasFetching) => {
      if (!isFetching && wasFetching && scrollPreservationData) {
        requestAnimationFrame(() => {
          const heightDelta =
            scrollContainer.scrollHeight - scrollPreservationData.scrollHeight
          scrollContainer.scrollTop =
            scrollPreservationData.scrollTop + heightDelta
          scrollPreservationData = null
        })
      }
    }
  )
)
```

### StreamingIndicator Removal

- Removed `StreamingIndicator` component from ChatFeed
- Removed `TypingIndicator` import from ChatFeed
- Removed `useComposeContext` import (was only used for `isWaitingForResponse` in StreamingIndicator)
- ChatMessage's existing `isOptimistic && !hasContent()` handling already shows skeleton + TypingIndicator

### Sidebar Loading State Fix

Added `isPending` to useTopSubjects hook:

```tsx
// In useTopSubjects.ts
isPending: () => query.isPending,

// In SubjectsManagementView.tsx
const loading = createMemo(() =>
  topSubjectsQuery.isLoading() || topSubjectsQuery.isPending() || isSearching()
)
```

This handles the gap where `isLoading` is false but the query is disabled (waiting for auth).

[back to top](#table-of-contents)

---

## Code References

### Created Files

- [`ditto-app/src/components/skeletons/ChatMessageSkeleton.tsx`](../../ditto-app/src/components/skeletons/ChatMessageSkeleton.tsx) - New skeleton component mirroring ChatMessage structure

### Renamed Files

- `MessageSkeleton.tsx` → [`ditto-app/src/components/skeletons/ConversationSkeleton.tsx`](../../ditto-app/src/components/skeletons/ConversationSkeleton.tsx) - Renamed and refactored

### Modified Files

- [`ditto-app/src/components/ChatFeed.tsx`](../../ditto-app/src/components/ChatFeed.tsx) - Removed StreamingIndicator, added scroll preservation, updated imports
- [`ditto-app/src/components/CustomScrollToBottom.tsx`](../../ditto-app/src/components/CustomScrollToBottom.tsx) - Added `scrollOnReady` prop
- [`ditto-app/src/components/skeletons/AppSkeleton.tsx`](../../ditto-app/src/components/skeletons/AppSkeleton.tsx) - Updated import to use ConversationSkeleton
- [`ditto-app/src/hooks/useTopSubjects.ts`](../../ditto-app/src/hooks/useTopSubjects.ts) - Exposed `isPending` accessor
- [`ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`](../../ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx) - Updated loading logic to use `isPending`

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Skeleton causing SendMessage to be centered instead of sticky at bottom

**Problem**: After refactoring CustomScrollToBottom as outer wrapper with Switch inside, the MessageSkeleton was too short, causing SendMessage to float in the middle of the viewport instead of being sticky at the bottom.

**Solution**: Added `flex-1` to the skeleton container so it grows to fill available space in the flex column, matching the empty state pattern. Initially tried `min-h-full` but this caused a scrollbar when combined with sticky SendMessage.

### Challenge 2: Skeleton layout didn't match loaded messages

**Problem**: Skeleton used `max-w-3xl mx-auto` centering while real messages used `.messages-list` and `.message-pair` classes with different padding, causing visible layout shift on load.

**Solution**: Changed ConversationSkeleton to use the same CSS classes as real messages (`.messages-list`, `.message-pair`) for visual consistency.

### Challenge 3: Messages loaded at top instead of bottom

**Problem**: After commenting out opacity transition to make SendMessage visible immediately, scroll-to-bottom stopped working because the initial scroll happened during skeleton phase.

**Solution**: Added `scrollOnReady` prop to CustomScrollToBottom that triggers scroll when content transitions from skeleton to actual messages (`hasContent() && !isLoading()`).

### Challenge 4: "Load more messages" caused scroll jump

**Problem**: When loading older messages, the scroll position jumped to show the new content at the top, losing the user's place.

**Solution**: Implemented manual scroll preservation that captures scrollHeight/scrollTop before fetch, then adjusts scrollTop by the height delta after new content renders. This is necessary because `overflow-anchor` is intentionally disabled.

### Challenge 5: Sidebar showed "No subjects found" during loading

**Problem**: SubjectsManagementView showed empty state instead of loading spinner when waiting for authentication.

**Solution**: The issue was that `isLoading` from TanStack Query is only true during active fetch. Added `isPending` to useTopSubjects (true when no data yet, including when query is disabled waiting for auth) and included it in the loading check.

[back to top](#table-of-contents)

---

## Decisions Made

### 1. Keep overflow-anchor disabled

**Rationale**: Manual scroll control is more consistent and avoids browser "surprises" during streaming, image loads, and message finalization. The disable was originally added during column-reverse era but remains beneficial for full control over scroll behavior.

### 2. Use actual CSS classes for skeleton layout

**Rationale**: Using `.messages-list` and `.message-pair` classes ensures skeleton matches loaded state exactly, preventing layout shift during transition.

### 3. Remove StreamingIndicator in favor of ChatMessage's built-in handling

**Rationale**: ChatMessage already handles optimistic states with skeleton content and TypingIndicator in the gutter. Having a separate StreamingIndicator was redundant and semantically belonged in ChatMessage anyway.

### 4. Create ChatMessageSkeleton based on ChatMessage structure

**Rationale**: By mirroring the exact structure (Card, Avatar, gutter layout), the skeleton provides accurate visual preview and smooth transition to loaded state.

### 5. Use isPending instead of just isLoading for sidebar

**Rationale**: TanStack Query's `isLoading` is only true during active fetch with no cache. `isPending` covers the initial state before fetch starts (e.g., waiting for auth to enable query).

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Visual Testing**: Verified skeleton matches loaded message layout
  - Result: Layout parity achieved with same CSS classes
- **Scroll Behavior Testing**: Tested scroll-to-bottom on initial load
  - Result: Messages properly scroll to bottom after loading
- **Pagination Testing**: Tested "Load more messages" scroll preservation
  - Result: User position maintained after loading older messages
- **Sidebar Loading Testing**: Verified loading spinner shows during auth wait
  - Result: Loading state properly displays instead of "No subjects found"

### Iteration Cycles

| Iteration | Focus              | Changes                    | Result                            |
| --------- | ------------------ | -------------------------- | --------------------------------- |
| 1         | Skeleton height    | Added `min-h-full`         | Caused scrollbar with SendMessage |
| 2         | Skeleton height    | Changed to `flex-1`        | Proper fill without overflow      |
| 3         | Skeleton alignment | Added `justify-end`        | Inverted appearance (wrong)       |
| 4         | Skeleton alignment | Removed `justify-end`      | Correct top-aligned               |
| 5         | Skeleton layout    | Used actual CSS classes    | Layout parity achieved            |
| 6         | Scroll-to-bottom   | Added `scrollOnReady` prop | Initial scroll working            |
| 7         | Pagination scroll  | Manual scroll preservation | Position preserved                |

[back to top](#table-of-contents)

---

## Next Steps

1. **Consider removing unused messagesVisible signal** - The opacity transition is currently commented out; evaluate if this signal and related effect can be removed
2. **Test on mobile/iOS** - Verify scroll behavior works correctly on mobile devices, especially iOS which has quirks with scroll handling
3. **Monitor for edge cases** - Watch for any scroll issues during streaming, image loading, or rapid pagination
4. **Evaluate skeleton animation** - Consider if the pulse animation timing/delays feel right or need adjustment
5. **Document scroll architecture** - Add comments explaining the scroll preservation strategy for future maintainers

[back to top](#table-of-contents)
