# Fix Plan: Suspense-Warden's Findings

**Source Audit**: suspense-warden-boundaries.md
**Planner**: Planner-SuspenseWarden
**Date**: 2026-01-18

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| High     | 1        | 1     | ~5               |
| Medium   | 1        | 1     | ~20              |
| Low      | 1        | 1     | ~15              |

**Total Files**: 3
**Total Est. LOC**: ~40
**Recommended Workers**: 1 (all changes are small and can be done sequentially)

---

## Work Packages

### Package 1: SubjectsManagementView Query Guard

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx` (~5 LOC changes)

**Fixes**:

#### 1. **Unguarded Query Access in subjects() memo** (High)

**Location**: `SubjectsManagementView.tsx:70-72`

**Current Code**:

```typescript
const subjects = createMemo(
  () => searchResults() ?? topSubjectsQuery.subjects()
)
```

**Issue**: While the component is wrapped in a Suspense boundary at `DesktopLayout.tsx:649-663`, accessing `topSubjectsQuery.subjects()` without an explicit `.isLoading()` guard differs from the well-documented pattern in DesktopLayout. This creates inconsistency and makes the component less resilient if it's ever used outside a Suspense boundary.

**Fix**: Add explicit `.isLoading()` guard for consistency with the codebase pattern:

```typescript
// Derive subjects: use search results if searching, else use query data
// Guard isLoading to prevent unintentional Suspense triggers (matches DesktopLayout pattern)
const subjects = createMemo(() => {
  if (topSubjectsQuery.isLoading() && !searchResults()) return []
  return searchResults() ?? topSubjectsQuery.subjects()
})
```

**Rationale**:

- Matches the guard pattern documented at DesktopLayout.tsx lines 117-136
- Makes the component self-documenting and resilient
- Prevents potential issues if the outer Suspense boundary is ever removed or moved
- No behavioral change - just defensive programming

**Verification**:

1. Open the app on desktop (widescreen mode)
2. Click the brain icon in TopBar to open the sidebar
3. Verify the Subjects view loads without showing the AppSkeleton
4. Verify subjects list renders correctly
5. Test search functionality still works

---

### Package 2: CLAUDE.md Documentation Enhancement

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/CLAUDE.md` (~20 LOC changes)

**Fixes**:

#### 2. **Document Query Access Patterns** (Medium)

**Location**: Add new section after the existing "Solid Query" section

**Current Code**: The CLAUDE.md already has good Solid Query documentation but lacks a list of hooks requiring guards.

**Fix**: Add a "Query Hooks Requiring Guards" subsection:

````markdown
### Hooks Requiring isLoading Guards

The following hooks return query objects. When accessing `.data` or derived accessors in `createMemo`, always guard with `.isLoading` to prevent unintended Suspense:

| Hook              | Returns                            | Guard Pattern                          |
| ----------------- | ---------------------------------- | -------------------------------------- |
| `useSubjectGraph` | `{ data, isLoading, error }`       | `if (result.isLoading) return []`      |
| `useTopSubjects`  | `{ subjects(), isLoading(), ... }` | `if (query.isLoading()) return []`     |
| `useMemorySearch` | Query with data                    | `if (query.isLoading) return fallback` |
| `useDittoQuery`   | Standard query                     | `if (query.isLoading) return fallback` |

**Example from DesktopLayout.tsx (lines 117-136)**:

```typescript
// Guard .data access with .isLoading check to prevent Suspense from
// blocking the entire layout
const graphMemories = createMemo((): Memory[] => {
  if (subjectGraphResult.isLoading) return []
  const data = subjectGraphResult.data
  if (!data) return []
  return data.memories
})
```
````

**Testing Query Guard Patterns**:

1. Remove the guard temporarily
2. Verify the outer Suspense boundary triggers (shows loading skeleton)
3. Add the guard back
4. Verify content renders immediately with graceful empty state during load

````

