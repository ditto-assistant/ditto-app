# Memories API Simplification: Server-Side Embedding Integration

**Author**: Peyton-Spencer\
**Date**: 2025-11-30\
**Topics Covered**: API simplification, embedding optimization, code cleanup

---

## Table of Contents

- [Overview](#overview)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

This work simplified the memories API integration by leveraging existing server-side embedding capabilities. Previously, the frontend was making separate API calls to embed text before querying memories. We discovered that the backend `GetMemoriesV2` endpoint already supported a `query` parameter that triggers server-side embedding automatically. By updating the frontend to use this parameter directly, we eliminated the need for client-side embedding calls, reduced API round trips, and removed unused code.

**Impact**: Reduced API calls from 2 to 1 per memory search operation, simplified codebase by removing `embed.ts` module, and improved maintainability by consolidating embedding logic on the backend.

[back to top](#table-of-contents)

---

## Key Accomplishments

- ✅ Discovered and leveraged existing server-side embedding capability in `GetMemoriesV2` endpoint
- ✅ Added `query` parameter support to `ParamsLongTermMemoriesV2` TypeScript interface
- ✅ Simplified memory search code in `MemoriesDashboardOverlay.tsx` (2 locations)
- ✅ Updated `useMemoryNetwork.tsx` hook to use simplified API
- ✅ Removed unnecessary function overloads from `getMemories()` (removed `text/plain` support)
- ✅ Deleted unused `embed.ts` API client module
- ✅ Reduced API round trips from 2 to 1 per memory search operation

[back to top](#table-of-contents)

---

## Technical Changes

### Frontend API Client Updates

**File**: [`ditto-app/src/api/getMemories.ts`](../../src/api/getMemories.ts)

1. **Added `query` parameter** to `ParamsLongTermMemoriesV2` interface:

   ```typescript
   query?: string // Backend will embed this for you if vector is not provided
   ```

2. **Simplified function signature**: Removed function overloads for `text/plain` accept type since only `application/json` is used:
   - Before: Three overloaded signatures with `accept: "application/json" | "text/plain"`
   - After: Single function signature without accept parameter (hardcoded to `"application/json"`)

3. **Removed conditional response handling**: No longer needs to check `accept` parameter and handle different response types

### Component Updates

**File**: [`ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx`](../../src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx)

1. **Removed `embed` import**: No longer importing from `@/api/embed`

2. **Fallback search simplification** (lines ~214-225):
   - Before: Called `embed()` with prompt, then passed resulting vector to `getMemories()`
   - After: Passes `query` parameter directly to `getMemories()`

3. **Search query simplification** (lines ~329-339):
   - Before: Called `embed()` with search term, then passed resulting vector to `getMemories()`
   - After: Passes `query` parameter directly to `getMemories()`

**File**: [`ditto-app/src/hooks/useMemoryNetwork.tsx`](../../src/hooks/useMemoryNetwork.tsx)

1. **Updated `getMemories()` call**: Removed second `"application/json"` argument since it's now implicit

### Code Removal

**File**: [`ditto-app/src/api/embed.ts`](../../src/api/embed.ts) - **DELETED**

- Entire module removed as it's no longer needed
- Backend handles embedding server-side when `query` parameter is provided

[back to top](#table-of-contents)

---

## Code References

### Modified Files

- Frontend API: [`ditto-app/src/api/getMemories.ts`](../../src/api/getMemories.ts) - Added `query` parameter support, simplified function signature
- Frontend Component: [`ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx`](../../src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx) - Removed client-side embedding calls
- Frontend Hook: [`ditto-app/src/hooks/useMemoryNetwork.tsx`](../../src/hooks/useMemoryNetwork.tsx) - Updated to use simplified API

### Deleted Files

- Frontend API: [`ditto-app/src/api/embed.ts`](../../src/api/embed.ts) - Removed unused embedding client module

### Backend Reference (No Changes Required)

- Backend API: [`backend/pkg/api/v2/user-conversations.go`](../../../backend/pkg/api/v2/user-conversations.go) - Already supported `query` parameter (lines 30-41)

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Discovering Existing Backend Capability

**Problem**: The frontend was making separate embedding API calls before querying memories, unaware that the backend already supported text-based queries.

**Solution**: Investigated the backend `GetMemoriesV2` handler and discovered it already had logic to handle `req.LongTerm.Query` parameter and create embeddings server-side when `vector` is not provided. This capability was already implemented but not being used by the frontend.

**Key Insight**: The backend code at lines 30-41 in `user-conversations.go` shows:

```go
if req.LongTerm != nil && req.LongTerm.Query != "" && len(req.LongTerm.Vector) == 0 {
    // Creates embedding server-side automatically
}
```

### Challenge 2: Type Safety and API Consistency

**Problem**: Needed to ensure TypeScript types matched backend expectations and maintain API consistency.

**Solution**: Added `query?: string` to the `ParamsLongTermMemoriesV2` interface with a clear comment explaining that the backend handles embedding when `vector` is not provided. This maintains backward compatibility (existing code using `vector` still works) while enabling the new simplified flow.

[back to top](#table-of-contents)

---

## Decisions Made

1. **Removed `text/plain` Accept Type Support**: After verifying all call sites only use `"application/json"`, removed the function overloads and conditional response handling. This simplifies the API and reduces maintenance burden.

2. **Kept `vector` Parameter**: Maintained backward compatibility by keeping the `vector` parameter option. Code that already embeds client-side can continue to work, but new code should prefer using `query`.

3. **Deleted `embed.ts` Module**: Since no other parts of the codebase use client-side embedding (verified via grep), removed the entire module to reduce codebase complexity.

4. **Server-Side Embedding Preference**: Decided to leverage backend embedding capabilities rather than maintaining client-side embedding logic. This centralizes embedding logic, reduces API calls, and ensures consistent embedding model usage.

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Code Search Verification**: Used grep to verify no other files import or use `embed.ts`
  - Result: No other usages found ✅

- **Type Safety Check**: Verified TypeScript types compile correctly with new `query` parameter
  - Result: All types valid ✅

- **API Call Pattern Verification**: Checked all `getMemories()` call sites to ensure they use `"application/json"`
  - Result: All 3 call sites verified ✅

### Iteration Cycles

| Iteration | Focus                       | Changes                                            | Result                              |
| --------- | --------------------------- | -------------------------------------------------- | ----------------------------------- |
| 1         | Discover backend capability | Investigated backend code, found `query` support   | Identified optimization opportunity |
| 2         | Frontend simplification     | Added `query` param, removed `embed()` calls       | Reduced API calls                   |
| 3         | Code cleanup                | Removed `text/plain` overloads, deleted `embed.ts` | Simplified codebase                 |

### Testing Coverage

- **Files Modified**: 3 files updated, 1 file deleted
- **Call Sites Updated**: 3 locations (2 in `MemoriesDashboardOverlay.tsx`, 1 in `useMemoryNetwork.tsx`)
- **Breaking Changes**: None - all changes are backward compatible
- **Manual Testing Needed**: Verify memory search functionality works correctly with `query` parameter in UI

[back to top](#table-of-contents)

---

## Next Steps

1. **Manual Testing**: Test memory search functionality in the Memories Dashboard to ensure:
   - Fallback search with top subjects prompt works correctly
   - User-initiated search queries work correctly
   - Memory network expansion works correctly

2. **Consider Migration**: If there are any other parts of the codebase that use client-side embedding for memories, consider migrating them to use the `query` parameter pattern.

3. **Documentation**: Update any API documentation or developer guides to recommend using `query` parameter instead of client-side embedding for memory searches.

4. **Performance Monitoring**: Monitor API response times to confirm the reduction in round trips improves perceived performance.

5. **Backend Verification**: Confirm that server-side embedding uses the same model (`text-embedding-005`) that was previously used client-side to ensure consistent results.

[back to top](#table-of-contents)
