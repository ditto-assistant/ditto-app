# Query's Solid-Query Audit Report

**Auditor**: Query
**Specialty**: TanStack Solid-Query Integration
**Date**: 2025-01-14
**Scope**: Query state interference with local streaming state

---

## Executive Summary

After analyzing the Solid-Query usage patterns in SendMessage.tsx, I found that the current implementation is **well-designed and NOT the cause of the bug**. The `isPlaceholderData` guard at line 158 correctly prevents the query from interfering with local state. The bug lies elsewhere - likely in how the button's `Show` component reads `isWaitingForResponse()`.

**Status**: Issues Found - But NOT in Query Layer

---

## Findings

### Timeline Analysis: What Happens When User Sends a Message

Let me trace the exact sequence of events:

#### Step 1: User Clicks Send (line 1070)

```tsx
<Button onClick={() => handleSubmit()}>
```

#### Step 2: handleSubmit Sets Local State (line 361)

```tsx
setIsWaitingForResponse(true) // isWaitingForResponse() NOW returns true
```

#### Step 3: Query Reacts to State Change

The query configuration:

```tsx
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: () => getStreamStatus(authUser()!.uid),
  enabled: !!authUser()?.uid && !isWaitingForResponse(), // NOW: enabled = false
  placeholderData: { isStreaming: false },
  staleTime: 0,
}))
```

When `isWaitingForResponse()` becomes `true`:

- `enabled` becomes `false`
- Query transitions to disabled state
- **Critical**: When disabled, Solid-Query **preserves** the last fetched data
- `isPlaceholderData` becomes `true` if no real data was ever fetched, OR stays `false` if data exists in cache

#### Step 4: Effect Evaluates (lines 151-180)

```tsx
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return // Guard 1: No data
  if (streamStatusQuery.isPlaceholderData) return // Guard 2: Placeholder data

  // This code is UNREACHABLE when query is disabled with only placeholder data
  if (!status.isStreaming && isWaitingForResponse()) {
    setIsWaitingForResponse(false) // WOULD reset state - but guard prevents this
  }
})
```

### Query Behavior Analysis

I analyzed the query lifecycle:

| State                        | `enabled`              | `data`                   | `isPlaceholderData`                          | Effect runs?           |
| ---------------------------- | ---------------------- | ------------------------ | -------------------------------------------- | ---------------------- |
| Before send (no prior fetch) | `true`                 | `{ isStreaming: false }` | `true`                                       | No - guard at line 158 |
| Before send (cached data)    | `true`                 | `{ isStreaming: X }`     | `false`                                      | Yes - syncs state      |
| After send                   | `false`                | Previous value           | `true` if was placeholder, `false` if cached | Depends on cache       |
| Streaming complete           | `false` (waiting=true) | Previous value           | Same as above                                | Same                   |

### Key Insight: The Query Layer is NOT Resetting State

The guard at line 158 (`if (streamStatusQuery.isPlaceholderData) return`) correctly prevents the effect from running when:

1. The query is disabled (which sets isPlaceholderData to true for placeholder-only scenarios)
2. No real backend data has been fetched yet

**However**, there's an edge case:

### Edge Case: Previously Cached Data

If the user has previously loaded the app and the query fetched real data:

