# Stream's Data Loading & Waterfall Audit Report

**Auditor**: Stream
**Specialty**: Data Loading & Query Waterfalls
**Date**: 2025-01-15
**Scope**: Conversation history loading, query dependencies, Suspense boundaries

---

## Executive Summary

The data loading architecture is **generally well-designed** with effective use of parallel queries, prefetching, and IndexedDB persistence. However, I identified **one critical waterfall pattern** in `useModelPreferences.tsx` that creates a sequential dependency chain, and several medium-priority issues related to Suspense boundary placement and missing prefetch opportunities.

**Status**: Issues Found

---

## Findings

### Critical

#### 1. Query Waterfall in useModelPreferences

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`
**Lines**: 30-78

The `useModelPreferences` hook creates an unnecessary waterfall:

```typescript
// First query: useUser() - fires immediately
const userQuery = useUser()

// Second query: waits for userQuery to complete
const preferences = useQuery(() => ({
  queryKey: ["modelPreferences", user()?.uid],
  queryFn: () => { /* builds preferences from userQuery.data */ },
  // THIS CREATES A WATERFALL - waits for userQuery to finish
  enabled: !!user() && !userQuery.isLoading,  // Line 77
  ...
}))
```

**Impact**: ~200-500ms delay depending on network conditions. The model preferences query cannot start until the user query completes, even though they could theoretically fetch in parallel with proper data transformation.

**Sequence Diagram**:

```
Time ->
Auth Complete -----> useUser() starts -----> useUser() complete -----> modelPreferences starts -----> modelPreferences complete
                     [~200-400ms]                                      [~50-100ms computed]
                                             ^ BLOCKED HERE ^
```

**Recommended Fix**: Move the preferences transformation to a `createMemo` instead of a dependent query, or prefetch model preferences directly in `prefetchQueries.ts`:

```typescript
// In prefetchQueries.ts, add:
queryClient.prefetchQuery({
  queryKey: ["modelPreferences", uid],
  queryFn: async () => {
    const result = await getUser()
    if (result.err) throw new Error(result.err)
    return buildPreferencesFromUser(result.ok)
  },
  staleTime: TEN_MINUTES_MS,
})
```

---

### High Priority

#### 2. Conversation History Not Prefetched

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`

The conversation history (the most critical data for page load) is NOT in the prefetch list:

```typescript
// Current prefetches - NO conversation history!
queryClient.prefetchQuery({ queryKey: ["user", uid], ... })
queryClient.prefetchQuery({ queryKey: ["memory-count", uid], ... })
queryClient.prefetchQuery({ queryKey: subjectGraphKeys.graph(uid, 7), ... })
queryClient.prefetchQuery({ queryKey: personalityKeys.assessments(uid), ... })
queryClient.prefetchQuery({ queryKey: ["subscriptionTiers"], ... })
```

**Impact**: First page of conversations (~5 messages) must wait until:

1. Auth completes
2. ConversationProvider mounts
3. useInfiniteQuery fires
4. Network request completes

**Estimated delay**: 300-800ms after auth, during which users see AppSkeleton.

**Recommended Fix**: Add conversation prefetch to `prefetchQueries.ts`:

```typescript
queryClient.prefetchInfiniteQuery({
  queryKey: ["conversations", uid],
  queryFn: async () => {
    // Fetch first page of conversations
    const response = await fetch(`${BASE_URL}/api/v2/users/${uid}/conversations?limit=5`, { ... })
    return response.json()
  },
  initialPageParam: "",
  staleTime: 5 * 60 * 1000,
})
```

---

### Medium Priority

#### 3. Nested Suspense Could Prevent Parallel Rendering

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx`
**Lines**: 323-333

```typescript
<Suspense fallback={<AppSkeleton />}>
  <AuthenticatedRoute>
    <Layout class="main-layout">
      <HomeScreen />  // Contains another Suspense for SendMessage
    </Layout>
  </AuthenticatedRoute>
</Suspense>
```

And in HomeScreen.tsx (lines 129-143):

```typescript
<Suspense
  fallback={<div class="w-full h-20 bg-background/80 backdrop-blur-md border-t border-border" />}
>
  <SendMessage ... />
</Suspense>
```

**Issue**: The inner Suspense boundary in HomeScreen prevents `SendMessage` from suspending and showing AppSkeleton. This is **intentionally good** - it isolates SendMessage's user query from the main content. However, the comment "Inner Suspense prevents user/model queries from triggering outer AppSkeleton" indicates awareness of a past suspension issue.

**Observation**: The `showSalesPitch` memo in SendMessage.tsx (line 133-137) correctly guards `.data` access with `.isLoading` check:

```typescript
const showSalesPitch = createMemo(
  () =>
    paymentError() ||
    (user.isLoading ? false : (user.data?.balance ?? 1_000_000_000) <= 0)
)
```

This is the correct pattern per solid-query.md guidelines.

---

#### 4. Stream Status Query Could Be Prefetched on Page Load Detection

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`
**Lines**: 142-148

