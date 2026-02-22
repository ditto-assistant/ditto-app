# Fix Plan: Reactive-Beta's Findings

**Source Audit**: reactive-beta-components.md
**Planner**: Planner-ReactiveBeta
**Date**: 2026-01-17

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| HIGH     | 1        | 1     | ~25              |
| MEDIUM   | 2        | 2     | ~60              |

**Total Files**: 3
**Total Est. LOC**: ~85
**Recommended Workers**: 2 (Package 1 is independent, Package 2 has shared patterns)

---

## Work Packages

### Package 1: SendMessage Upload Progress (HIGH Priority)

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx` (~25 LOC changes)

**Fixes**:

#### 1. Convert `uploadProgress` from createSignal to createStore (HIGH)

**Location**: `SendMessage.tsx:88-92`

**Current Code**:

```typescript
const [uploadProgress, setUploadProgress] = createSignal<{
  current: number
  total: number
  currentFile: string
} | null>(null)
```

**Problem**: During file uploads, individual properties (`current`, `currentFile`) change independently while `total` remains constant. The current pattern recreates the entire object on every progress update (lines 237-249), causing unnecessary re-renders of all subscribers.

**Fix**: Convert to createStore with nullable wrapper pattern for fine-grained property updates.

```typescript
import { createStore, SetStoreFunction } from "solid-js/store"

// Type for the progress state
type UploadProgressState = {
  current: number
  total: number
  currentFile: string
} | null

// Create store - stores can't be null at top level, so we wrap in an object
const [uploadProgressStore, setUploadProgressStore] = createStore<{
  value: UploadProgressState
}>({ value: null })

// Accessor for reading (maintains same API as signal for JSX)
const uploadProgress = () => uploadProgressStore.value
```

**Update the initialization** (line 237):

```typescript
// Before:
setUploadProgress({ current: 0, total: totalFiles, currentFile: "" })

// After:
setUploadProgressStore("value", {
  current: 0,
  total: totalFiles,
  currentFile: "",
})
```

**Update the progress updates** (lines 244-249):

```typescript
// Before:
setUploadProgress({
  current: currentFileIndex,
  total: totalFiles,
  currentFile: isComplete ? "" : fileName,
})

// After - granular updates:
if (isComplete) {
  setUploadProgressStore("value", "current", currentFileIndex)
  setUploadProgressStore("value", "currentFile", "")
} else {
  setUploadProgressStore("value", "current", currentFileIndex)
  setUploadProgressStore("value", "currentFile", fileName)
}
```

**Update the reset** (line 315):

```typescript
// Before:
setUploadProgress(null)

// After:
setUploadProgressStore("value", null)
```

**JSX Usage** (lines 898-921): No changes needed - the `uploadProgress()` accessor works the same way.

**Verification**:

1. Upload multiple files and verify progress bar updates smoothly
2. Verify progress text shows correct file count and current filename
3. Check React DevTools/console that only progress-related elements re-render
4. Build passes: `bun run build`
5. Lint passes: `bun lint`

---

### Package 2: Search State Stores (MEDIUM Priority)

**Assigned To**: Worker-2
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx` (~30 LOC changes)
- `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` (~30 LOC changes)

**Note**: These two files have identical `searchState` patterns. Consider extracting to a shared hook in future refactoring, but for this fix we'll convert each in place.

**Fixes**:

#### 2a. Convert `searchState` in MemoriesDashboardContent.tsx (MEDIUM)

**Location**: `MemoriesDashboardContent.tsx:85-97`

**Current Code**:

```typescript
const [searchState, setSearchState] = createSignal<{
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}>({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Problem**: Search state has distinct lifecycle phases - `isSearching` changes first, then `memories` and `pairDetails` update together, then `error` may be set. The spread pattern `setSearchState((prev) => ({ ...prev, ... }))` creates new objects for each partial update.

**Fix**: Convert to createStore for cleaner partial updates.

```typescript
import { createStore } from "solid-js/store"

type SearchState = {
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}

