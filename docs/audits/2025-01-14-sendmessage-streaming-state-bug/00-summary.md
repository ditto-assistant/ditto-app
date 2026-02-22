# Audit Summary: SendMessage Streaming State Bug

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-14
**Audit Type**: Bug Analysis - SolidJS/Solid-Query State Management
**Scope**: Send button not transforming to stop button during streaming

---

## Audit Team

| Auditor  | Specialty             | Status      | Findings                              |
| -------- | --------------------- | ----------- | ------------------------------------- |
| ⚡ Flux  | SolidJS Reactivity    | 🚨 Critical | 2 critical, 1 high, 2 medium          |
| 🔄 Query | Solid-Query Patterns  | 🚨 Critical | 1 critical (stale cache interference) |
| 🔗 Sync  | State Synchronization | 🚨 Critical | 1 critical (dual source of truth)     |

---

## Executive Summary

All three auditors converged on the same root cause: **the `createEffect` at lines 151-180 in SendMessage.tsx resets `isWaitingForResponse` to `false` immediately after `handleSubmit` sets it to `true`**. This happens because:

1. When `setIsWaitingForResponse(true)` is called (line 361), the query becomes disabled
2. The effect re-runs and sees stale cached data `{ isStreaming: false }` from a prior fetch
3. The condition `!status.isStreaming && isWaitingForResponse()` evaluates to `true`
4. The effect immediately calls `setIsWaitingForResponse(false)` (line 167)
5. The UI never sees the `true` state, so the button never changes

The user's diagnosis was correct: the query should only run on app startup or window re-focus, not continuously.

**Overall Status**: 🚨 Critical Issues Found

---

## Finding Summary

| Severity    | Count | Primary Source    |
| ----------- | ----- | ----------------- |
| 🔴 Critical | 3     | Flux, Query, Sync |
| 🟠 High     | 1     | Flux              |
| 🟡 Medium   | 2     | Flux              |
| 🟢 Low      | 0     | -                 |
| ⚪ Info     | 0     | -                 |

---

## Critical & High Priority Items

### From Flux (⚡ SolidJS Reactivity)

1. **Effect Race Condition** - `SendMessage.tsx:151-180`
   - The effect tracks both `streamStatusQuery.data` AND `isWaitingForResponse()`
   - When `isWaitingForResponse` changes, the effect re-runs with stale query data
   - This causes immediate state reset before the UI can react

2. **Circular Dependency** - `SendMessage.tsx:141-147`
   - Query's `enabled` depends on `isWaitingForResponse()`
   - Effect modifies `isWaitingForResponse()` based on query data
   - Creates a feedback loop

### From Query (🔄 Solid-Query Patterns)

1. **Stale Cache Interference** - `SendMessage.tsx:165-167`
   - When query has cached data (`isPlaceholderData: false`), the guard doesn't protect
   - Cached `{ isStreaming: false }` from prior session triggers state reset
   - The `else if` branch at line 165 is the direct culprit

### From Sync (🔗 State Synchronization)

1. **Dual Source of Truth** - Architecture issue
   - `isWaitingForResponse` is controlled by both local UI actions and backend polling
   - Query's lifecycle is tied to normal flow instead of just startup recovery
   - User's insight confirmed: query should only run on startup/window focus

---

## Root Cause Timeline

```
T0: User clicks Send
T1: handleSubmit() calls setIsWaitingForResponse(true)     @ line 361
T2: Query `enabled` becomes false                          @ line 144
T3: Effect re-runs (tracks isWaitingForResponse)           @ line 151
T4: streamStatusQuery.data = { isStreaming: false }        (stale cache)
T5: isPlaceholderData = false                              (real cached data)
T6: Condition: !status.isStreaming && isWaitingForResponse() = TRUE
T7: Effect calls setIsWaitingForResponse(false)            @ line 167
T8: Button shows SEND icon, never shows STOP
```

---

## Consolidated Recommendations

### Immediate Actions (Critical)

1. [ ] **Remove the problematic else branch** (lines 165-175) - _via Query, Flux_

   ```tsx
   createEffect(() => {
     const status = streamStatusQuery.data
     if (!status) return
     if (streamStatusQuery.isPlaceholderData) return

     // Only sync FROM backend: detect existing stream on page load/refresh
     if (status.isStreaming && !isWaitingForResponse()) {
       setIsWaitingForResponse(true)
     }
     // REMOVE: else if branch that resets state
   })
   ```

2. [ ] **Use `on()` and `untrack()` to break reactive cycle** - _via Flux_

   ```tsx
   import { on, untrack } from "solid-js"

   createEffect(
     on(
       () => streamStatusQuery.data,
       (status) => {
         if (!status || streamStatusQuery.isPlaceholderData) return
         const waiting = untrack(() => isWaitingForResponse())
         if (status.isStreaming && !waiting) {
           setIsWaitingForResponse(true)
         }
       },
       { defer: true }
     )
   )
   ```

### Short-Term (High)

3. [ ] **Convert query to startup-only** (per user's suggestion) - _via Sync_

   ```tsx
   const [hasCheckedInitialStatus, setHasCheckedInitialStatus] =
     createSignal(false)

   const streamStatusQuery = useQuery(() => ({
     queryKey: ["stream-status", authUser()?.uid],
     queryFn: () => getStreamStatus(authUser()!.uid),
     enabled: !!authUser()?.uid && !hasCheckedInitialStatus(),
     staleTime: Infinity,
     refetchOnWindowFocus: true,
     refetchOnMount: true,
   }))
   ```

### Medium-Term

4. [ ] **Consider removing query entirely** - _via Sync_
   - The `prompt()` callback already handles all state transitions
   - Query adds complexity for an edge case (orphaned streams)
   - Could use a simpler `onMount()` check instead

---

## Individual Reports

- [⚡ Flux's SolidJS Reactivity Report](./flux-solidjs-reactivity.md)
- [🔄 Query's Solid-Query Patterns Report](./query-solid-query-patterns.md)
- [🔗 Sync's State Synchronization Report](./sync-state-synchronization.md)

---

## Code References

| File                 | Line      | Issue                                                   |
| -------------------- | --------- | ------------------------------------------------------- |
| `SendMessage.tsx`    | 141-147   | Query `enabled` creates circular dependency             |
| `SendMessage.tsx`    | 151-180   | Effect can reset state with stale data                  |
| `SendMessage.tsx`    | 165-167   | The exact lines that reset `isWaitingForResponse`       |
| `SendMessage.tsx`    | 361       | Correct: sets `isWaitingForResponse(true)`              |
| `SendMessage.tsx`    | 528       | Correct: sets `isWaitingForResponse(false)` on complete |
| `SendMessage.tsx`    | 1064-1100 | UI `<Show>` is correct, issue is state being reset      |
| `ComposeContext.tsx` | 32        | Signal definition is correct                            |

---

_Audit coordinated by Claude - Lead Auditor_
