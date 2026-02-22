# Trace's Performance Logging Audit Report

**Auditor**: Trace
**Specialty**: Performance Logging Detection
**Date**: 2025-01-15
**Scope**: ditto-app/src/ - Performance and debug logging statements

---

## Executive Summary

This audit identified **significant performance logging code** that should be removed from production builds. The most critical findings are in `queryClient.ts` (extensive perf logging throughout IndexedDB operations) and `firebase.ts` (startup timing logs). Many other console.log statements are appropriately guarded by dev mode checks.

**Status**: Issues Found

---

## Findings

### High Priority (Should Remove)

#### 1. QueryClient.ts - Extensive Performance Logging System

**Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/queryClient.ts:20-28` (and throughout file)
**Code**:

```typescript
// Performance tracking
const perfLog = (label: string, startTime?: number) => {
  if (startTime !== undefined) {
    const duration = performance.now() - startTime
    console.log(`[QueryClient Perf] ${label}: ${duration.toFixed(2)}ms`)
    return duration
  } else {
    console.log(`[QueryClient Perf] ${label}`)
    return performance.now()
  }
}
```

**Reason**: This `perfLog` function is called 40+ times throughout the file for every IndexedDB operation (getItem, setItem, removeItem, openDatabase). This generates extensive console output in production and should be removed or wrapped in a dev mode check.

**Additional instances in this file**:

- Line 37: `perfLog("IndexedDB availability check start")`
- Line 39-40: deferred access logs
- Line 44, 57, 62, 67, 71, 78, 79, 88, 89, 94, 99: database operations
- Lines 113-145: getItem operation logs
- Lines 151-181: setItem operation logs
- Lines 187-214: removeItem operation logs
- Lines 226, 237: QueryClient creation logs
- Lines 247, 252: Persister creation logs
- Line 276: Rehydration process log

---

#### 2. Firebase.ts - Startup Performance Timing

**Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/firebase.ts:8-19`
**Code**:

```typescript
const firebaseInitStart = performance.now()

// Initialize Firebase
const app = initializeApp(firebaseConfig)
console.log(
  `[PERF] Firebase initializeApp: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
)

export const auth = getAuth(app)
console.log(
  `[PERF] Firebase getAuth: ${(performance.now() - firebaseInitStart).toFixed(1)}ms`
)
```

**Reason**: Performance timing logs during Firebase initialization. These run on every app load in production and should be removed.

---

### Medium Priority (Review Needed)

#### 3. UpdateService.ts - Logger Utility

**Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/updateService.ts:53-60`
**Code**:

```typescript
const logger = {
  info: (msg: string, data?: unknown) =>
    console.log(`[UpdateService] ${msg}`, data || ""),
  warn: (msg: string, data?: unknown) =>
    console.warn(`[UpdateService] ${msg}`, data || ""),
  error: (msg: string, data?: unknown) =>
    console.error(`[UpdateService] ${msg}`, data || ""),
}
```

**Reason**: While service worker update logging may be intentional for debugging PWA issues, the `info` level logs (lines 94, 144, 152, 183, 192, 201, 219, 223, 231, 247, 275, 282, 306, 325, 333, 335) are quite verbose and could be removed or reduced for production.

---

#### 4. userContent.ts - Upload URL Logging

**Location**: `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts:193`
**Code**:

```typescript
console.log("Uploading to:", presignedResponse.uploadURL)
```

**Reason**: Logs presigned S3 upload URL to console. Could expose internal infrastructure URLs. Should be removed or guarded by dev mode.

---

#### 5. LLM.ts - Stream Cancellation Logs

**Location**: `/Users/peyton/code/ditto/ditto-app/src/api/LLM.ts:38, 48`
**Code**:

```typescript
console.log("🛑 [LLM] No active stream to cancel")
// ...
console.log("🛑 [LLM] Prompt stream cancelled successfully")
```

**Reason**: Debug logging for LLM stream management. These could be informative but should be guarded by dev mode check.

---

#### 6. MemoriesNetworkGraph.tsx - Node Click Debugging

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx:521, 527`
**Code**:

```typescript
console.log("Node clicked (mobile):", nodeId)
// ...
console.log("Node clicked (desktop):", nodeId)
```

**Reason**: Debug logging for graph node click handling. Should be removed.

**Additional instances**:

- Line 1568: `console.log("Opening chat message, selectedNodeForModal:", currentModal)`
- Line 1608: `console.log("Rendering key subject modal for:", subjectData.subject)`
- Line 1751: `console.log("Going back to node stats")`

---

#### 7. Settings.tsx - Logout and Account Deletion Logs

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/Settings/Settings.tsx:32, 92`
**Code**:

