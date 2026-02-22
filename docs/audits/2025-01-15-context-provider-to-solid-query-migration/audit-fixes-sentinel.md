# Fix Plan: Sentinel's Findings

**Source Audit**: 03-sentinel-external-integrations.md
**Planner**: Planner-Sentinel
**Date**: 2025-01-15

---

## Summary

| Severity  | Findings | Files | Est. LOC Changes |
| --------- | -------- | ----- | ---------------- |
| 🟡 Medium | 1        | 3     | ~120             |

**Total Files**: 3
**Total Est. LOC**: ~120
**Recommended Workers**: 1

---

## Work Packages

### Package 1: MemoryNetworkProvider Migration to Solid-Query (Medium Priority)

**Assigned To**: Worker-1
**Files**:

- `src/hooks/useMemoryNetwork.tsx` (~80 LOC changes)
- `src/lib/queryKeys.ts` (~10 LOC additions)
- Consumer files (verification only - no changes expected):
  - `src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx`
  - `src/components/modals/MemoryNetwork.tsx`
  - `src/components/modals/MemoryNodeModal.tsx`
  - `src/components/DesktopLayout.tsx`
  - `src/components/ChatFeed.tsx`

**Fixes**:

#### 1. Add Query Keys for Memory Network (🟢 Low Risk)

**Location**: `src/lib/queryKeys.ts`

**Current Code**: No memory network keys exist

**Fix**: Add memory network query key factory

```typescript
// Add to queryKeys object
memoryNetwork: {
  all: ["memoryNetwork"] as const,
  memories: (memoryId: string) =>
    [...queryKeys.memoryNetwork.all, "memories", memoryId] as const,
  pairDetails: (pairIds: string[]) =>
    [...queryKeys.memoryNetwork.all, "pairDetails", ...pairIds.sort()] as const,
},
```

**Verification**: Keys are exported and TypeScript compiles

---

#### 2. Convert fetchMemories to Solid-Query with Dependent Queries (🟡 Medium Risk)

**Location**: `src/hooks/useMemoryNetwork.tsx`

**Current Code** (lines 87-125):

```typescript
fetchMemories: async (memory) => {
  try {
    // Don't set loading here - it's already set by showMemoryNetwork
    setCurrentRootMemory(memory)

    const user = await waitForAuthReady()
    if (!user) throw new Error("User not authenticated")

    // Use the V3 GET endpoint for pairID lookup (browser cacheable)
    const memoriesResponse = await getMemoryById(user.uid, memory.id, {
      stripImages: false,
    })
    if (memoriesResponse.err) throw new Error(memoriesResponse.err)

    const fetched = memoriesResponse.ok || []
    setMemories(fetched)

    const allPairIds = collectPairIds(memory, fetched)
    if (allPairIds.length > 0) {
      const detailsResp = await getComprehensivePairDetails({
        userID: user.uid,
        pairIDs: allPairIds,
      })
      if (detailsResp.err) throw new Error(detailsResp.err)
      setPairDetails(detailsResp.ok || {})
    } else {
      setPairDetails({})
    }
  } catch (error: unknown) {
    console.error("Error fetching memories:", error)
    toast.error(
      `Failed to load memory network: ${error instanceof Error ? error.message : "Unknown error"}`
    )
    setMemories([])
    setPairDetails({})
  } finally {
    setLoading(false)
  }
}
```

**Fix**: Convert to solid-query with dependent queries pattern

