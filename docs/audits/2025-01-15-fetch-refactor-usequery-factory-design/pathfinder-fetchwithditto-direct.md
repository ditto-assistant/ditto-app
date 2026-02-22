# Pathfinder Audit: fetchWithDittoHeaders Direct Callsites

**Auditor**: Pathfinder
**Date**: 2025-01-15
**Scope**: Direct calls to `fetchWithDittoHeaders` in assigned files

## The Rule Under Audit

From `src/lib/fetch.ts` (lines 49-60):

```typescript
if (typeof urlOrBuilder === "function") {
  // Callback requires authenticated user
  if (!user) {
    return new Response(JSON.stringify({ error: "User not logged in" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    })
  }
  const token = await user.getIdToken()
  headers.set("Authorization", `Bearer ${token}`)
  headers.set("X-Email", user.email ?? "")
  url = `${BASE_URL}${urlOrBuilder(user.uid)}` // <-- BASE_URL prepended for functions
} else {
  // Static URL - add auth if available
  url = urlOrBuilder // <-- String used as-is
  // ...
}
```

**Rule Summary**:

- **Function callbacks**: Return relative path starting with `/` (BASE_URL prepended automatically)
- **String URLs**: Must include full URL including BASE_URL (or be used for non-Ditto endpoints)

---

## Files Audited

### 1. src/hooks/useConversationHistory.tsx

**Callsite** (lines 112-117):

```typescript
const url = new URL(`/api/v2/users/${uid}/conversations`)
url.searchParams.set("limit", "5")
if (pageParam) {
  url.searchParams.set("cursor", pageParam as string)
}
const response = await fetchWithDittoHeaders(url.toString())
```

**Issue**: CRITICAL BUG FOUND

The code:

1. Creates a `new URL("/api/v2/users/${uid}/conversations")` with a relative path
2. This creates an invalid URL object (relative URLs in `new URL()` require a base)
3. Calls `fetchWithDittoHeaders(url.toString())` which passes a **string**
4. Since it's a string, BASE_URL is NOT prepended

**Expected behavior**: This should fail in the browser because `new URL("/relative/path")` throws an error without a base URL argument.

**Actual behavior**: If the browser somehow constructs the URL (perhaps by using the current page as base), the string would be passed directly to fetch without BASE_URL prepending.

**Recommendation**: Either:

- Add BASE_URL as the second argument: `new URL(\`/api/v2/users/${uid}/conversations\`, BASE_URL)`
- Or convert to function callback pattern: `fetchWithDittoHeaders((uid) => \`/api/v2/users/${uid}/conversations?limit=5${pageParam ? \`&cursor=${pageParam}\` : ''}\`)`

---

### 2. src/api/userContent.ts

**Callsite** (lines 103-109):

```typescript
const response = await fetchWithDittoHeaders(
  (userID) => `/api/v2/users/${userID}/upload`,
  {
    method: "POST",
    body: formData,
  }
)
```

**Status**: CORRECT

- Uses function callback pattern
- Returns relative path starting with `/`
- BASE_URL will be prepended correctly by fetch.ts

---

### 3. src/api/readAloud.ts

**Callsite** (lines 11-18):

```typescript
const res = await fetchWithDittoHeaders(
  (userID) =>
    `/api/v3/users/${encodeURIComponent(userID)}/conversations/${encodeURIComponent(pairID)}/${target}/readaloud`,
  {
    method: "GET",
    headers: { Accept: "*/*" },
    signal,
  }
)
```

**Status**: CORRECT

- Uses function callback pattern
- Returns relative path starting with `/`
- BASE_URL will be prepended correctly by fetch.ts

---

### 4. src/api/LLM.ts

**Callsite 1 - cancelPrompt** (lines 28-31):

```typescript
const response = await fetchWithDittoHeaders(
  (userID) => routes.promptStop(userID),
  { method: "POST" }
)
```

**Issue**: CRITICAL BUG FOUND

Looking at `routes.promptStop` in firebaseConfig.ts:

```typescript
promptStop: (userID: string) =>
  BASE_URL + `/api/v2/users/${userID}/prompt/stop`,
```

The route function **already includes BASE_URL**. When passed through fetchWithDittoHeaders as a function callback, BASE_URL will be prepended AGAIN.

**Result**: Double BASE_URL: `https://api.heyditto.aihttps://api.heyditto.ai/api/v2/users/xxx/prompt/stop`

---

**Callsite 2 - getStreamStatus** (lines 59-61):

```typescript
const response = await fetchWithDittoHeaders(
  () => routes.promptStatus(userID),
  { method: "GET" }
)
```

**Issue**: CRITICAL BUG FOUND

Same issue. Looking at `routes.promptStatus`:

```typescript
promptStatus: (userID: string) =>
  BASE_URL + `/api/v2/users/${userID}/prompt/status`,
```

**Result**: Double BASE_URL prepending.

---

## Summary

| File                       | Function         | Pattern                     | Status | Issue                                                                |
| -------------------------- | ---------------- | --------------------------- | ------ | -------------------------------------------------------------------- |
| useConversationHistory.tsx | queryFn          | String (via URL.toString()) | BUG    | `new URL()` with relative path is invalid; string won't get BASE_URL |
| userContent.ts             | uploadFile       | Function callback           | OK     | Relative path correctly used                                         |
| readAloud.ts               | requestReadAloud | Function callback           | OK     | Relative path correctly used                                         |
| LLM.ts                     | cancelPrompt     | Function callback           | BUG    | `routes.promptStop` already includes BASE_URL -> double prepend      |
| LLM.ts                     | getStreamStatus  | Function callback           | BUG    | `routes.promptStatus` already includes BASE_URL -> double prepend    |

## Critical Issues Found: 3

1. **useConversationHistory.tsx**: Misuse of `new URL()` with relative path, then passing string to fetchWithDittoHeaders
2. **LLM.ts cancelPrompt**: `routes.promptStop` includes BASE_URL, will be doubled
3. **LLM.ts getStreamStatus**: `routes.promptStatus` includes BASE_URL, will be doubled

## Recommendations

### Fix 1: useConversationHistory.tsx

```typescript
// Option A: Use function callback with query params built inline
const response = await fetchWithDittoHeaders((uid) => {
  const params = new URLSearchParams({ limit: "5" })
  if (pageParam) params.set("cursor", pageParam as string)
  return `/api/v2/users/${uid}/conversations?${params.toString()}`
})

// Option B: Use URL constructor with BASE_URL as base
const url = new URL(`/api/v2/users/${uid}/conversations`, BASE_URL)
url.searchParams.set("limit", "5")
if (pageParam) url.searchParams.set("cursor", pageParam as string)
const response = await fetchWithDittoHeaders(url.toString())
```

### Fix 2 & 3: LLM.ts

Update `routes.promptStop` and `routes.promptStatus` in firebaseConfig.ts to return relative paths:

```typescript
promptStatus: (userID: string) => `/api/v2/users/${userID}/prompt/status`,
promptStop: (userID: string) => `/api/v2/users/${userID}/prompt/stop`,
```

Or update LLM.ts to pass the full URL as a string (not wrapped in a function):

```typescript
const response = await fetchWithDittoHeaders(
  routes.promptStop(userID), // string with BASE_URL, used as-is
  { method: "POST" }
)
```