**Verification**:
1. Read the updated CLAUDE.md
2. Verify the table is accurate for listed hooks
3. Ensure example code is copy-pasteable

---

### Package 3: Optional Optimization - Graph Data Prefetching

**Assigned To**: Worker-1 (Optional/Low Priority)
**Files**:
- `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx` (~15 LOC changes)

**Fixes**:

#### 3. **Consider Prefetching Graph Data** (Low)

**Location**: `HomeScreen.tsx` - before LayoutSelector

**Current Code**: `useSubjectGraph(7)` is only called in DesktopLayout, so graph data loading begins when the desktop layout mounts.

**Fix**: Optionally prefetch graph data in HomeScreen before DesktopLayout mounts:

```typescript
// In HomeScreen.tsx, add near the top of the component:
import { useQueryClient } from "@tanstack/solid-query"
import { getSubjectGraph } from "@/api/kg"

// Inside the component, before the return:
const queryClient = useQueryClient()
const { user } = useAuth()

// Prefetch graph data for desktop users (won't block render)
createEffect(() => {
  if (user()?.uid && isWidescreen()) {
    queryClient.prefetchQuery({
      queryKey: ["subject-graph", user()?.uid, 7],
      queryFn: () => getSubjectGraph({ maxSubjects: 7 }),
      staleTime: 1000 * 60 * 60, // 1 hour
    })
  }
})
````

**Rationale**:

- Eliminates loading state when first opening sidebar on desktop
- `prefetchQuery` runs in background, doesn't block render
- Only runs for widescreen users who will see the graph
- Query key matches `useSubjectGraph` so data is already cached

**Verification**:

1. Clear browser cache/local storage
2. Load the app on desktop
3. Open the sidebar to Graph view
4. Verify graph loads faster (ideally instantly if prefetch completed)

**Note**: This is an optimization, not a bug fix. It should only be implemented if the current loading experience is problematic for users.

---

## Fix Dependencies

1. **Package 1 (SubjectsManagementView)** can be done independently
2. **Package 2 (CLAUDE.md)** can be done independently
3. **Package 3 (Prefetching)** should only be done after Package 1 is verified working

The fixes have no code dependencies on each other.

---

## Verification Checklist

### Pre-Implementation

- [ ] Read current SubjectsManagementView.tsx code
- [ ] Understand the useTopSubjects return type

### Package 1 (High Priority)

- [ ] Add isLoading guard to subjects() memo
- [ ] Test subjects view loads correctly
- [ ] Test search functionality still works
- [ ] Test pagination (Load More) still works
- [ ] Verify no regression in editing subjects

### Package 2 (Medium Priority)

- [ ] Add hooks table to CLAUDE.md
- [ ] Verify example code is accurate
- [ ] Format markdown correctly

### Package 3 (Low Priority - Optional)

- [ ] Add prefetch in HomeScreen
- [ ] Test graph loads faster
- [ ] Verify no console errors

### Final Verification

- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] Manual testing on desktop layout
- [ ] No new TypeScript errors

---

## Risk Assessment

| Package | Risk Level | Rollback Strategy          |
| ------- | ---------- | -------------------------- |
| 1       | Very Low   | Remove the guard condition |
| 2       | None       | Documentation only         |
| 3       | Low        | Remove the prefetch effect |

---

## Code Snippets for Implementation

### Package 1: Complete Fix

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`

**Replace lines 68-76**:

```typescript
// Derive subjects: use search results if searching, else use query data
// Guard isLoading to prevent unintentional Suspense triggers
// (matches pattern from DesktopLayout.tsx lines 117-136)
const subjects = createMemo(() => {
  if (topSubjectsQuery.isLoading() && !searchResults()) return []
  return searchResults() ?? topSubjectsQuery.subjects()
})
const loading = createMemo(
  () =>
    topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
)
```

---

_Plan created by Planner-SuspenseWarden_

---

## Review Results

**Reviewer**: Reviewer-SuspenseWarden
**Date**: 2026-01-18
**Overall Status**: ✅ All Required Fixes Implemented