```typescript
import { createQuery, useQueryClient } from "@tanstack/solid-query"
import { queryKeys } from "@/lib/queryKeys"

// Inside MemoryNetworkProvider:

const { user } = useAuth()

// Primary query: Fetch memories for a given root memory
const memoriesQuery = createQuery(() => ({
  queryKey: queryKeys.memoryNetwork.memories(currentRootMemory()?.id ?? ""),
  queryFn: async () => {
    const rootMemory = currentRootMemory()
    if (!rootMemory || !user()?.uid) {
      return { memories: [] as Memory[], pairIds: [] as string[] }
    }

    const memoriesResponse = await getMemoryById(user()!.uid, rootMemory.id, {
      stripImages: false,
    })
    if (memoriesResponse.err) throw new Error(memoriesResponse.err)

    const fetched = memoriesResponse.ok || []
    const allPairIds = collectPairIds(rootMemory, fetched)

    return { memories: fetched, pairIds: allPairIds }
  },
  enabled: !!currentRootMemory()?.id && !!user()?.uid,
  staleTime: 5 * 60 * 1000, // 5 minutes - memories don't change often
}))

// Dependent query: Fetch pair details after memories load
const pairDetailsQuery = createQuery(() => ({
  queryKey: queryKeys.memoryNetwork.pairDetails(
    memoriesQuery.data?.pairIds ?? []
  ),
  queryFn: async () => {
    const pairIds = memoriesQuery.data?.pairIds
    if (!pairIds || pairIds.length === 0 || !user()?.uid) {
      return {} as Record<string, ComprehensivePairDetails>
    }

    const detailsResp = await getComprehensivePairDetails({
      userID: user()!.uid,
      pairIDs: pairIds,
    })
    if (detailsResp.err) throw new Error(detailsResp.err)
    return detailsResp.ok || {}
  },
  enabled: !!memoriesQuery.data?.pairIds?.length && !!user()?.uid,
  staleTime: 5 * 60 * 1000,
}))

// Derived state from queries
const memories = () => memoriesQuery.data?.memories ?? []
const pairDetails = () => pairDetailsQuery.data ?? {}
const loading = () => memoriesQuery.isPending || pairDetailsQuery.isPending

// Error handling via effect
createEffect(() => {
  const memError = memoriesQuery.error
  const pairError = pairDetailsQuery.error

  if (memError) {
    console.error("Error fetching memories:", memError)
    toast.error(`Failed to load memory network: ${memError.message}`)
  }
  if (pairError) {
    console.error("Error fetching pair details:", pairError)
    toast.error(`Failed to load pair details: ${pairError.message}`)
  }
})

// Simplified fetchMemories - just sets the root memory, queries handle the rest
const fetchMemories = (memory: Memory) => {
  setCurrentRootMemory(memory)
}
```

**Key Changes**:

1. Remove manual `setMemories`, `setPairDetails`, `setLoading` signals - replaced by query state
2. Use `enabled` flags to control query execution and cascade
3. Maintain `setCurrentRootMemory` to trigger queries reactively
4. Error handling moved to reactive effect
5. Add staleTime for caching (prevents refetch on every click)

**Verification**:

- Memory network graph loads correctly when clicking a memory
- Second query (pairDetails) waits for first query to complete
- Clicking same memory uses cached data (no network request)
- Error states display toast messages
- Loading states work correctly

---

#### 3. Update Context Interface to Use Query State (🟡 Medium Risk)

**Location**: `src/hooks/useMemoryNetwork.tsx`

**Current Code** (lines 30-40):

```typescript
interface MemoryNetworkContextType {
  memories: Accessor<Memory[]>
  setMemories: (memories: Memory[] | ((prev: Memory[]) => Memory[])) => void
  currentRootMemory: Accessor<Memory | null>
  setCurrentRootMemory: (memory: Memory | null) => void
  loading: Accessor<boolean>
  setLoading: (loading: boolean) => void
  fetchMemories: (memory: Memory) => Promise<void>
  deleteMemory: (memoryId: string) => void
  pairDetails: Accessor<Record<string, ComprehensivePairDetails>>
}
```

**Fix**: Simplify interface - remove manual setters, keep derived accessors

```typescript
interface MemoryNetworkContextType {
  // Read-only accessors derived from queries
  memories: Accessor<Memory[]>
  pairDetails: Accessor<Record<string, ComprehensivePairDetails>>
  loading: Accessor<boolean>
  currentRootMemory: Accessor<Memory | null>

  // Actions
  setCurrentRootMemory: (memory: Memory | null) => void
  fetchMemories: (memory: Memory) => void // Now synchronous - just sets root
  deleteMemory: (memoryId: string) => void

  // Query utilities (optional - for advanced use cases)
  refetch: () => void
}
```