const [searchState, setSearchState] = createStore<SearchState>({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Update handleSearch loading state** (lines 162-167):

```typescript
// Before:
setSearchState((prev) => ({
  ...prev,
  isSearching: true,
  searchTerm: term,
  error: null,
}))

// After - batch related updates:
setSearchState({
  isSearching: true,
  searchTerm: term,
  error: null,
})
```

**Update handleSearch success** (lines 179-185):

```typescript
// Before:
setSearchState({
  isSearching: false,
  searchTerm: term,
  memories,
  pairDetails: details,
  error: null,
})

// After - same pattern works with createStore:
setSearchState({
  isSearching: false,
  searchTerm: term,
  memories,
  pairDetails: details,
  error: null,
})
```

**Update handleSearch error** (lines 188-191):

```typescript
// Before:
setSearchState((prev) => ({
  ...prev,
  isSearching: false,
  error: error instanceof Error ? error.message : "Search failed",
}))

// After - path-based update:
setSearchState("isSearching", false)
setSearchState(
  "error",
  error instanceof Error ? error.message : "Search failed"
)
```

**Update resetToTopSubjects** (lines 214-220):

```typescript
// Before:
setSearchState({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})

// After - same pattern works:
setSearchState({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Update networkState memo** (lines 104-135): Change signal accessor to direct property access:

```typescript
// Before:
const currentSearchState = searchState()

// After:
const currentSearchState = searchState // Store is accessed directly, not called

// Update all references from currentSearchState.* to searchState.*
// For example:
if (searchState.searchTerm !== null) {
  return {
    memories: searchState.memories,
    loading: searchState.isSearching,
    // ...
  }
}
```

**Verification**:

1. Search for a term in the memories dashboard
2. Verify loading state appears during search
3. Verify results display correctly
4. Verify error handling works (disconnect network, try search)
5. Verify reset to top subjects works

---

#### 2b. Convert `graphSearchState` in DesktopLayout.tsx (MEDIUM)

**Location**: `DesktopLayout.tsx:103-115`

**Current Code**:

```typescript
const [graphSearchState, setGraphSearchState] = createSignal<{
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}>({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Fix**: Identical pattern to MemoriesDashboardContent.tsx.

```typescript
import { createStore } from "solid-js/store"

type GraphSearchState = {
  isSearching: boolean
  searchTerm: string | null
  memories: Memory[]
  pairDetails: Record<string, ComprehensivePairDetails>
  error: string | null
}

const [graphSearchState, setGraphSearchState] = createStore<GraphSearchState>({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Update handleGraphSearch loading state** (lines 154-159):

```typescript
// Before:
setGraphSearchState((prev) => ({
  ...prev,
  isSearching: true,
  searchTerm: term,
  error: null,
}))

// After:
setGraphSearchState({
  isSearching: true,
  searchTerm: term,
  error: null,
})
```

**Update handleGraphSearch success** (lines 168-174):

```typescript
// Before:
setGraphSearchState({
  isSearching: false,
  searchTerm: term,
  memories: result.ok?.memories ?? [],
  pairDetails: result.ok?.details ?? {},
  error: null,
})

// After - same:
setGraphSearchState({
  isSearching: false,
  searchTerm: term,
  memories: result.ok?.memories ?? [],
  pairDetails: result.ok?.details ?? {},
  error: null,
})
```

**Update handleGraphSearch error** (lines 177-181):

```typescript
// Before:
setGraphSearchState((prev) => ({
  ...prev,
  isSearching: false,
  error: error instanceof Error ? error.message : "Search failed",
}))

// After:
setGraphSearchState("isSearching", false)
setGraphSearchState(
  "error",
  error instanceof Error ? error.message : "Search failed"
)
```

**Update resetGraphToTopSubjects** (lines 188-194):

```typescript
// Before:
setGraphSearchState({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})

// After - same:
setGraphSearchState({
  isSearching: false,
  searchTerm: null,
  memories: [],
  pairDetails: {},
  error: null,
})
```

**Update graphNetworkState memo** (lines 118-144): Change signal accessor to direct property access:

```typescript
// Before:
const currentSearchState = graphSearchState()

// After:
const currentSearchState = graphSearchState // Direct store access

// Update all property accesses
if (graphSearchState.searchTerm !== null) {
  return {
    memories: graphSearchState.memories,
    loading: graphSearchState.isSearching,
    // ...
  }
}
```

**Verification**:

1. Open desktop layout (widescreen view)
2. Navigate to Graph view in sidebar
3. Search for a term
4. Verify loading state, results, and error handling
5. Verify reset to top subjects

---

## Fix Dependencies

1. **Package 1** and **Package 2** are independent - can be done in parallel
2. Within **Package 2**, fixes 2a and 2b are independent but share patterns
3. No cross-file dependencies between these fixes

---

## Import Changes Summary

### SendMessage.tsx

```typescript
// Add to imports:
import { createStore } from "solid-js/store"
```

### MemoriesDashboardContent.tsx

```typescript
// Add to imports:
import { createStore } from "solid-js/store"
```

### DesktopLayout.tsx

```typescript
// Add to imports:
import { createStore } from "solid-js/store"
```

---

## Verification Checklist

- [ ] All HIGH fixes implemented
- [ ] All MEDIUM fixes implemented
- [ ] Manual testing of upload progress in SendMessage
- [ ] Manual testing of search in MemoriesDashboard (compact mode)
- [ ] Manual testing of search in DesktopLayout (widescreen mode)
- [ ] Tests pass: `bun test` (if applicable)
- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] No TypeScript errors

---

## Risk Assessment

| Fix                         | Risk Level | Notes                                                |
| --------------------------- | ---------- | ---------------------------------------------------- |
| uploadProgress conversion   | Low        | Self-contained, accessor pattern maintains API       |
| searchState conversion      | Low        | Store API is similar, main change is accessor syntax |
| graphSearchState conversion | Low        | Identical to searchState pattern                     |

**Overall Risk**: LOW - These are straightforward primitive conversions with minimal API changes. The accessor pattern for nullable stores maintains backward compatibility with existing JSX.

---

_Plan created by Planner-ReactiveBeta_

---

## Review Results

**Reviewer**: Reviewer-ReactiveBeta
**Date**: 2026-01-17

### Package 1: SendMessage Upload Progress (HIGH Priority)

#### Fix 1: Convert `uploadProgress` from createSignal to createStore

**Status**: ✅ **Fixed**

**Verification**:

- ✅ Import added: `import { createStore } from "solid-js/store"` (line 28)
- ✅ Store created with nullable wrapper pattern: `const [uploadProgressStore, setUploadProgressStore] = createStore<{ value: { current: number; total: number; currentFile: string } | null }>({ value: null })` (lines 90-92)
- ✅ Accessor created for backward compatibility: `const uploadProgress = () => uploadProgressStore.value` (line 93)
- ✅ Initialization updated to path-based: `setUploadProgressStore("value", { current: 0, total: totalFiles, currentFile: "" })` (lines 238-242)
- ✅ Progress updates use granular path-based updates:
  - `setUploadProgressStore("value", "current", currentFileIndex)` (lines 251, 254)
  - `setUploadProgressStore("value", "currentFile", "")` / `setUploadProgressStore("value", "currentFile", fileName)` (lines 252, 255)
- ✅ Reset uses path-based update: `setUploadProgressStore("value", null)` (line 322)
- ✅ JSX usage unchanged - accessor pattern `uploadProgress()` works correctly (line 905)

**Notes**: Implementation matches the fix plan exactly. The nullable wrapper pattern `{ value: T | null }` correctly handles the store's inability to be null at the top level.

---

### Package 2: Search State Stores (MEDIUM Priority)

#### Fix 2a: Convert `searchState` in MemoriesDashboardContent.tsx

**Status**: ✅ **Fixed**

**Verification**:

- ✅ Import added: `import { createStore } from "solid-js/store"` (line 11)
- ✅ Type defined: `type SearchState = { ... }` (lines 86-92)
- ✅ Store created: `const [searchState, setSearchState] = createStore<SearchState>({ ... })` (lines 94-100)
- ✅ Loading state update uses object merge pattern: `setSearchState({ isSearching: true, searchTerm: term, error: null })` (lines 162-166)
- ✅ Success state update uses object merge pattern: `setSearchState({ isSearching: false, searchTerm: term, memories, pairDetails: details, error: null })` (lines 178-184)
- ✅ Error state uses path-based updates: `setSearchState("isSearching", false)` and `setSearchState("error", ...)` (lines 187-191)
- ✅ Reset uses object merge pattern: `setSearchState({ isSearching: false, searchTerm: null, memories: [], pairDetails: {}, error: null })` (lines 213-219)
- ✅ Accessor calls changed from `searchState()` to direct property access `searchState.searchTerm`, `searchState.memories`, etc. (lines 109-117)

**Notes**: Implementation correctly converts from signal to store. The networkState memo correctly accesses store properties directly without calling as a function.

---

#### Fix 2b: Convert `graphSearchState` in DesktopLayout.tsx

**Status**: ✅ **Fixed**

**Verification**:

- ✅ Import added: `import { createStore } from "solid-js/store"` (line 18)
- ✅ Type defined: `type GraphSearchState = { ... }` (lines 104-110)
- ✅ Store created: `const [graphSearchState, setGraphSearchState] = createStore<GraphSearchState>({ ... })` (lines 112-120)
- ✅ Loading state update uses object merge pattern: `setGraphSearchState({ isSearching: true, searchTerm: term, error: null })` (lines 158-162)
- ✅ Success state update uses object merge pattern: `setGraphSearchState({ isSearching: false, searchTerm: term, memories: ..., pairDetails: ..., error: null })` (lines 171-177)
- ✅ Error state uses path-based updates: `setGraphSearchState("isSearching", false)` and `setGraphSearchState("error", ...)` (lines 180-184)
- ✅ Reset uses object merge pattern: `setGraphSearchState({ isSearching: false, searchTerm: null, memories: [], pairDetails: {}, error: null })` (lines 191-197)
- ✅ Accessor calls changed from `graphSearchState()` to direct property access `graphSearchState.searchTerm`, `graphSearchState.memories`, etc. (lines 125-133)

**Notes**: Implementation matches MemoriesDashboardContent.tsx pattern exactly. The graphNetworkState memo correctly accesses store properties directly.

---

### Summary

| Fix                                        | Status   | Notes                                        |
| ------------------------------------------ | -------- | -------------------------------------------- |
| SendMessage.tsx `uploadProgress`           | ✅ Fixed | Nullable wrapper pattern, path-based updates |
| MemoriesDashboardContent.tsx `searchState` | ✅ Fixed | Direct store access, mixed update patterns   |
| DesktopLayout.tsx `graphSearchState`       | ✅ Fixed | Direct store access, mixed update patterns   |

**All HIGH priority fixes**: ✅ Implemented
**All MEDIUM priority fixes**: ✅ Implemented
**Regressions introduced**: None detected

### Observations

1. **Consistent Patterns**: Both search state implementations (MemoriesDashboardContent and DesktopLayout) follow the same patterns, making the codebase more maintainable.

2. **Flexible Update Strategies**: The implementations use a mix of:
   - Object merge pattern for bulk updates: `setStore({ prop1: val1, prop2: val2 })`
   - Path-based updates for granular changes: `setStore("prop", value)`

   This is idiomatic createStore usage and appropriate for each use case.

3. **Accessor Compatibility**: The `uploadProgress` accessor pattern (`const uploadProgress = () => uploadProgressStore.value`) maintains backward compatibility with existing JSX, requiring no template changes.

4. **No Breaking Changes**: All changes are internal implementation details. The public API of these components remains unchanged.

_Review completed by Reviewer-ReactiveBeta_
