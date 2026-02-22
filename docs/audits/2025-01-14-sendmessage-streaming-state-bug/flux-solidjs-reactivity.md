# Flux's SolidJS Reactivity Audit Report

**Auditor**: Flux
**Specialty**: SolidJS Reactivity & State Management
**Date**: 2025-01-14
**Scope**: SendMessage.tsx streaming state reactivity bug

---

## Executive Summary

The send button failing to turn into a stop button during streaming is caused by **a createEffect that incorrectly syncs query state with local signal state, combined with race conditions from the enabled/disabled query logic**. The `isWaitingForResponse` signal IS being set correctly at line 361, but the effect at lines 151-180 can immediately reset it back to `false` when the query returns `isPlaceholderData: false` with stale data.

**Status**: Critical Issues Found

---

## Findings

### Critical: Effect Race Condition Resets `isWaitingForResponse`

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx` lines 141-180

**Problem**: The `createEffect` at lines 151-180 can override the `setIsWaitingForResponse(true)` call made at line 361 in `handleSubmit`.

```typescript
// Line 141-147: Query is DISABLED when isWaitingForResponse() is true
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: () => getStreamStatus(authUser()!.uid),
  enabled: !!authUser()?.uid && !isWaitingForResponse(), // <-- CRITICAL
  placeholderData: { isStreaming: false },
  staleTime: 0,
}))

// Line 151-180: Effect syncs query data to signal
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return

  if (streamStatusQuery.isPlaceholderData) return // Guard against placeholder

  if (status.isStreaming && !isWaitingForResponse()) {
    setIsWaitingForResponse(true)
  } else if (!status.isStreaming && isWaitingForResponse()) {
    setIsWaitingForResponse(false) // <-- THIS CAN FIRE UNEXPECTEDLY
    refetch().then(...)
  }
})
```

**Race Condition Sequence**:

1. User clicks send
2. Line 361: `setIsWaitingForResponse(true)` is called
3. Query `enabled` becomes `false` (because `!isWaitingForResponse()` is now `false`)
4. Query doesn't refetch, but **the cached/stale data from before streaming started is still in `streamStatusQuery.data`**
5. When `enabled` flips to `false`, solid-query may still have the last fetched result (`{ isStreaming: false }`) available
6. The effect runs, sees `!status.isStreaming && isWaitingForResponse()`, and calls `setIsWaitingForResponse(false)`
7. Button never shows as stop button

**Evidence**: The `staleTime: 0` ensures refetch when enabled, but when the query is disabled, the stale data persists and can trigger the effect.

---

### Critical: Circular Dependency Between Signal and Query `enabled`

**Location**: Lines 141-147, 151-180

**Problem**: The query's `enabled` option depends on `isWaitingForResponse()`, and the effect that runs when query data changes modifies `isWaitingForResponse`. This creates a feedback loop.

```typescript
// Query enabled depends on signal
enabled: !!authUser()?.uid && !isWaitingForResponse()

// Effect modifies the same signal based on query data
if (!status.isStreaming && isWaitingForResponse()) {
  setIsWaitingForResponse(false)
}
```

**SolidJS Reactive Tracking Issue**: When `setIsWaitingForResponse(true)` is called:

1. The signal updates
2. The query's `enabled` option re-evaluates (now `false`)
3. The effect re-runs because it tracks `streamStatusQuery.data` and `streamStatusQuery.isPlaceholderData`
4. The query data hasn't changed (still the last cached value)
5. If that cached value has `isStreaming: false`, the effect resets the signal

---

### High: Missing Dependency Tracking in Effect

**Location**: Lines 151-180

**Problem**: The effect tracks `streamStatusQuery.data` and `streamStatusQuery.isPlaceholderData`, but it also reads `isWaitingForResponse()` inside the conditions. This creates an effect that runs when ANY of these change.

```typescript
createEffect(() => {
  const status = streamStatusQuery.data // Tracked
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return // Tracked

  // isWaitingForResponse() is ALSO tracked - effect runs when it changes too!
  if (status.isStreaming && !isWaitingForResponse()) {
    setIsWaitingForResponse(true)
  } else if (!status.isStreaming && isWaitingForResponse()) {
    setIsWaitingForResponse(false)
    // ...
  }
})
```

When `isWaitingForResponse` changes (line 361), this effect re-runs. If `streamStatusQuery.data.isStreaming` is `false` (stale data from before the request), the `else if` branch fires.

---

### Medium: Show Component Reactivity is Correct

**Location**: Lines 1064-1100

**Good News**: The `<Show when={isWaitingForResponse()}>` pattern is correct SolidJS.

```typescript
<Show
  when={isWaitingForResponse()}
  fallback={
    <Button ... onClick={() => handleSubmit()}>
      <SendHorizonal class="h-5 w-5" />
    </Button>
  }
>
  <Button variant="destructive" ... onClick={handleStopGeneration}>
    <Square class="h-5 w-5" />
  </Button>