```typescript
console.log("logging out")
// ...
console.log("Account deleted")
```

**Reason**: Simple debug statements that should be removed for production.

---

#### 8. HomeScreen.tsx - PWA Update Flag Log

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx:72`
**Code**:

```typescript
console.log("App mounted after update - clearing force-reload-lazy flag")
```

**Reason**: Debug log for PWA update handling. Could be removed.

---

### Info (Appropriately Guarded - No Action Needed)

#### SendMessage.tsx - Dev Mode Guarded Logs

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`

These logs are **properly guarded** with `process.env.NODE_ENV === "development"` or `import.meta.env.DEV` checks:

- Line 184: Stop response generation (NOT guarded - should be)
- Line 316-319: Submit triggered (guarded)
- Line 397: Creating optimistic message (guarded)
- Line 404-407: Building input (guarded)
- Line 438: Pair ID received (guarded)
- Line 445-449: Image completed (guarded)
- Line 469: Tool call completed (guarded)
- Line 475-478: Tool result received (guarded)
- Line 486: Reasoning complete (guarded)
- Line 492-494: Seed memories received (guarded)
- Line 504: Prompt completed (guarded)
- Line 525: Prompt cancelled (NOT guarded - but legitimate user action log)

**Note**: Line 184 `console.log("🛑 [SendMessage] Stopping response generation")` is NOT guarded and should be.

---

#### ChatFeed.tsx - Intentional Performance Timing

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx:686`
**Code**:

```typescript
let startTime = performance.now()
```

**Reason**: Used for RAF-based scroll timing calculations, not logging. This is **functional code**, not debug logging. No action needed.

---

#### lib/utils.ts - devLog Utility

**Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/utils.ts:45-49`
**Code**:

```typescript
export function devLog(message: string, ...args: unknown[]): void {
  if (import.meta.env.DEV) {
    console.log(message, ...args)
  }
}
```

**Reason**: This is a **well-designed utility** that properly guards dev-only logging. No action needed.

---

## Summary Table

| File                     | Line(s)                    | Type                          | Priority | Code Snippet                        |
| ------------------------ | -------------------------- | ----------------------------- | -------- | ----------------------------------- |
| queryClient.ts           | 20-278                     | console.log + performance.now | High     | `[QueryClient Perf]` logging system |
| firebase.ts              | 8-19                       | console.log + performance.now | High     | `[PERF] Firebase init`              |
| updateService.ts         | 53-60                      | console.log/warn/error        | Medium   | `[UpdateService]` logger            |
| userContent.ts           | 193                        | console.log                   | Medium   | `Uploading to:` URL                 |
| LLM.ts                   | 38, 48                     | console.log                   | Medium   | Stream cancel logs                  |
| MemoriesNetworkGraph.tsx | 521, 527, 1568, 1608, 1751 | console.log                   | Medium   | Node click debugging                |
| Settings.tsx             | 32, 92                     | console.log                   | Medium   | Logout/delete logs                  |
| HomeScreen.tsx           | 72                         | console.log                   | Medium   | PWA flag clearing                   |
| SendMessage.tsx          | 184                        | console.log                   | Low      | Stop generation (unguarded)         |

---

## Recommendations

1. [ ] **HIGH**: Remove or wrap `perfLog` function and all calls in `queryClient.ts` with a dev mode check
2. [ ] **HIGH**: Remove performance timing logs from `firebase.ts`
3. [ ] **MEDIUM**: Review `updateService.ts` logger - consider removing `info` level logs or adding a log level config
4. [ ] **MEDIUM**: Remove `console.log("Uploading to:", ...)` from `userContent.ts`
5. [ ] **MEDIUM**: Guard LLM.ts stream cancellation logs with dev mode check
6. [ ] **MEDIUM**: Remove all console.log statements from `MemoriesNetworkGraph.tsx`
7. [ ] **MEDIUM**: Remove "logging out" and "Account deleted" logs from `Settings.tsx`
8. [ ] **LOW**: Remove or guard HomeScreen.tsx force-reload-lazy log
9. [ ] **LOW**: Guard SendMessage.tsx line 184 stop generation log with dev mode check

---

## Additional Notes

- The codebase has a well-designed `devLog` utility in `lib/utils.ts` that could be used to replace unguarded console.log statements
- Many logs in SendMessage.tsx are properly guarded - this pattern should be applied consistently
- The queryClient.ts performance logging appears to be intentional debugging code that was left in during development

---

_Report by Trace - Every log tells a story, but not all stories need to be told in production._
