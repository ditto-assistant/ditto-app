# Nexus Audit Report: fetchDittoAPI Callsite URL Patterns

**Auditor**: Nexus (API Layer Auditor)
**Date**: 2025-01-15
**Audit Focus**: Verify all `fetchDittoAPI` and `fetchDittoAPIOrThrow` callsites follow the correct URL pattern

## The Rule

Per `src/lib/fetchDittoAPI.ts` lines 49-54:

```typescript
const resolvedUrl =
  typeof url === "string"
    ? url.startsWith("http")
      ? url
      : `${BASE_URL}${url}`
    : url // Pass function through to fetchWithDittoHeaders
```

**Expected patterns:**

- String URLs: Should be relative paths starting with `/` (e.g., `/api/v2/users`)
- Function URLs: Should return relative paths (e.g., `(userId) => /api/v2/users/${userId}`)

**Bug condition:** Any URL that includes `${BASE_URL}` inline will result in double-prepending.

---

## Summary

| Status                | Count |
| --------------------- | ----- |
| Correct               | 24    |
| Bug (double BASE_URL) | 5     |

---

## File-by-File Audit

### `/Users/peyton/code/ditto/ditto-app/src/api/userContent.ts`

| Line    | Function                | URL Pattern                                                           | Status     |
| ------- | ----------------------- | --------------------------------------------------------------------- | ---------- |
| 74-78   | `createPresignedUpload` | `(userId) => /api/v2/users/${userId}/upload/presigned`                | ✅ Correct |
| 221-225 | `deleteConversation`    | `(userId) => /api/v4/users/${userId}/conversations/${conversationID}` | ✅ Correct |
| 241-245 | `deleteUserAccount`     | `(userId) => /api/v2/users/${userId}/account`                         | ✅ Correct |
| 259-262 | `getConversationCount`  | `(userId) => /api/v2/users/${userId}/conversation-count`              | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/userDrafts.ts`

| Line  | Function          | URL Pattern                                                 | Status     |
| ----- | ----------------- | ----------------------------------------------------------- | ---------- |
| 22-25 | `savePromptDraft` | `/api/v3/users/${userID}/drafts` (string with userID param) | ✅ Correct |
| 34-37 | `getPromptDraft`  | `/api/v3/users/${userID}/drafts` (string with userID param) | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/personalitySync.ts`

| Line    | Function                       | URL Pattern                                                  | Status     |
| ------- | ------------------------------ | ------------------------------------------------------------ | ---------- |
| 38-41   | `getPersonalityJobStatus`      | `(userId) => /api/v4/users/${userId}/personality/job-status` | ✅ Correct |
| 45-48   | `getPersonalityRateLimit`      | `(userId) => /api/v4/users/${userId}/personality/rate-limit` | ✅ Correct |
| 106-110 | `triggerPersonalityAssessment` | `(userId) => /api/v4/users/${userId}/personality/assessment` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/getSingleMemory.ts`

| Line  | Function            | URL Pattern                                                   | Status     |
| ----- | ------------------- | ------------------------------------------------------------- | ---------- |
| 32-35 | `fetchSingleMemory` | `(userID) => /api/v2/users/${userID}/conversations/${pairID}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/createUser.ts`

| Line  | Function     | URL Pattern     | Status     |
| ----- | ------------ | --------------- | ---------- |
| 15-18 | `createUser` | `/api/v2/users` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/bucket.ts`

| Line  | Function       | URL Pattern                                       | Status     |
| ----- | -------------- | ------------------------------------------------- | ---------- |
| 14-21 | `presignURLV2` | `(userID) => /api/v2/users/${userID}/presign-url` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/appPreferences.ts`

| Line  | Function                        | URL Pattern                                                                    | Status     |
| ----- | ------------------------------- | ------------------------------------------------------------------------------ | ---------- |
| 10-13 | `getWhatsNewDismissedVersions`  | `/api/v3/users/${userID}/app-preferences/whats-new` (string with userID param) | ✅ Correct |
| 22-26 | `saveWhatsNewDismissedVersions` | `/api/v3/users/${userID}/app-preferences/whats-new` (string with userID param) | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/tos.ts`

