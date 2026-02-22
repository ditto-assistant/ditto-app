# Cache's Persistence & Warm Cache Audit Report

**Auditor**: Cache
**Specialty**: Warm Cache & Persistence Strategy
**Date**: 2025-01-15
**Scope**: IndexedDB, service worker, TanStack Query persistence

---

## Executive Summary

The caching infrastructure is well-designed with thoughtful IndexedDB persistence, service worker configuration, and query client setup. However, I found **critical staleTime/gcTime misalignments** that will cause cache misses on warm page loads, and a **potential cache size explosion** from infinite query persistence. The CACHE_BUSTER mechanism is excellent, but several queries override defaults without considering persistence impact.

**Status**: Issues Found

---

## Findings

### Critical

#### 1. staleTime/gcTime Misalignment Causing Cache Invalidation on Warm Loads

**Location**: Multiple hooks override `staleTime` without matching `gcTime`

The global default is:

```typescript
// src/lib/queryClient.ts:164-165
staleTime: ONE_HOUR_MS,
gcTime: ONE_HOUR_MS,
```

And the persister maxAge is:

```typescript
// src/lib/queryClient.ts:187
maxAge: ONE_HOUR_MS,
```

However, several queries set **longer staleTime than the global gcTime** without setting a matching gcTime:

| Hook                        | staleTime    | gcTime (inherited)      | Issue                           |
| --------------------------- | ------------ | ----------------------- | ------------------------------- |
| `useUser`                   | 10 min       | 1 hour (default)        | OK - shorter                    |
| `useTermsOfService`         | **24 hours** | 1 hour (default)        | MISMATCH - will GC before stale |
| `useToken`                  | **50 min**   | 1 hour (default)        | OK - shorter                    |
| `useConversationHistory`    | 5 min        | 1 hour (default)        | OK - shorter                    |
| `useMemoryCount`            | 5 sec        | 1 hour (default)        | OK - much shorter               |
| `usePersonalityAssessments` | 24 hours     | **24 hours (explicit)** | OK - aligned                    |
| `useSubjectGraph`           | 10 min       | **10 min (explicit)**   | OK - aligned                    |

**Impact**: `useTermsOfService` data will be garbage collected from memory after 1 hour, but the staleTime says "consider fresh for 24 hours". On a warm load > 1 hour later, the data must be re-fetched from IndexedDB persistence (or network if persistence expired).

```typescript
// src/hooks/useTermsOfService.ts:42
staleTime: 24 * 60 * 60 * 1000, // 24 hours - TOS documents are immutable
// Missing: gcTime: 24 * 60 * 60 * 1000
```

**Evidence**: The TOS modal will ALWAYS fetch from persistence (or network) on warm loads after 1 hour, even though the data is immutable and should survive in memory.

---

#### 2. Infinite Query Cache Persistence Growing Unbounded

**Location**: `src/hooks/useConversationHistory.tsx:105-137`

Conversation history uses `useInfiniteQuery` with persistence, but there is no bound on how many pages are persisted:

```typescript
const query = useInfiniteQuery<ConversationResponse>(() => ({
  queryKey: conversationKeys.list(user()?.uid ?? ""),
  queryFn: async ({ pageParam }) => {
    // ... fetches 5 items per page
  },
  staleTime: 5 * 60 * 1000, // 5 minutes
  // NO gcTime override - uses default 1 hour
  // NO maxPages limit!
}))
```

**Impact**: Users who scroll through many conversations will persist ALL pages to IndexedDB. Over time, this can grow to megabytes of cached conversation data, slowing down:

1. Initial IndexedDB read on warm loads
2. Serialization/deserialization overhead
3. IndexedDB storage quota pressure

**Evidence**: Conversation responses include full message content (`input`, `output` arrays with text, tool calls, images). 100 pages = 500 conversations with full content = potentially 10-50MB of IndexedDB data.

---

### High

#### 3. Prefetch Queries Missing gcTime Alignment

**Location**: `src/lib/prefetchQueries.ts`

Strategic prefetches are excellent for warming cache, but they set `staleTime` without `gcTime`:

```typescript
// src/lib/prefetchQueries.ts:37
staleTime: TEN_MINUTES_MS,
// Missing gcTime - inherits 1 hour default

// src/lib/prefetchQueries.ts:66
staleTime: TWENTY_FOUR_HOURS_MS,
// Missing gcTime - will GC after 1 hour but staleTime says 24h
```

**Impact**: Prefetched personality assessments will be garbage collected before considered stale, causing cache misses on modals opened > 1 hour after login.

---

#### 4. IndexedDB Contention with Firebase Auth Properly Mitigated (Positive)

**Location**: `src/App.tsx:42-52`

The code properly defers service worker registration to avoid IndexedDB contention:

```typescript
// Defer service worker registration to avoid blocking Firebase auth
// Firebase uses IndexedDB for auth persistence, and competing IndexedDB access
// from service worker registration can delay auth resolution by 20+ seconds
if (typeof window !== "undefined") {
  const deferInit = window.requestIdleCallback || ((cb) => setTimeout(cb, 1000))
  deferInit(() => {
    initUpdateService()
  })
}
```

However, the query persistence **also** uses IndexedDB (`ditto-query-cache` store). This creates a potential race:

1. Firebase auth initializes first (blocking)
2. Query persistence attempts to restore from IndexedDB
3. Prefetch queries start writing to IndexedDB

The `createAsyncStoragePersister` has built-in 1-second throttling, but initial restoration still competes with Firebase.