</Show>
```

**Analysis**:

- `isWaitingForResponse()` is called directly in JSX (reactive context)
- This will re-render when the signal changes
- The issue is NOT with `<Show>` - it's with the signal being reset by the effect

---

### Medium: Effect at Line 668-670 Registers Callback in Effect Body

**Location**: Lines 668-670

```typescript
createEffect(() => {
  registerSubmitCallback(() => handleSubmit())
})
```

**Issue**: This runs every time the component re-renders/effects re-run, potentially replacing the callback unnecessarily. This doesn't directly cause the bug, but it's a code smell.

---

## Root Cause Analysis

The bug is a **multi-factor reactivity issue** caused by:

1. **Bidirectional Data Flow**: The query's `enabled` depends on `isWaitingForResponse`, and the effect sets `isWaitingForResponse` based on query data. This creates a cycle.

2. **Stale Data Race**: When `setIsWaitingForResponse(true)` runs:
   - Query becomes disabled (`enabled: false`)
   - Cached query data (`{ isStreaming: false }`) remains in `streamStatusQuery.data`
   - Effect runs, sees `!status.isStreaming && isWaitingForResponse()` is true
   - Effect resets `isWaitingForResponse(false)` before the actual streaming begins

3. **Effect Over-triggering**: The effect tracks both query data AND `isWaitingForResponse()`. When the signal changes at line 361, the effect immediately re-evaluates with stale data.

**Timeline of the Bug**:

```
T0: User clicks send
T1: handleSubmit() calls setIsWaitingForResponse(true)
T2: Query enabled becomes false (because !true = false)
T3: Effect re-runs (because isWaitingForResponse changed)
T4: streamStatusQuery.data is still { isStreaming: false } (stale)
T5: streamStatusQuery.isPlaceholderData is false (it's real cached data)
T6: Effect sees: !status.isStreaming (true) && isWaitingForResponse() (true)
T7: Effect calls setIsWaitingForResponse(false)
T8: Button shows send icon, not stop icon
```

---

## Recommendations

1. [ ] **Remove the effect entirely** - The pattern of syncing query state to signal state is an anti-pattern when the signal controls the query's `enabled`. Handle streaming state purely through:
   - `setIsWaitingForResponse(true)` when sending (line 361)
   - `setIsWaitingForResponse(false)` when prompt completes (line 528)
   - Only use the query for **initial page load detection** of ongoing streams

2. [ ] **Use `on()` or `untrack()` to break the reactive cycle**:

   ```typescript
   import { on, untrack } from "solid-js"

   createEffect(
     on(
       () => streamStatusQuery.data,
       (status) => {
         if (!status || streamStatusQuery.isPlaceholderData) return
         const waiting = untrack(() => isWaitingForResponse())
         // Now effect only runs when query.data changes, not when isWaitingForResponse changes
         if (status.isStreaming && !waiting) {
           setIsWaitingForResponse(true)
         } else if (!status.isStreaming && waiting) {
           setIsWaitingForResponse(false)
         }
       },
       { defer: true } // Don't run on initial mount
     )
   )
   ```

3. [ ] **Move stream-status polling to only run on app startup/window refocus** (per user's suggestion):

   ```typescript
   const streamStatusQuery = useQuery(() => ({
     queryKey: ["stream-status", authUser()?.uid],
     queryFn: () => getStreamStatus(authUser()!.uid),
     enabled: !!authUser()?.uid,
     staleTime: Infinity, // Only refetch manually
     refetchOnWindowFocus: true, // Re-check on tab focus
     refetchOnMount: "always", // Check on component mount
   }))

   // Only sync on component mount, not continuously
   createEffect(() => {
     const status = streamStatusQuery.data
     if (!status || streamStatusQuery.isPlaceholderData) return

     // Only set to true if backend says streaming AND we don't know about it
     if (status.isStreaming && !untrack(() => isWaitingForResponse())) {
       setIsWaitingForResponse(true)
     }
   })
   ```

4. [ ] **Consider using a dedicated "knownStreamingState" signal** to distinguish between:
   - User-initiated streaming (from clicking send)
   - Backend-detected streaming (from query on page load)

---

## Code References

| File               | Line      | Issue                                                       |
| ------------------ | --------- | ----------------------------------------------------------- |
| SendMessage.tsx    | 141-147   | Query `enabled` creates circular dependency                 |
| SendMessage.tsx    | 151-180   | Effect can reset `isWaitingForResponse` with stale data     |
| SendMessage.tsx    | 162       | Reads `isWaitingForResponse()` inside effect (tracks it)    |
| SendMessage.tsx    | 165-174   | Resets signal based on stale query data                     |
| SendMessage.tsx    | 361       | Correct: sets `isWaitingForResponse(true)`                  |
| SendMessage.tsx    | 528       | Correct: sets `isWaitingForResponse(false)` on complete     |
| SendMessage.tsx    | 1064-1100 | Correct: `<Show when={isWaitingForResponse()}>` is reactive |
| ComposeContext.tsx | 32        | Signal definition is correct                                |
| ComposeContext.tsx | 91        | Signal is correctly exposed in context                      |

---

_Report by Flux - Tracking signals, one dependency at a time_
