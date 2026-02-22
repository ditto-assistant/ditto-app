# IndexedDB Query Persistence Fix

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: IndexedDB, TanStack Query persistence, error handling, graceful degradation

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Dependencies & Breaking Changes](#dependencies--breaking-changes)
- [Next Steps](#next-steps)

---

## Executive Summary

Fixed critical IndexedDB persistence issues in the Solid Query cache system that were causing console spam and potential app instability. The original implementation used `idb-keyval` which shared a default database with other apps/extensions, leading to corruption and "Internal error opening backing store" errors. Replaced with a native IndexedDB implementation using TanStack's official `@tanstack/query-async-storage-persister` with graceful degradation when IndexedDB is unavailable (e.g., blocked by ad blockers).

[back to top](#table-of-contents)

---

## Key Accomplishments

- Replaced `idb-keyval` dependency with native IndexedDB implementation
- Added official TanStack `@tanstack/query-async-storage-persister` for built-in throttling
- Implemented availability check that detects IndexedDB blocking (common with ad blockers)
- Added graceful degradation - app works without persistence when IndexedDB unavailable
- Eliminated console spam - single warning message instead of repeated errors
- Created isolated database (`ditto-query-cache`) to avoid conflicts with other apps/extensions

[back to top](#table-of-contents)

---

## Technical Changes

### IndexedDB Storage Adapter

Created a native IndexedDB storage adapter implementing the AsyncStorage interface:

- `getItem(key)` - Retrieves cached query data
- `setItem(key, value)` - Stores query cache
- `removeItem(key)` - Clears cached data

### Availability Detection

Added `checkIndexedDBAvailable()` function that:

1. Checks if `indexedDB` global exists
2. Attempts to open a test database (`__idb_test__`)
3. Cleans up test database on success
4. Sets `dbUnavailable` flag on failure to prevent retries

### Graceful Degradation

All storage operations now check `dbUnavailable` flag and return early:

```typescript
if (dbUnavailable) return null // getItem
if (dbUnavailable) return // setItem, removeItem
```

### Database Configuration

```typescript
const DB_NAME = "ditto-query-cache"
const STORE_NAME = "query-cache"
const DB_VERSION = 1
```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`ditto-app/src/lib/queryClient.ts`](../../ditto-app/src/lib/queryClient.ts) - Complete rewrite of query persistence

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Console Spam from IndexedDB Errors

**Problem**: The app was logging hundreds of "Failed to persist query client to IndexedDB" errors when IndexedDB was unavailable or corrupted.

**Solution**:

- Added availability check that runs once on first access
- Set `dbUnavailable` flag to prevent repeated failed attempts
- Single warning message with helpful instructions

### Challenge 2: Database Corruption/Conflicts

**Problem**: `idb-keyval` uses a shared default database (`keyval-store`) which can conflict with other apps or extensions using the same library.

**Solution**: Created dedicated IndexedDB database (`ditto-query-cache`) with its own object store to isolate our data.

### Challenge 3: Ad Blocker Blocking IndexedDB

**Problem**: Privacy-focused ad blockers (like AdBlock) can block IndexedDB entirely to prevent tracking, causing "Internal error opening backing store" errors.

**Solution**: Implemented graceful degradation - detect blocking via test database open, disable persistence silently, app continues working normally.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                      | Rationale                                                         |
| --------------------------------------------- | ----------------------------------------------------------------- |
| Use native IndexedDB instead of `idb-keyval`  | Avoid shared database conflicts, more control over error handling |
| Use `@tanstack/query-async-storage-persister` | Official TanStack persister with built-in 1-second throttling     |
| No localStorage fallback                      | Not worth the complexity; graceful no-op is sufficient            |
| Single warning message                        | Inform developers without spamming console                        |
| Test database for availability check          | More reliable than just checking if `indexedDB` exists            |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Ad Blocker Testing**: Verified graceful degradation with AdBlock enabled
  - Result: Single warning logged, app continues working ✅
- **Clean Browser Testing**: Verified IndexedDB works when not blocked
  - Result: Database created successfully ✅

### Iteration Cycles

| Iteration | Focus                       | Changes                                         | Result               |
| --------- | --------------------------- | ----------------------------------------------- | -------------------- |
| 1         | Fix idb-keyval conflicts    | Added `createStore()` with custom database      | Still had issues     |
| 2         | Replace idb-keyval entirely | Native IndexedDB + official persister           | Console spam reduced |
| 3         | Handle blocked IndexedDB    | Added availability check + graceful degradation | Working correctly    |

[back to top](#table-of-contents)

---

## Dependencies & Breaking Changes

### Dependencies Added

- `@tanstack/query-async-storage-persister` - v5.90.18 - Official TanStack persister with throttling

### Dependencies Removed

- `idb-keyval` - v6.2.2 - Replaced with native IndexedDB to avoid shared database conflicts
- `@tanstack/query-sync-storage-persister` - Removed (was briefly added then replaced with async version)

### Breaking Changes

- None for end users
- Existing cached data in old `keyval-store` database will not be migrated (users start fresh)

[back to top](#table-of-contents)

---

## Next Steps

- Monitor for any additional IndexedDB-related issues in production
- Consider adding telemetry to track how often IndexedDB is unavailable
- Document known extensions that block IndexedDB for troubleshooting

[back to top](#table-of-contents)
