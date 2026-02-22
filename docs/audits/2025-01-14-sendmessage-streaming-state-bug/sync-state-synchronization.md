# Sync's State Synchronization Audit Report

**Auditor**: Sync
**Specialty**: State Synchronization & Data Flow
**Date**: 2025-01-14
**Scope**: isWaitingForResponse state coherence

---

## Executive Summary

The `isWaitingForResponse` state suffers from a **dual source of truth** problem. The state is managed by both local UI actions (handleSubmit/prompt callbacks) AND a backend polling query that syncs on every toggle. The query's `enabled` condition creates a feedback loop where the state can be reset immediately after being set, causing the send button to fail to transform into the stop button during streaming.

**Status**: Critical Issues Found

---

## State Flow Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         HAPPY PATH (Expected)                               │
└─────────────────────────────────────────────────────────────────────────────┘

[User clicks Send]
       │
       ▼
handleSubmit() @ line 332
       │
       ▼
setIsWaitingForResponse(true) @ line 361
       │                                          ┌──────────────────────────┐
       ▼                                          │ UI reads state @ line    │
await prompt({...}) @ line 454                    │ 1065 and shows STOP      │
       │                                          │ button                   │
       ▼                                          └──────────────────────────┘
[Streaming completes]
       │
       ▼
setIsWaitingForResponse(false) @ line 528
       │
       ▼
[UI shows SEND button again]


┌─────────────────────────────────────────────────────────────────────────────┐
│                         BUG PATH (Actual)                                   │
└─────────────────────────────────────────────────────────────────────────────┘

[User clicks Send]
       │
       ▼
handleSubmit() @ line 332
       │
       ▼
setIsWaitingForResponse(true) @ line 361          ┌──────────────────────────┐
       │                                          │ Query disabled because   │
       │                                          │ isWaitingForResponse()   │
       │                                          │ is now true              │
       │                                          └──────────────────────────┘
       ▼
await uploadFiles(...) @ line 367  <─── ASYNC DELAY (uploading files)
       │
       │   ┌─────────────────────────────────────────────────────────────────┐
       │   │ RACE CONDITION WINDOW                                          │
       │   │                                                                 │
       │   │ During file upload, NO prompt request has been sent yet.       │
       │   │ The backend's /prompt/status still returns isStreaming: false  │
       │   │ because streaming hasn't started!                              │
       │   │                                                                 │
       │   │ If the query refetches during this window (e.g., React Query   │
       │   │ background refetch, or from another component), the effect     │
       │   │ at line 151 may run with stale data.                          │
       │   └─────────────────────────────────────────────────────────────────┘
       │
       ▼
[await prompt(...)] @ line 454 - streaming starts
       │
       ▼
[Streaming in progress, backend isStreaming=true]
       │
       ▼
[Streaming completes]
       │
       ▼
setIsWaitingForResponse(false) @ line 528
       │                                          ┌──────────────────────────┐
       │                                          │ Query RE-ENABLES because │
       │                                          │ isWaitingForResponse()   │
       ▼                                          │ is now false!            │
Query fires immediately ────────────────────────▶ │ @ lines 141-147          │
       │                                          └──────────────────────────┘
       ▼
Backend returns { isStreaming: false }
       │
       ▼
Effect @ line 151 runs, but state is already false
       │
       ▼
[No issue here, but design is fragile]
```

---

## Findings

### Critical: Dual Source of Truth

**Location**: `SendMessage.tsx` lines 141-180

The `isWaitingForResponse` state is controlled by TWO independent systems:

#### Source 1: Local UI State Management

```typescript
// line 361 - Set on submit
setIsWaitingForResponse(true)

// line 187 - Set on stop
setIsWaitingForResponse(false)

// lines 528, 536, 591 - Set on completion/error
setIsWaitingForResponse(false)
```

#### Source 2: Backend Polling Query + Sync Effect

```typescript
// lines 141-147: Query definition
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: () => getStreamStatus(authUser()!.uid),
  enabled: !!authUser()?.uid && !isWaitingForResponse(), // <-- PROBLEMATIC
  placeholderData: { isStreaming: false },
  staleTime: 0,
}))

