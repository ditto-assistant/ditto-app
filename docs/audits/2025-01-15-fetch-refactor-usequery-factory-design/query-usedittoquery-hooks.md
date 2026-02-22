# Query Audit Report: useDittoQuery Hook Callsites

**Auditor**: Query
**Date**: 2025-01-15
**Focus**: BASE_URL handling verification in useDittoQuery calls

## Audit Rule

`useDittoQuery` passes its `url` option to `fetchDittoAPIOrThrow`, which automatically prepends `BASE_URL` for relative paths:

- **String starting with "http"**: Used as-is
- **String NOT starting with "http"** (relative): BASE_URL automatically prepended
- **Function**: Passed through, BASE_URL prepended by fetch.ts

All `url` options should use relative paths (starting with `/`) without inline `BASE_URL`.

---

## Files Audited

### 1. src/hooks/useUser.tsx

| Callsite                 | URL Pattern                             | Status     |
| ------------------------ | --------------------------------------- | ---------- |
| `useUser()` (line 15-20) | `(userId) => `/api/v2/users/${userId}`` | ✅ CORRECT |

**Analysis**: Uses a function callback with a relative path. No `BASE_URL` inline. The path starts with `/api/v2/users/` which will have BASE_URL properly prepended by `fetchDittoAPIOrThrow`.

---

### 2. src/hooks/useSubscriptionTiers.tsx

| Callsite                             | URL Pattern               | Status     |
| ------------------------------------ | ------------------------- | ---------- |
| `useSubscriptionTiers()` (line 4-10) | `"/api/v2/subscriptions"` | ✅ CORRECT |

**Analysis**: Uses a string literal relative path. No `BASE_URL` inline. The path starts with `/` which will have BASE_URL properly prepended. Also correctly uses `requiresAuth: false` for this public endpoint.

---

### 3. src/hooks/useMemoryCount.tsx

| Callsite                        | URL Pattern                                                | Status     |
| ------------------------------- | ---------------------------------------------------------- | ---------- |
| `useMemoryCount()` (line 25-32) | `(userId) => `/api/v2/users/${userId}/conversation-count`` | ✅ CORRECT |

**Analysis**: Uses a function callback with a relative path. No `BASE_URL` inline. The path starts with `/api/v2/users/` which will have BASE_URL properly prepended by `fetchDittoAPIOrThrow`.

---

## Summary

| File                     | Callsites | Correct | Bugs  |
| ------------------------ | --------- | ------- | ----- |
| useUser.tsx              | 1         | 1       | 0     |
| useSubscriptionTiers.tsx | 1         | 1       | 0     |
| useMemoryCount.tsx       | 1         | 1       | 0     |
| **TOTAL**                | **3**     | **3**   | **0** |

## Conclusion

All three audited hooks correctly use relative URL paths without inline `BASE_URL` references. The URL patterns follow the expected convention:

- Function callbacks for authenticated endpoints that need `userId`
- String literals for public endpoints
- All paths start with `/` as required for proper BASE_URL prepending
