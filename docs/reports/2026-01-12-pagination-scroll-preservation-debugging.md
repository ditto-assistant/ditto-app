# Pagination Scroll Preservation Debugging

**Author**: Peyton-Spencer\
**Date**: 2026-01-12\
**Topics Covered**: SolidJS reactivity, pagination scroll preservation, component remounting, Firebase re-initialization, Suspense boundaries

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

This debugging session focused on fixing a **mobile pagination scroll regression** in the HeyDitto chat app. When users click "Load older messages", the scroll position should be preserved so they see the same content after loading. Instead, the view was jumping unexpectedly.

Investigation revealed multiple issues:

1. **Component remounting** during pagination caused local variables to reset
2. **SolidJS effect ordering** made it difficult to block scroll-to-bottom during pagination
3. **Firebase module re-initialization** happening 3-4 times per page load (unexpected behavior)
4. **Suspense boundary** structure potentially causing cascading remounts

The session implemented module-level state to persist scroll capture across remounts and added debug logging to trace the root cause of excessive remounts.

**Status**: Partially complete. Module-level state fix implemented but root cause of multiple remounts still under investigation.

**Priority**: P0 - Blocking release.

**Regression Origin**: Likely introduced with the **Image Carousel** feature implementation.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Identified that component remounts during pagination cause scroll position loss
- Implemented **module-level state** (`paginationScrollCapture`) to persist scroll data across remounts
- Added mount count tracking (`chatFeedMountCount`) for debugging
- Discovered Firebase is re-initializing 3-4 times per page load (should only run once)
- Identified that something outside the Suspense boundary may be causing cascading remounts
- Fixed `rawIsFetchingNextPage` reactivity by passing as direct value instead of function