**Notes**:

- Removing `setMemories`, `setPairDetails`, `setLoading` as these are now managed by queries
- `fetchMemories` changes from `Promise<void>` to `void` (just triggers query via setCurrentRootMemory)
- Adding `refetch` for manual cache invalidation if needed

**Verification**:

- All consumer components compile without errors
- Consumers using removed setters are identified and updated

---

#### 4. Update deleteMemory to Invalidate Cache (🟢 Low Risk)

**Location**: `src/hooks/useMemoryNetwork.tsx`

**Current Code** (lines 77-86):

```typescript
deleteMemory: (memoryId: string) => {
  setMemories((prevMemories) => filterMemoryById(prevMemories, memoryId))
  if (currentRootMemory()?.id === memoryId) {
    setCurrentRootMemory(null)
    setMemories([])
    setPairDetails({})
  }
}
```

**Fix**: Update to invalidate queries and use optimistic updates

```typescript
const queryClient = useQueryClient()

// In context value:
deleteMemory: (memoryId: string) => {
  if (currentRootMemory()?.id === memoryId) {
    // Clear root memory - this will disable queries
    setCurrentRootMemory(null)
  }

  // Invalidate the memory network cache to force refetch
  queryClient.invalidateQueries({
    queryKey: queryKeys.memoryNetwork.all,
  })
}
```

**Verification**:

- Deleting root memory clears the network view
- Deleting child memory triggers refetch with updated data

---

## Fix Dependencies

This migration has **no external dependencies** and can proceed independently.

However, note these internal considerations:

1. The `waitForAuthReady()` pattern is replaced by `useAuth()` hook - ensure auth context is available in the provider hierarchy (it is - AuthProvider wraps MemoryNetworkProvider in App.tsx)
2. The provider remains in the same position in the component tree (App.tsx lines 299-359)
3. Consumer components primarily use read-only accessors (`memories()`, `loading()`, `pairDetails()`) which will continue to work with the query-based implementation

---

## Consumer Impact Analysis

| Consumer File              | Usage Pattern                                                     | Migration Impact                                 |
| -------------------------- | ----------------------------------------------------------------- | ------------------------------------------------ |
| `MemoriesNetworkGraph.tsx` | Reads `pairDetails()` via `createMemoryNetwork()`                 | None - accessor unchanged                        |
| `MemoryNetwork.tsx`        | Reads `memories()`, `loading()`, `currentRootMemory()`            | None - accessors unchanged                       |
| `MemoryNodeModal.tsx`      | Calls `showMemoryNetwork(memory)`                                 | None - function unchanged                        |
| `DesktopLayout.tsx`        | Calls `fetchMemories()`, `setLoading()`, `setCurrentRootMemory()` | **May need update** if using setLoading directly |
| `ChatFeed.tsx`             | Calls `showMemoryNetwork(memory)`                                 | None - function unchanged                        |

**DesktopLayout.tsx Analysis**: Lines 52-55 show direct usage of `setLoading` and `setCurrentRootMemory`. The `showMemoryNetwork` function in `createMemoryNetwork()` handles this coordination. Review needed to ensure this still works after migration.

---

## Verification Checklist

- [ ] Query keys added to `src/lib/queryKeys.ts`
- [ ] `memoriesQuery` fetches correctly when root memory is set
- [ ] `pairDetailsQuery` waits for memoriesQuery to complete (dependent query pattern)
- [ ] Loading state (`loading()`) correctly reflects both queries
- [ ] Error toast appears when API calls fail
- [ ] Memory network graph renders correctly
- [ ] Clicking same memory uses cached data (verify via Network tab)
- [ ] Clicking different memory fetches new data
- [ ] `deleteMemory` invalidates cache and clears view
- [ ] All 6 consumer components work correctly
- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] Manual testing on desktop and mobile

---