| Line  | Function                   | URL Pattern                                                         | Status     |
| ----- | -------------------------- | ------------------------------------------------------------------- | ---------- |
| 37-41 | `fetchTermsOfService`      | `/api/v2/terms-of-service` or `/api/v2/terms-of-service/${version}` | ✅ Correct |
| 52-55 | `checkTOSAcceptanceStatus` | `/api/v2/users/${userId}/tos-status` (string with userId param)     | ✅ Correct |
| 68-75 | `acceptTermsOfService`     | `/api/v2/terms-of-service/accept`                                   | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/kg.ts`

| Line    | Function                      | URL Pattern                                                                 | Status     |
| ------- | ----------------------------- | --------------------------------------------------------------------------- | ---------- |
| 58-65   | `searchSubjects`              | `(userId) => /api/v4/users/${userId}/kg/subjects/search?${params}`          | ✅ Correct |
| 77-83   | `getTopSubjects`              | `(userId) => /api/v4/users/${userId}/kg/subjects/top?${params}`             | ✅ Correct |
| 139-143 | `patchSubject`                | `(userId) => /api/v4/users/${userId}/kg/subjects/${subjectId}`              | ✅ Correct |
| 246-249 | `getComprehensivePairDetails` | `(userId) => /api/v4/users/${userId}/pairs/details?pairIds=${pairIdsParam}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/updateUserName.ts`

| Line  | Function         | URL Pattern                                | Status     |
| ----- | ---------------- | ------------------------------------------ | ---------- |
| 17-20 | `updateUserName` | `(userId) => /api/v2/users/${userId}/name` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/userPreferences.ts`

| Line  | Function                | URL Pattern                           | Status     |
| ----- | ----------------------- | ------------------------------------- | ---------- |
| 27-30 | `updateUserPreferences` | `(userId) => /api/v2/users/${userId}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts`

| Line    | Function                    | URL Pattern                                                                | Status     |
| ------- | --------------------------- | -------------------------------------------------------------------------- | ---------- |
| 67-69   | `getMemoryById`             | `` `${BASE_URL}/api/v3/users/${userID}/memories/${pairID}...` ``           | 🔴 **BUG** |
| 133-150 | `searchMemoriesWithDetails` | `new URL(${BASE_URL}/api/v4/users/${userID}/memories/search-with-details)` | 🔴 **BUG** |
| 193-205 | `getTopMemorySubjects`      | `new URL(${BASE_URL}/api/v4/users/${userID}/memories/top-subjects)`        | 🔴 **BUG** |

**Details:**

- Line 67: Uses `` `${BASE_URL}/api/v3/users/${userID}/memories/${pairID}...` `` - will double-prepend BASE_URL
- Lines 133-134: Uses `new URL(\`${BASE_URL}/api/v4/users/${userID}/memories/search-with-details\`)` - will double-prepend
- Lines 193-194: Uses `new URL(\`${BASE_URL}/api/v4/users/${userID}/memories/top-subjects\`)` - will double-prepend

---

### `/Users/peyton/code/ditto/ditto-app/src/api/services.ts`

| Line  | Function          | URL Pattern                              | Status     |
| ----- | ----------------- | ---------------------------------------- | ---------- |
| 30-33 | `getPromptModels` | `/api/v2/services/prompt?${queryParams}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/modelServices.ts`

| Line  | Function      | URL Pattern                                              | Status     |
| ----- | ------------- | -------------------------------------------------------- | ---------- |
| 13-16 | `getLLMModel` | `/api/v2/services/prompt/${encodeURIComponent(modelId)}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/subscriptions.ts`

