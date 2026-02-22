# Fix Implementation: BASE_URL Handling

**Date**: 2025-01-15
**Coordinator**: Claude (Fix Coordinator)
**Source Audit**: `05-baseurl-verification-audit.md`

---

## Summary

All 7 critical issues identified in the BASE_URL audit have been fixed, plus the routes object has been significantly cleaned up.

**Status**: ✅ All Fixed

---

## Changes Made

### 1. `src/api/memories.ts` - 4 Changes

| Line    | Change                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------- |
| 2       | Removed `import { BASE_URL } from "@/firebaseConfig"`                                                   |
| 66      | `getMemoryById`: Changed `${BASE_URL}/api/v3/...` → `/api/v3/...`                                       |
| 132-148 | `searchMemoriesWithDetails`: Replaced `new URL(${BASE_URL}/...)` with `URLSearchParams` + relative path |
| 191-203 | `getTopMemorySubjects`: Replaced `new URL(${BASE_URL}/...)` with `URLSearchParams` + relative path      |

### 2. `src/api/LLM.ts` - 2 Changes

| Line | Change                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------- |
| 29   | `cancelPrompt`: Replaced `routes.promptStop(userID)` → `/api/v2/users/${userID}/prompt/stop`        |
| 60   | `getStreamStatus`: Replaced `routes.promptStatus(userID)` → `/api/v2/users/${userID}/prompt/status` |

Note: `routes` import kept because `routes.promptV2` is still legitimately used with `fetchEventSource`.

### 3. `src/hooks/useConversationHistory.tsx` - 2 Changes

| Line    | Change                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------- |
| 19      | Removed `import { BASE_URL } from "@/firebaseConfig"`                                           |
| 111-118 | Replaced invalid `new URL("/relative/path")` with `URLSearchParams` + function callback pattern |

### 4. `src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts` - 2 Changes

| Line    | Change                                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------- |
| 4       | Removed `import { routes } from "@/firebaseConfig"`                                                   |
| 109-112 | Replaced `routes.personalityAssessments` with function callback `(userId) => /api/v4/.../assessments` |

### 5. `src/firebaseConfig.ts` - Routes Cleanup

**Before**: 74 lines with 20+ routes (most unused)

**After**: 36 lines with only 3 routes that legitimately need full URLs:

- `checkoutSession` - HTML form action (Stripe)
- `createPortalSession` - HTML form action (Stripe)
- `promptV2` - fetchEventSource (SSE streaming)

Added documentation explaining when to use full URLs vs relative paths.

---

## Verification

| Check | Status                                            |
| ----- | ------------------------------------------------- |
| Lint  | ✅ `Checked 270 files in 27ms. No fixes applied.` |
| Build | ✅ `Built in 5.20s`                               |

---

## Files Changed

1. `src/api/memories.ts`
2. `src/api/LLM.ts`
3. `src/hooks/useConversationHistory.tsx`
4. `src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts`
5. `src/firebaseConfig.ts`

---

## Pattern Summary

### Correct URL Patterns (After Fixes)

| Use Case                          | Pattern                     | Example                                   |
| --------------------------------- | --------------------------- | ----------------------------------------- |
| `fetchWithDittoHeaders` with auth | Function callback           | `(userId) => \`/api/v2/users/${userId}\`` |
| `fetchDittoAPI` / `useDittoQuery` | Relative string or function | `"/api/v2/subscriptions"`                 |
| HTML form `action`                | Full URL via routes         | `routes.checkoutSession`                  |
| `fetchEventSource` (SSE)          | Full URL via routes         | `routes.promptV2`                         |

### Incorrect Patterns (Avoid)

| Pattern                                    | Problem                                            |
| ------------------------------------------ | -------------------------------------------------- |
| `${BASE_URL}/api/...` in fetch calls       | Double prepending                                  |
| `routes.someEndpoint` with fetch utilities | Routes return full URLs, fetch adds BASE_URL again |
| `new URL("/relative/path")`                | Invalid without base - throws in browsers          |

---

_Fixes implemented by Claude - Fix Coordinator_