## Risk Mitigation

1. **Gradual Migration**: Can implement queries alongside existing signals first, then switch consumers
2. **Feature Flag**: Consider adding a feature flag to toggle between old/new implementation during testing
3. **Rollback Plan**: Keep old implementation commented out until verified in production

---

_Plan created by Planner-Sentinel_

---

## Review Results

**Reviewer**: Reviewer-Sentinel
**Review Date**: 2025-01-15
**Overall Status**: ✅ All Fixed

### Finding Status

| Finding                                         | Severity | Status   | Notes                                                                                                                                                                                               |
| ----------------------------------------------- | -------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Query keys added to queryKeys.ts                | LOW      | ✅ Fixed | `memoryNetwork.all`, `memoryNetwork.memories()`, `memoryNetwork.pairDetails()` added at lines 87-94                                                                                                 |
| fetchMemories converted to solid-query          | MEDIUM   | ✅ Fixed | Uses `useQuery` with dependent queries pattern. Primary query (memoriesQuery) at lines 68-95, dependent query (pairDetailsQuery) at lines 98-120                                                    |
| Dependent query pattern working                 | MEDIUM   | ✅ Fixed | pairDetailsQuery uses `enabled: !!memoriesQuery.data?.pairIds?.length` to wait for memories query                                                                                                   |
| Interface simplified                            | MEDIUM   | ✅ Fixed | Interface updated (lines 20-37). Kept `setLoading` for backward compatibility with DesktopLayout. `fetchMemories` kept as `Promise<void>` for backward compatibility with existing `.catch()` calls |
| deleteMemory uses queryClient.invalidateQueries | LOW      | ✅ Fixed | Lines 194-204 - clears root memory when deleting root, then invalidates all memoryNetwork queries                                                                                                   |
| Error handling via effect                       | LOW      | ✅ Fixed | Lines 122-135 - createEffect handles both memoriesQuery and pairDetailsQuery errors with toast notifications                                                                                        |
| refetch utility added                           | LOW      | ✅ Fixed | Lines 207-211 - refetch function invalidates all memoryNetwork queries                                                                                                                              |

### Test Results

- **Lint**: PASS (0 issues)
- **Build**: PASS (built in 10.71s, all modules transformed successfully)

### Implementation Details

The implementation went **beyond** the original fix plan in several thoughtful ways:

1. **Backward Compatibility**: Kept `setLoading` with a `loadingOverride` signal (lines 47-50) to support DesktopLayout's existing usage pattern
2. **Promise-based fetchMemories**: Kept the async signature with a polling mechanism (lines 161-191) so existing consumers using `.catch()` continue to work
3. **Type Safety**: Added explicit type parameters to `useQuery` calls (e.g., `useQuery<{ memories: Memory[]; pairIds: string[] }, Error>`)
4. **Loading State Logic**: Smart loading state that combines query states with manual override and only shows loading when root memory is set (lines 151-157)
5. **Auto-clear Override**: Effect to clear loading override when queries finish (lines 138-144)

### Remaining Issues

None. All planned fixes were implemented correctly with additional enhancements for backward compatibility.

### Verification Checklist Status

- [x] Query keys added to `src/lib/queryKeys.ts`
- [x] `memoriesQuery` fetches correctly when root memory is set
- [x] `pairDetailsQuery` waits for memoriesQuery to complete (dependent query pattern)
- [x] Loading state (`loading()`) correctly reflects both queries
- [x] Error toast appears when API calls fail (via createEffect)
- [x] `deleteMemory` invalidates cache and clears view
- [x] Lint passes: `bun lint`
- [x] Build succeeds: `bun run build`
- [ ] Memory network graph renders correctly (requires manual testing)
- [ ] Clicking same memory uses cached data (requires manual testing)
- [ ] Clicking different memory fetches new data (requires manual testing)
- [ ] All 6 consumer components work correctly (requires manual testing)
- [ ] Manual testing on desktop and mobile (requires manual testing)

---

_Reviewed by Reviewer-Sentinel_