| Line | Function               | URL Pattern             | Status     |
| ---- | ---------------------- | ----------------------- | ---------- |
| 30   | `getSubscriptionTiers` | `/api/v2/subscriptions` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/api/getUser.ts`

| Line | Function  | URL Pattern                           | Status     |
| ---- | --------- | ------------------------------------- | ---------- |
| 64   | `getUser` | `(userId) => /api/v2/users/${userId}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/lib/prefetchQueries.ts`

| Line    | Function                        | URL Pattern                                          | Status     |
| ------- | ------------------------------- | ---------------------------------------------------- | ---------- |
| 102-105 | `prefetchInfiniteQuery` queryFn | `() => /api/v2/users/${uid}/conversations?${params}` | ✅ Correct |

---

### `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts`

| Line    | Function                  | URL Pattern                     | Status     |
| ------- | ------------------------- | ------------------------------- | ---------- |
| 110-112 | `fetchAssessmentsFromAPI` | `routes.personalityAssessments` | 🔴 **BUG** |

**Details:**

- `routes.personalityAssessments` is defined in `firebaseConfig.ts` line 65-66 as:
  ```typescript
  personalityAssessments: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/personality/assessments`
  ```
- Since this function returns a full URL with `${BASE_URL}`, and `fetchDittoAPIOrThrow` will prepend `BASE_URL` again when it resolves the URL, this will result in double-prepending.

---

## Bugs Found

### 1. `/Users/peyton/code/ditto/ditto-app/src/api/memories.ts`

**Issue:** Three functions build URLs with `BASE_URL` inline, which will be double-prepended.

**Current (buggy):**

```typescript
// Line 67
const url = `${BASE_URL}/api/v3/users/${userID}/memories/${pairID}${queryString ? `?${queryString}` : ""}`

// Lines 133-134
const url = new URL(
  `${BASE_URL}/api/v4/users/${userID}/memories/search-with-details`
)

// Lines 193-194
const url = new URL(`${BASE_URL}/api/v4/users/${userID}/memories/top-subjects`)
```

**Fix:** Remove `BASE_URL` and use relative paths:

```typescript
// Line 67
const url = `/api/v3/users/${userID}/memories/${pairID}${queryString ? `?${queryString}` : ""}`

// Lines 133-134 - need different approach since URL constructor requires absolute URL
// Option A: Build query string manually
const params = new URLSearchParams()
params.set("queries", sortedQueries.join(","))
// ... other params
const url = `/api/v4/users/${userID}/memories/search-with-details?${params}`

// Lines 193-194 - same approach
const params = new URLSearchParams()
// ... other params
const url = `/api/v4/users/${userID}/memories/top-subjects${params.toString() ? `?${params}` : ""}`
```

### 2. `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts`

**Issue:** Uses `routes.personalityAssessments` which returns a full URL with `BASE_URL`.

**Current (buggy):**

```typescript
const data = await fetchDittoAPIOrThrow(
  routes.personalityAssessments, // Returns full URL with BASE_URL
  PersonalityAssessmentsResponseSchema
)
```

**Fix:** Use relative path directly:

```typescript
const data = await fetchDittoAPIOrThrow(
  (userId) => `/api/v4/users/${userId}/personality/assessments`,
  PersonalityAssessmentsResponseSchema
)
```

---

## Notes

1. **Pattern ambiguity with string URLs containing `${userID}`**: Several files pass userID as a template string parameter rather than using a function callback (e.g., `userDrafts.ts`, `appPreferences.ts`, `tos.ts`). These work correctly because:
   - The userID is interpolated before passing to `fetchDittoAPI`
   - The resulting string is a relative path starting with `/`
   - BASE_URL gets prepended correctly

2. **`routes` object in firebaseConfig.ts**: The entire `routes` object uses full URLs with `${BASE_URL}`. Any usage of these routes with `fetchDittoAPI`/`fetchDittoAPIOrThrow` will be buggy. The only callsite found using routes is `usePersonalityAssessments.ts`.

---

## Recommendations

1. **Immediate fix**: Update the 4 buggy callsites in `memories.ts` and `usePersonalityAssessments.ts`

2. **Consider deprecating `routes` object**: The `routes` object in `firebaseConfig.ts` uses absolute URLs which are incompatible with the new `fetchDittoAPI` pattern. Either:
   - Deprecate and migrate away from `routes`
   - Or update `routes` to return relative paths only

3. **Add lint rule**: Consider adding an ESLint rule to prevent `BASE_URL` from appearing inside `fetchDittoAPI` call arguments