### Finding Status

| Finding                                          | Severity | Status     | Notes                                                                                       |
| ------------------------------------------------ | -------- | ---------- | ------------------------------------------------------------------------------------------- |
| Unguarded Query Access in SubjectsManagementView | High     | ✅ Fixed   | isLoading guard added at lines 71-74 with proper comment explaining pattern origin          |
| CLAUDE.md Documentation                          | Medium   | ✅ Fixed   | New "Hooks Requiring isLoading Guards" section added at lines 92-113 with table and example |
| Graph Data Prefetching                           | Low      | ⏭️ Skipped | Marked as optional/low priority in plan, not implemented                                    |

### Implementation Verification

#### Package 1: SubjectsManagementView Query Guard

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`

**Implemented Code (lines 68-78)**:

```typescript
// Derive subjects: use search results if searching, else use query data
// Guard isLoading to prevent unintentional Suspense triggers
// (matches pattern from DesktopLayout.tsx lines 117-136)
const subjects = createMemo(() => {
  if (topSubjectsQuery.isLoading() && !searchResults()) return []
  return searchResults() ?? topSubjectsQuery.subjects()
})
const loading = createMemo(
  () =>
    topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
)
```

**Assessment**: The fix matches the plan exactly. The guard pattern now:

- Returns empty array when loading AND no search results exist (prevents Suspense trigger)
- Preserves search results if they exist during loading (correct fallback behavior)
- Includes clear comment documenting the pattern origin

#### Package 2: CLAUDE.md Documentation

**Location**: `/Users/peyton/code/ditto/ditto-app/CLAUDE.md`

**Implemented Section (lines 92-113)**:

- Added "Hooks Requiring isLoading Guards" subsection
- Includes table with 4 hooks: `useSubjectGraph`, `useTopSubjects`, `useMemorySearch`, `useDittoQuery`
- Shows guard pattern for each hook
- Includes real code example from DesktopLayout.tsx

**Assessment**: The documentation is accurate and follows the plan. The table correctly shows the different return types (some use property access like `result.isLoading`, others use accessor calls like `query.isLoading()`).

### Build Verification

```
$ bun run build
vite v7.3.1 building client environment for production...
transforming...
✓ 2284 modules transformed.
✗ Build failed in 3.90s
error during build:
[vite-plugin-pwa:build] There was an error during the build:
  src/components/ChatFeed.tsx (24:9): "getIsSidebarTransitioning" is not exported by
  "src/lib/scroll-preservation.ts", imported by "src/components/ChatFeed.tsx".
```

**Note**: Build fails due to a **pre-existing issue unrelated to these fixes**. The `getIsSidebarTransitioning` function is referenced in ChatFeed.tsx but not exported from scroll-preservation.ts. This is part of the **Scroll-Keeper audit** (audit-fixes-scroll-keeper.md), which defines this function but it was not yet applied to the codebase.

### Lint Verification

```
$ bun lint
Checked 266 files in 27ms. No fixes applied.
```

**Status**: All code lints successfully with no errors.

### Remaining Issues

1. **Build Failure (Unrelated)**: The build fails due to missing `getIsSidebarTransitioning` export from scroll-preservation.ts. This is tracked in the Scroll-Keeper audit and is **not related to the Suspense-Warden fixes**.

2. **Package 3 Not Implemented**: Graph data prefetching was marked as optional/low priority and was not implemented. This is acceptable per the plan.

### Summary

All Suspense-Warden fixes were correctly implemented:

- The SubjectsManagementView now follows the same defensive guard pattern as DesktopLayout
- CLAUDE.md now documents which hooks require isLoading guards
- The optional prefetching optimization was correctly skipped as low priority

The codebase is internally consistent with the Suspense guard patterns documented in DesktopLayout.tsx and now in CLAUDE.md.

---

_Reviewed by Reviewer-SuspenseWarden_