```typescript
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: () => getStreamStatus(authUser()!.uid),
  enabled: !!authUser()?.uid && !isWaitingForResponse(),
  placeholderData: { isStreaming: false },
  staleTime: 0,
}))
```

**Issue**: When a user returns to the app during an active stream, there's a delay before the streaming UI re-activates because this query starts after HomeScreen mounts.

**Impact**: ~100-300ms delay in showing streaming indicator on app reopen.

**Recommended Fix**: Consider prefetching stream status in `prefetchQueries.ts` with a short stale time, or move the orphan stream detection to happen earlier in the auth flow.

---

### Low Priority

#### 5. ConversationProvider Mounted Before Auth Confirmed

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx`
**Lines**: 294-295

```typescript
<AuthProvider>
  ...
  <ConversationProvider>  // Mounted before auth is confirmed
```

The `ConversationProvider` creates a query with `enabled: !!user()?.uid` (line 135 of useConversationHistory.tsx), so it doesn't fire until auth completes. However, mounting the provider early does create context overhead.

**Impact**: Negligible - the query is properly gated.

---

#### 6. Token Query Separate from Auth State

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useToken.tsx`

```typescript
export function useToken() {
  const { user } = useAuth()

  return useQuery<string | undefined, Error>(() => ({
    queryKey: ["firebase-token", user()?.uid],
    queryFn: () => user()!.getIdToken(),
    enabled: !!user(),
    staleTime: 50 * 60 * 1000,
  }))
}
```

**Observation**: This is a separate query from auth state, which is fine. However, `getToken` is called directly in `useConversationHistory.tsx` (line 108) during the query function:

```typescript
const tok = await getToken() // From useAuth, not useToken
```

This is correct - they're using the synchronous auth hook method, not the cached query. No issue here, just noting the dual patterns exist.

---

### Info

#### AuthenticatedRoute Does Not Block Rendering

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/AuthenticatedRoute.tsx`

```typescript
export default function AuthenticatedRoute(props: AuthenticatedRouteProps) {
  const { user, isLoading } = useAuth()
  const navigate = useNavigate()

  createEffect(() => {
    const loading = isLoading()
    const currentUser = user()
    if (!loading && (!currentUser || !currentUser.emailVerified)) {
      navigate("/login")
    }
  })

  return props.children // Children render immediately!
}
```

**Good Pattern**: The children render immediately without waiting for auth to complete. The redirect happens via effect, allowing the outer Suspense to show AppSkeleton while auth resolves.

---

#### Query Persistence Working Correctly

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts`

The IndexedDB persistence is properly configured with:

- 1 hour cache time matching gc time
- Cache buster for invalidation on deploy
- Graceful degradation if IndexedDB unavailable

**Good Pattern**: This significantly improves subsequent page loads by hydrating queries from IndexedDB before network requests complete.

---

#### Prefetch Strategy Well-Implemented

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`

Using `requestIdleCallback` to defer prefetching avoids blocking critical resources:

```typescript
if ("requestIdleCallback" in window) {
  requestIdleCallback(prefetch)
} else {
  setTimeout(prefetch, 100)
}
```

**Good Pattern**: This prevents prefetch network requests from competing with the critical conversation history request.

---

## Positive Observations

- **Pagination is well-implemented** with proper scroll position preservation via MutationObserver
- **Optimistic updates** for conversation messages avoid refetching
- **Progressive page reveal** (`visiblePageCount` signal) prevents loading all pages at once
- **Query key factory** (`conversationKeys`) ensures consistent cache keys
- **staleTime of 5 minutes** on conversations reduces unnecessary refetches
- **Inner Suspense boundary** on SendMessage prevents accidental full-page suspension
- **Guard pattern on .data access** (`user.isLoading ? false : user.data?.balance`) prevents Suspense triggers
- **requestIdleCallback** for non-critical prefetches (modals, secondary queries)

---

## Recommendations

1. [ ] **Critical**: Eliminate waterfall in `useModelPreferences.tsx` by prefetching preferences in `prefetchQueries.ts` or converting to a derived memo from user data

2. [ ] **High**: Add conversation history to `prefetchQueries.ts` to start loading immediately after auth instead of waiting for component mount

3. [ ] **Medium**: Consider prefetching stream status for users who have active streams (detected via localStorage flag or service worker)

4. [ ] **Low**: Audit all `.data` accesses in memos and effects to ensure they're guarded by `.isLoading` checks to prevent accidental Suspense triggers

---

## Waterfall Summary

| Query Chain                      | Current State                      | Recommendation                                  |
| -------------------------------- | ---------------------------------- | ----------------------------------------------- |
| Auth -> User -> ModelPreferences | Sequential waterfall               | Prefetch preferences, or compute from user data |
| Auth -> Conversations            | Sequential (component mount delay) | Prefetch first page after auth                  |
| Auth -> StreamStatus             | Sequential (component mount delay) | Consider prefetch for returning users           |
| Auth -> User                     | Parallel (prefetched)              | Good                                            |
| Auth -> SubscriptionTiers        | Parallel (prefetched)              | Good                                            |

---

_Report by Stream - "Data should flow, not trickle."_