[back to top](#table-of-contents)

---

## Technical Changes

### Module-Level State for Scroll Preservation

Previously, scroll position was captured in local variables that reset when the component remounted. The fix uses module-level state that persists across component lifecycles:

```typescript
// Module-level state for pagination scroll restoration
// These persist across component remounts (which happen during pagination)
let paginationScrollCapture = {
  scrollHeight: 0,
  scrollTop: 0,
  isPending: false,
}

// Track mount count at module level for debugging
let chatFeedMountCount = 0
```

### Scroll Capture in handleLoadMore

The `handleLoadMore` function now captures scroll position synchronously before any async operations:

```typescript
const handleLoadMore = () => {
  if (conversationHistory.hasNextPage && !conversationHistory.isLoading && !conversationHistory.isFetchingNextPage) {
    const scrollContainer = messagesScrollViewRef.current
    if (scrollContainer) {
      paginationScrollCapture.scrollHeight = scrollContainer.scrollHeight
      paginationScrollCapture.scrollTop = scrollContainer.scrollTop
      paginationScrollCapture.isPending = true
      console.log("[PAGINATION] Captured scroll position (module-level):", {...})
    }
    setIsPaginatingNow(true)
    fetchNextPage()
  }
}
```

### Scroll Restoration Effect

The restore effect reads from module-level state and calculates the new scroll position:

```typescript
createEffect(() => {
  if (!conversationHistory.isFetchingNextPage && isPaginatingNow()) {
    let cancelled = false
    requestAnimationFrame(() => {
      if (cancelled) return
      requestAnimationFrame(() => {
        if (cancelled) return
        const scrollContainer = messagesScrollViewRef.current
        if (scrollContainer && paginationScrollCapture.isPending) {
          const newScrollHeight = scrollContainer.scrollHeight
          const heightDifference =
            newScrollHeight - paginationScrollCapture.scrollHeight
          const newScrollTop =
            paginationScrollCapture.scrollTop + heightDifference
          scrollContainer.scrollTop = newScrollTop
          // Reset module state
          paginationScrollCapture.isPending = false
        }
        requestAnimationFrame(() => {
          if (cancelled) return
          setIsPaginatingNow(false)
        })
      })
    })
    return () => {
      cancelled = true
    }
  }
})
```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/ChatFeed.tsx`](../../src/components/ChatFeed.tsx) - Main pagination scroll logic and module-level state
- Frontend: [`src/components/ChatFeed/types.ts`](../../src/components/ChatFeed/types.ts) - Type definitions for scroll behavior
- Frontend: [`src/App.tsx`](../../src/App.tsx) - Suspense boundary structure investigation
- Frontend: [`src/lib/firebase.ts`](../../src/lib/firebase.ts) - Firebase initialization (module-level)

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Local Variables Reset on Remount

**Problem**: Scroll position captured before pagination was lost when the ChatFeed component remounted during the fetch operation.

**Solution**: Moved scroll capture state to module level (`paginationScrollCapture` object) which persists across component remounts.

### Challenge 2: SolidJS Effect Ordering

**Problem**: Effects that should block scroll-to-bottom during pagination were running after scrollToBottom was already called. The `wasPaginatingRef` flag was being set "too late" in the effect execution order.

**Solution**: Combined with module-level state, the `isPaginatingNow` signal and `paginationScrollCapture.isPending` flag provide multiple checkpoints to detect and handle pagination state.

### Challenge 3: Multiple Component Remounts

**Problem**: Console logs showed 4 capture/restore cycles happening during a single pagination operation, indicating multiple remounts.

**Solution**: Added `chatFeedMountCount` at module level to track exactly how many times ChatFeed mounts. **Root cause still under investigation**.

### Challenge 4: Firebase Re-Initialization (Unexpected)

**Problem**: Console showed `[PERF] Firebase initializeApp` running 3-4 times per page load. Module-level code should only execute once.

**Solution**: **Still investigating**. Firebase init is in the main bundle at module level. Possible causes:

- Service Worker intercepting and re-evaluating scripts
- Multiple entry points loading the same code
- Something causing full page re-render at root level

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                   | Rationale                                    |
| ------------------------------------------ | -------------------------------------------- |
| Use module-level state instead of refs     | Refs reset on remount; module state persists |
| Keep debug logs for now                    | Still debugging remount root cause           |
| Use `let` for module-level counter         | Not reactive state, just for logging         |
| Double `requestAnimationFrame` for restore | Ensures DOM has updated before measuring     |
| Switch to dev mode for next session        | Faster iteration than production builds      |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Staging Deployment**: Tested on PR preview URL (ditto-app-dev--pr641)
  - Result: Saw 4 capture/restore cycles at same timestamp
- **Localhost Preview (4173)**: Tested production build locally
  - Result: Firebase re-init 3-4 times per page load observed
- **Console Log Analysis**: Monitored PERF, CHATFEED, PAGINATION logs
  - Result: No CHATFEED mount logs in old build; revealed build wasn't updated

### Iteration Cycles

| Iteration | Focus                  | Changes                                | Result                               |
| --------- | ---------------------- | -------------------------------------- | ------------------------------------ |
| 1         | Initial diagnosis      | Identified remount during pagination   | Found local state was resetting      |
| 2         | Module-level state     | Added `paginationScrollCapture` object | Fixed undefined variable references  |
| 3         | Mount tracking         | Added `chatFeedMountCount` logging     | Build not deployed, rebuilding       |
| 4         | Firebase investigation | Analyzed console logs                  | Found Firebase re-init 3-4x per load |

### Testing Gaps

- Need to test in **dev mode** (HMR) vs production build
- Need to verify fix works when component doesn't remount
- Need to identify exactly what triggers remounts

[back to top](#table-of-contents)

---

## Related Reports & History

This scroll preservation issue is part of a **recurring pattern** in the codebase. Related reports:

| Report                                                                                                          | Relevance                                                                                               |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [Skeleton, Suspense & Code Splitting Architecture](2026-01-11-skeleton-suspense-code-splitting-architecture.md) | Documents LazyShow pattern to avoid Suspense issues; notes "Parent suspense can hide unrelated content" |
| [Blocking Queries Hot Path Optimization](2026-01-11-blocking-queries-hot-path-optimization.md)                  | Identified Suspense triggering from createResource; solution was `initialValue: undefined`              |
| [Sidebar Animation Scroll Preservation](2026-01-10-sidebar-animation-scroll-preservation.md)                    | Similar scroll preservation issue using ratio-based restoration                                         |

### Known Broader Issue: Suspense Bubbling

The user has confirmed observing **queries that should have been "lower in the suspense tree" causing the entire app to suspend**. This is a systemic architecture issue where:

1. Only one Suspense boundary exists at the route level (`<Suspense fallback={<AppSkeleton />}>`)
2. Any query or resource that suspends bubbles up to this boundary
3. The entire app content is replaced with the skeleton
4. Components remount when Suspense resolves

This explains the Firebase re-initialization and multiple remounts - the Suspense boundary is likely suspending and causing cascading unmount/remount cycles.

[back to top](#table-of-contents)

---

## Next Steps

### Immediate (Next Session)

1. **Use dev mode** (`bun run start`) instead of production builds for faster iteration
2. **Verify mount tracking logs** appear with fresh dev server
3. **Count exact remounts** during single pagination operation
4. **Trace the remount source**:
   - Check if it's Suspense boundary suspending
   - Check if it's `<Show>` conditional re-evaluating
   - Check if it's parent component re-rendering

### Investigation Needed

5. **Firebase re-initialization root cause**:
   - Why is module-level code executing multiple times?
   - Is Service Worker involved?
   - Are multiple chunks loading the same module?

6. **Add granular Suspense boundaries** to isolate pagination:
   - Wrap pagination fetch in its own Suspense
   - Prevent bubbling up to root Suspense

### After Fix Verified

7. **Remove debug console.log statements**
8. **Test on actual mobile device** (not just responsive mode)
9. **Consider adding automated test** for scroll preservation

[back to top](#table-of-contents)