// lines 151-180: Effect that syncs query result to state
createEffect(() => {
  const status = streamStatusQuery.data
  if (!status) return
  if (streamStatusQuery.isPlaceholderData) return // Guard against placeholder

  if (status.isStreaming && !isWaitingForResponse()) {
    setIsWaitingForResponse(true) // Backend says streaming, sync local
  } else if (!status.isStreaming && isWaitingForResponse()) {
    setIsWaitingForResponse(false) // Backend says NOT streaming, sync local
  }
})
```

### Analysis: Why the Bug Occurs

1. **Query Enabled Condition Creates Feedback Loop**:
   - Query is `enabled` when `!isWaitingForResponse()`
   - When user sets `isWaitingForResponse(true)` in `handleSubmit`, query becomes DISABLED
   - This is correct behavior during streaming
   - BUT when streaming completes and `isWaitingForResponse(false)` is called, query RE-ENABLES immediately

2. **The `isPlaceholderData` Guard is Correct But Insufficient**:
   - The guard at line 158 prevents the placeholder `{ isStreaming: false }` from resetting state
   - This is a good mitigation
   - However, if a real query completes during the async window between `setIsWaitingForResponse(true)` and `await prompt()`, the effect could still run

3. **The Real Issue: Query Should Not Run During Active Sessions**:
   - The user's insight is correct: "frontend knows isStreaming is true during chatv2 streaming"
   - The query's purpose (line 138-140 comments) is to "detect existing streams on page load/refresh"
   - But the query is configured to run ANY time `!isWaitingForResponse()`
   - This is overly aggressive

---

## Root Cause Analysis

The root cause is **architectural**: the code uses a polling query to handle an **edge case** (page load/refresh recovery) but the query's lifecycle is tied to the **normal flow** (enabled when not waiting).

### The Query's Purpose (from comments):

```typescript
// Check stream status using query with placeholder data (non-blocking)
// Only enabled when NOT waiting - used to detect existing streams on page load/refresh
// When we ARE waiting, completion is handled by the prompt() callback, no polling needed
```

### The Problem:

The query is designed for **startup recovery** but it runs **every time** the user finishes a message exchange. This creates unnecessary complexity and potential race conditions.

### User's Suggestion Analysis:

> "prompt/status should only be checked on app startup or window re-focus"

This is the correct fix direction. The query should be a **one-time initialization check**, not a continuous sync mechanism.

---

## State Definition Locations

| Location             | Line | Operation                        | Purpose                  |
| -------------------- | ---- | -------------------------------- | ------------------------ |
| `ComposeContext.tsx` | 32   | `createSignal(false)`            | Definition               |
| `SendMessage.tsx`    | 361  | `setIsWaitingForResponse(true)`  | Submit starts            |
| `SendMessage.tsx`    | 187  | `setIsWaitingForResponse(false)` | User stops               |
| `SendMessage.tsx`    | 528  | `setIsWaitingForResponse(false)` | Success                  |
| `SendMessage.tsx`    | 536  | `setIsWaitingForResponse(false)` | Payment error            |
| `SendMessage.tsx`    | 591  | `setIsWaitingForResponse(false)` | Other errors             |
| `SendMessage.tsx`    | 164  | `setIsWaitingForResponse(true)`  | Query sync (PROBLEMATIC) |
| `SendMessage.tsx`    | 167  | `setIsWaitingForResponse(false)` | Query sync (PROBLEMATIC) |
| `SendMessage.tsx`    | 1065 | `isWaitingForResponse()`         | UI read                  |

---

## Recommended Fix

### Option 1: Startup-Only Query (Preferred)

Make the query run only on component mount and window re-focus, not on every state change:

```typescript
// Add a "hasCheckedInitialStatus" flag
const [hasCheckedInitialStatus, setHasCheckedInitialStatus] =
  createSignal(false)

// Query only runs once on mount, not when isWaitingForResponse changes
const streamStatusQuery = useQuery(() => ({
  queryKey: ["stream-status", authUser()?.uid],
  queryFn: async () => {
    const result = await getStreamStatus(authUser()!.uid)
    setHasCheckedInitialStatus(true)
    return result
  },
  enabled: !!authUser()?.uid && !hasCheckedInitialStatus(), // Run only once
  placeholderData: { isStreaming: false },
  staleTime: Infinity, // Don't auto-refetch
  refetchOnWindowFocus: true, // But DO refetch on window focus
  refetchOnMount: true,
}))
```

### Option 2: Remove Query Entirely (Simplest)

If window re-focus recovery isn't critical, remove the query and rely solely on local state:

```typescript
// Remove lines 141-180 entirely
// The prompt() callback already handles all state transitions
```

### Option 3: Separate Concerns (Most Robust)

Create a dedicated startup recovery mechanism that runs only once:

```typescript
// In a useEffect/createEffect that runs once on mount:
onMount(async () => {
  const status = await getStreamStatus(authUser()!.uid)
  if (status.isStreaming) {
    setIsWaitingForResponse(true)
    // Optionally: reconnect to the existing stream
  }
})
```

---

## Summary of State Coherence Issues

| Issue                   | Severity | Location      | Description                                                     |
| ----------------------- | -------- | ------------- | --------------------------------------------------------------- |
| Dual source of truth    | HIGH     | lines 141-180 | Query and local state both control `isWaitingForResponse`       |
| Query enabled condition | MEDIUM   | line 144      | Query re-enables on every state change, not just startup        |
| Potential race window   | LOW      | lines 361-454 | Async file upload creates window where state could be corrupted |

---

## Verification Steps

1. Set `isWaitingForResponse(true)` in handleSubmit (line 361)
2. Verify query is disabled (check React Query devtools)
3. Upload a file (creates async delay)
4. Verify button shows STOP during this time
5. Start streaming
6. Verify button stays as STOP throughout streaming
7. Complete streaming
8. Verify `setIsWaitingForResponse(false)` is called
9. Verify button returns to SEND

The bug likely manifests when the query somehow fires during streaming (perhaps due to stale closure, React Query background refetch, or other timing issue) and the effect resets state based on stale backend data.

---

_Report by Sync - One source of truth to rule them all_