---

### Medium

#### 5. Service Worker Runtime Caching Strategy Optimal

**Location**: `vite.config.ts:91-149`

The Workbox configuration is well-designed:

```typescript
runtimeCaching: [
  {
    urlPattern: /^https:\/\/fonts\.googleapis\.com/,
    handler: "StaleWhileRevalidate", // Fast with background update
    // ...
  },
  {
    urlPattern: ({ request }) => request.destination === "script",
    handler: "StaleWhileRevalidate", // JS assets get instant warm loads
    // ...
  },
  {
    urlPattern: ({ request }) => request.destination === "image",
    handler: "CacheFirst", // Images fully cached
    // ...
  },
]
```

**Observation**: Images use `CacheFirst` (optimal for immutability), while scripts use `StaleWhileRevalidate` (optimal for warm loads with background updates).

---

#### 6. Query Client Connection Caching Missing for Database Handle

**Location**: `src/lib/queryClient.ts:39-76`

The IndexedDB connection is cached via `dbPromise`, but there is no connection pooling or keep-alive:

```typescript
async function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) {
    return dbPromise // Reuses existing promise
  }
  // ... creates new connection
  db.onclose = () => {
    dbPromise = null // Clears cache on close
  }
}
```

**Issue**: If the database connection closes (browser may close idle connections), the next operation must re-open. This is correctly handled, but there is no `keepAlive` ping to prevent closure.

---

### Low

#### 7. CACHE_BUSTER Strategy Well-Implemented

**Location**: `src/lib/queryClient.ts:7`

```typescript
const CACHE_BUSTER = "v1" // Increment to invalidate all caches on deploy
```

And applied correctly:

```typescript
// src/lib/queryClient.ts:188
buster: CACHE_BUSTER,
```

This will properly invalidate all persisted queries when the version bumps.

---

#### 8. Memory Count Query Has Very Short staleTime

**Location**: `src/hooks/useMemoryCount.tsx:41`

```typescript
staleTime: 5 * 1000, // 5 seconds (persisted to IndexedDB)
```

With global `gcTime` of 1 hour, this query will:

1. Persist to IndexedDB
2. On warm load, restore from IndexedDB
3. Immediately consider stale and refetch

**Impact**: Memory count will ALWAYS refetch on warm loads, negating persistence benefit. However, the query is fast and the data does change, so this may be intentional.

---

### Info

#### 9. Conversation Query Progressive Reveal Pattern

**Location**: `src/hooks/useConversationHistory.tsx:139-177`

Excellent pattern for warm cache UX:

```typescript
// Progressive reveal: track how many pages to display (start with 1 = newest page only)
const [visiblePageCount, setVisiblePageCount] = createSignal(1)

// Smart "load more" that reveals cached pages first, then fetches from server
const loadMore = () => {
  if (checkHasUnrevealedPages()) {
    setVisiblePageCount((prev) => prev + 1) // Instant from cache
  } else if (query.hasNextPage) {
    // Fetch from server
  }
}
```

Users get instant "load more" from cached pages before hitting network. This is excellent warm cache UX.

---

## Positive Observations

- Excellent CACHE_BUSTER mechanism for deployment invalidation
- Well-structured IndexedDB storage with graceful degradation when unavailable
- Smart deferral of service worker registration to avoid Firebase auth contention
- Progressive reveal pattern for conversation history leverages cache effectively
- Personality assessments correctly align staleTime with gcTime (24 hours each)
- Subject graph correctly aligns staleTime with gcTime (10 minutes each)
- Service worker runtime caching uses appropriate strategies per resource type

---

## Recommendations

1. [ ] **CRITICAL**: Add `gcTime` to `useTermsOfService` matching `staleTime` (24 hours)

   ```typescript
   staleTime: 24 * 60 * 60 * 1000,
   gcTime: 24 * 60 * 60 * 1000, // ADD THIS
   ```

2. [ ] **CRITICAL**: Add `maxPages` limit to conversation infinite query to bound cache size

   ```typescript
   useInfiniteQuery(() => ({
     // ... existing config
     maxPages: 10, // ADD THIS - keeps last 50 conversations in cache
   }))
   ```

3. [ ] **HIGH**: Update prefetch personality query to include gcTime

   ```typescript
   // src/lib/prefetchQueries.ts
   queryClient.prefetchQuery({
     queryKey: personalityKeys.assessments(uid),
     queryFn: fetchAssessmentsFromAPI,
     staleTime: TWENTY_FOUR_HOURS_MS,
     gcTime: TWENTY_FOUR_HOURS_MS, // ADD THIS
   })
   ```

4. [ ] **MEDIUM**: Consider IndexedDB cleanup on logout to prevent cache bloat

   ```typescript
   const signOut = async () => {
     await auth.signOut()
     queryClient.clear() // Clears in-memory
     // Add: Clear IndexedDB persistence for logged-out user
   }
   ```

5. [ ] **LOW**: Increase `useMemoryCount` staleTime if immediate freshness not required

   ```typescript
   staleTime: 60 * 1000, // 1 minute instead of 5 seconds
   ```

6. [ ] **INFO**: Document cache configuration requirements in CLAUDE.md for future query additions

---

_Report by Cache - "A cache miss is a crime against UX."_

Every millisecond of cache miss is a user's patience evaporating. Fix those staleTime/gcTime misalignments and your warm loads will be buttery smooth. Trust me, I've seen too many apps re-fetch data that was sitting right there in IndexedDB, just waiting to be loved.
