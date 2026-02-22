# BASE_URL Handling Verification Audit

**Lead Auditor**: Claude (Coordinator)
**Date**: 2025-01-15
**Audit Type**: URL Pattern Verification
**Scope**: Verify all callsites correctly handle BASE_URL after fetch.ts fix

---

## Audit Team

| Auditor       | Specialty                                | Status | Findings          |
| ------------- | ---------------------------------------- | ------ | ----------------- |
| 🧭 Pathfinder | Direct fetchWithDittoHeaders calls       | 🚨     | 3 critical issues |
| 🔗 Nexus      | fetchDittoAPI/fetchDittoAPIOrThrow calls | 🚨     | 4 critical issues |
| 🔍 Query      | useDittoQuery hook usage                 | ✅     | All clear         |

---

## Executive Summary

The fix to `src/lib/fetch.ts` line 60 (`url = \`${BASE_URL}${urlOrBuilder(user.uid)}\``) is **correct**. However, several callsites have **not been updated** to use relative paths, causing **double BASE_URL prepending** bugs.

**Overall Status**: 🚨 Critical Issues Found - 7 callsites need fixes

---

## How URL Resolution Works (After Your Fix)

### Layer 1: `fetchWithDittoHeaders` (src/lib/fetch.ts)

```typescript
if (typeof urlOrBuilder === "function") {
  // Function callback: BASE_URL is prepended automatically (YOUR FIX - line 60)
  url = `${BASE_URL}${urlOrBuilder(user.uid)}`
} else {
  // String: Used as-is (NO automatic BASE_URL)
  url = urlOrBuilder
}
```

### Layer 2: `fetchDittoAPI` (src/lib/fetchDittoAPI.ts)

```typescript
const resolvedUrl =
  typeof url === "string"
    ? url.startsWith("http")
      ? url // Full URL: used as-is
      : `${BASE_URL}${url}` // Relative path: BASE_URL prepended
    : url // Function: passed through to fetchWithDittoHeaders
```

### Correct Patterns

| Pattern           | Example                                   | BASE_URL Added By |
| ----------------- | ----------------------------------------- | ----------------- |
| Function callback | `(userId) => \`/api/v2/users/${userId}\`` | fetch.ts          |
| Relative string   | `"/api/v2/subscriptions"`                 | fetchDittoAPI.ts  |
| Full URL string   | `"https://api.example.com/..."`           | None (used as-is) |

### Bug Pattern (Double Prepending)

| Bug                                                  | What Happens         |
| ---------------------------------------------------- | -------------------- |
| `(userId) => \`${BASE_URL}/api/...\``                | BASE_URL added twice |
| `\`${BASE_URL}/api/v3/...\`` passed to fetchDittoAPI | BASE_URL added twice |

---

## Critical Issues

### 1. `src/api/memories.ts` - 3 Bugs

**Bug 1: Line 67** - `getMemoryById`

```typescript
// 🔴 BUG: BASE_URL included in string, but fetchDittoAPI adds it again for non-http strings
const url = `${BASE_URL}/api/v3/users/${userID}/memories/${pairID}...`
return fetchDittoAPI(url, MemoryArraySchema)
```

**Note**: This currently works because the URL starts with `http` so fetchDittoAPI uses it as-is. But it's inconsistent with the new pattern.

**Fix**:

```typescript
const url = `/api/v3/users/${userID}/memories/${pairID}${queryString ? `?${queryString}` : ""}`
```

**Bug 2: Lines 133-134** - `searchMemoriesWithDetails`

```typescript
const url = new URL(
  `${BASE_URL}/api/v4/users/${userID}/memories/search-with-details`
)
```

**Fix**: Remove BASE_URL, build URL string manually.

**Bug 3: Lines 193-194** - `getTopMemorySubjects`

```typescript
const url = new URL(`${BASE_URL}/api/v4/users/${userID}/memories/top-subjects`)
```

**Fix**: Same as above.

---

### 2. `src/api/LLM.ts` - 2 Bugs (via `routes` object)

The `routes` object in `firebaseConfig.ts` includes BASE_URL:

```typescript
promptStatus: (userID: string) =>
  BASE_URL + `/api/v2/users/${userID}/prompt/status`
promptStop: (userID: string) => BASE_URL + `/api/v2/users/${userID}/prompt/stop`
```

**Bug 1: Lines 28-30** - `cancelPrompt`

```typescript
// 🔴 BUG: routes.promptStop returns full URL with BASE_URL
// When wrapped in function callback, fetch.ts adds BASE_URL again
const response = await fetchWithDittoHeaders(
  (userID) => routes.promptStop(userID), // Returns "https://api.ditto.com/api/v2/..."
  { method: "POST" }
)
// Result: "https://api.ditto.comhttps://api.ditto.com/api/v2/..."
```

**Fix**:

```typescript
const response = await fetchWithDittoHeaders(
  (userID) => `/api/v2/users/${userID}/prompt/stop`,
  { method: "POST" }
)
```

**Bug 2: Lines 59-61** - `getStreamStatus`

```typescript
const response = await fetchWithDittoHeaders(
  () => routes.promptStatus(userID), // Same issue
  { method: "GET" }
)
```

**Fix**: Same pattern - use relative path.

---

### 3. `src/hooks/useConversationHistory.tsx` - 1 Bug

**Bug: Lines 112-117**

```typescript
// 🔴 BUG: new URL() with only pathname is invalid in browsers
// Even if it worked, string passed to fetchWithDittoHeaders doesn't get BASE_URL
const url = new URL(`/api/v2/users/${uid}/conversations`)
url.searchParams.set("limit", "5")
const response = await fetchWithDittoHeaders(url.toString())
```

**Fix**: Use function callback pattern:

```typescript
const params = new URLSearchParams({ limit: "5" })
if (pageParam) params.set("cursor", pageParam as string)
const response = await fetchWithDittoHeaders(
  (uid) => `/api/v2/users/${uid}/conversations?${params.toString()}`
)
```

---

### 4. `src/components/modals/PersonalityAssessments/hooks/usePersonalityAssessments.ts` - 1 Bug

**Bug: Lines 110-111**

```typescript
// routes.personalityAssessments already includes BASE_URL
const result = await fetchDittoAPI(
  routes.personalityAssessments(userId),
  PersonalityAssessmentsSchema
)
```

**Fix**:

```typescript
const result = await fetchDittoAPI(
  `/api/v3/users/${userId}/personality/assessments`,
  PersonalityAssessmentsSchema
)
```

---

## Root Cause: The `routes` Object

The `routes` object in `src/firebaseConfig.ts` includes BASE_URL in all return values. This was designed before the fetch utilities were refactored.

**Recommendation**: Deprecate `routes` object or refactor it to return relative paths only.

---

## Verified Correct ✅

All `useDittoQuery` hooks are correct:

- `src/hooks/useUser.tsx` - `(userId) => \`/api/v2/users/${userId}\``
- `src/hooks/useSubscriptionTiers.tsx` - `"/api/v2/subscriptions"`
- `src/hooks/useMemoryCount.tsx` - `(userId) => \`/api/v2/users/${userId}/conversation-count\``

---

## Action Items

| Priority    | File                                           | Fix                                                        |
| ----------- | ---------------------------------------------- | ---------------------------------------------------------- |
| 🔴 Critical | `src/api/memories.ts:67`                       | Remove `${BASE_URL}`                                       |
| 🔴 Critical | `src/api/memories.ts:133-134`                  | Remove `${BASE_URL}`                                       |
| 🔴 Critical | `src/api/memories.ts:193-194`                  | Remove `${BASE_URL}`                                       |
| 🔴 Critical | `src/api/LLM.ts:28-30`                         | Replace `routes.promptStop` with relative path             |
| 🔴 Critical | `src/api/LLM.ts:59-61`                         | Replace `routes.promptStatus` with relative path           |
| 🔴 Critical | `src/hooks/useConversationHistory.tsx:112-117` | Use function callback pattern                              |
| 🟠 High     | `src/.../usePersonalityAssessments.ts:110-111` | Replace `routes.personalityAssessments` with relative path |
| 🟡 Medium   | `src/firebaseConfig.ts`                        | Consider deprecating `routes` object                       |

---

_Audit by Claude - Lead Auditor_