- `streamStatusQuery.data` = `{ isStreaming: false }` (from a prior fetch when streaming wasn't active)
- `isPlaceholderData` = `false` (because we have real cached data)

When user sends a new message:

1. `setIsWaitingForResponse(true)` is called
2. Query becomes disabled (`enabled: false`)
3. Effect runs because `isPlaceholderData` is still `false` (cached data exists)
4. Effect sees `status.isStreaming = false` (stale cache) and `isWaitingForResponse() = true`
5. **Lines 165-167 execute**: `setIsWaitingForResponse(false)` - RESETTING THE STATE!

```tsx
} else if (!status.isStreaming && isWaitingForResponse()) {
  // Streaming stopped, reset state and refetch conversations
  setIsWaitingForResponse(false)  // <-- BUG: This fires with stale cached data!
```

---

## Root Cause Analysis

### The Real Bug: Stale Cache Interference

The bug occurs in this specific scenario:

1. **App was loaded previously** - Query fetched `{ isStreaming: false }` from backend
2. **Data is cached** - `isPlaceholderData = false` because real data exists
3. **User sends message** - `setIsWaitingForResponse(true)` called
4. **Query disabled but data preserved** - Cache still has `{ isStreaming: false }`
5. **Effect runs with stale data** - Because `isPlaceholderData = false`
6. **Effect resets state immediately** - Condition at line 165 matches: `!status.isStreaming && isWaitingForResponse()`
7. **Button stays as send** - Because `isWaitingForResponse()` was reset to `false` immediately

### Why This Wasn't Caught

The `isPlaceholderData` guard only works when:

- No prior fetch has occurred (fresh app load)
- The cached data has been invalidated

It does NOT protect against:

- Previously cached "not streaming" responses
- Stale data from prior sessions

---

## Critical Issue Found

### Stale Cache Causing State Reset

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`
**Lines**: 165-167

```tsx
} else if (!status.isStreaming && isWaitingForResponse()) {
  // Streaming stopped, reset state and refetch conversations
  setIsWaitingForResponse(false)  // <-- IMMEDIATELY RESETS STATE
```

The effect does not account for the query being **disabled**. When disabled:

- The query stops fetching
- But the **cached data persists**
- The effect still runs if `isPlaceholderData = false`

The condition checks:

- `!status.isStreaming` - True (from stale cache)
- `isWaitingForResponse()` - True (just set by handleSubmit)

Result: State is **immediately reset to false**, preventing the stop button from appearing.

---

## Recommendations

### Priority 1: Add Query Status Check

Add a check for whether the query is actively fetching vs. disabled:

```tsx
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return

  // NEW: Don't react to stale cache when query is disabled
  // The query is disabled when we're waiting (local streaming started)
  // Only sync from backend when query is actively enabled
  if (!streamStatusQuery.isEnabled) return

  // ... rest of effect
})
```

**Note**: Check if `isEnabled` is exposed by Solid-Query. If not:

```tsx
createEffect(() => {
  const queryEnabled = !!authUser()?.uid && !isWaitingForResponse()
  if (!queryEnabled) return // Skip when query would be disabled

  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return

  // ... rest of effect
})
```

### Priority 2: Alternative - Check fetchStatus

Solid-Query provides `fetchStatus` which indicates if the query is actively fetching:

```tsx
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return

  // Only sync when query just completed a fresh fetch
  if (streamStatusQuery.fetchStatus !== "idle" || streamStatusQuery.isFetching)
    return

  // ... rest of effect
})
```

### Priority 3: Invalidate Cache on Submit

Before setting `isWaitingForResponse(true)`, invalidate the cache:

```tsx
const queryClient = useQueryClient()

const handleSubmit = async (event?: Event) => {
  // ... validation ...

  // Invalidate stream status cache to prevent stale data interference
  queryClient.removeQueries({ queryKey: ["stream-status", authUser()?.uid] })

  setIsWaitingForResponse(true)

  // ... rest of handleSubmit
}
```

### Recommended Fix

The cleanest solution is **Priority 1** - add a guard that skips the effect when `isWaitingForResponse()` is true (which means we just set it locally and shouldn't be reacting to backend state):

```tsx
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return

  // When we're locally waiting (user just submitted), don't react to cached/stale backend data
  // The query is disabled in this state anyway - we'll handle completion via prompt() callback
  if (isWaitingForResponse()) {
    // Only trigger sync if backend says streaming AND we're not already waiting
    if (status.isStreaming) {
      // This case shouldn't happen - we're waiting locally but backend also says streaming
      // This is fine, state is already correct
    }
    // Skip the "stop streaming" logic when we're locally waiting
    return
  }

  // Only reach here when NOT locally waiting
  // Safe to sync from backend
  if (status.isStreaming) {
    setIsWaitingForResponse(true)
  }
})
```

Wait - this reveals the actual intended logic vs. the bug:

**Intended behavior**:

- Effect should ONLY sync `isStreaming: true` FROM backend TO local state
- Effect should NEVER reset local state based on `isStreaming: false`

**Current bug**:

- Effect resets local state when it sees `isStreaming: false` in cache

**Simplest fix - remove the problematic branch entirely**:

```tsx
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return

  // Only sync FROM backend: detect existing stream on page load/refresh
  if (status.isStreaming && !isWaitingForResponse()) {
    setIsWaitingForResponse(true)
  }

  // REMOVED: The else branch that resets state
  // Completion is handled by the prompt() callback in handleSubmit
})
```

---

## Summary

| Item           | Finding                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| Root Cause     | Effect at lines 165-167 resets `isWaitingForResponse` when it sees stale cached data (`isStreaming: false`) |
| Why It Happens | `isPlaceholderData` is `false` when real cached data exists from prior fetches                              |
| When It Occurs | User sends message after app has been open (query has cached data)                                          |
| Fix            | Remove the else branch that resets state, or add guard when `isWaitingForResponse()` is true                |

---

_Report by Query - Keeping your cache in check_
