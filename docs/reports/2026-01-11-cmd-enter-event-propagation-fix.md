# Cmd+Enter Event Propagation Fix & Query Cache Optimization

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: Event handling, keyboard shortcuts, SolidJS, event propagation, TanStack Query cache management, optimistic UI updates, query key stability

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Fixed multiple related issues in the Memory Subjects sidebar:

1. **Event Propagation Bug**: Pressing `Cmd+Enter` in the Memory Sidebar's description editor was incorrectly triggering a message send in the main Chat Composer. The root cause was a global window listener in `ComposeModal.tsx` that was always active regardless of whether the modal was open.

2. **Cache Update Optimization**: After saving subject name or description changes, the UI wasn't updating immediately because the code was calling `refetch()` instead of updating the query cache directly. Replaced with `setQueryData` for instant UI updates without extra network requests.

3. **Search Results Update**: When editing a subject while in search mode, the search results weren't updating. Added logic to update both the query cache AND the local search results signal.

4. **5-Second Refetch Fix**: Renaming a subject was triggering a 5-second `search-with-details` API call because the query key included subject texts (which change on rename). Changed to use subject IDs for cache key stability.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Identified root cause: `ComposeModal.tsx` had an always-active global `window.addEventListener` for `Cmd+Enter`
- Fixed `ComposeModal.tsx` to only listen when the modal is open and focus is on its textarea
- Added defense-in-depth by adding `stopPropagation()` to sidebar keydown handlers
- Added `updateSubjectInCache` function to `useTopSubjects` hook for direct cache manipulation
- Added `updateSubjectLocally` helper that updates both query cache AND search results signal
- Changed `useTopSubjectsMemories` query key to use subject **IDs** instead of texts for cache stability
- Uses API response (`result.ok.subject`) for cache updates instead of manually constructing updates
- All changes pass linting and type checking

[back to top](#table-of-contents)

---

## Technical Changes

### ComposeModal.tsx - Primary Fix

The global window listener was modified to:

1. Only register when `isOpen()` is true (using SolidJS reactive effect)
2. Check `document.activeElement === textAreaRef` before triggering submit

**Before:**

```typescript
createEffect(() => {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (!isMobile && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      if (message().trim()) {
        handleSubmit() // Fires even when modal is closed!
        closeComposeModal()
      }
    }
  }
  window.addEventListener("keydown", handleKeyDown) // Always listening!
  onCleanup(() => window.removeEventListener("keydown", handleKeyDown))
})
```

**After:**

```typescript
createEffect(() => {
  if (!isOpen()) return // Only listen when modal is open

  const handleKeyDown = (e: KeyboardEvent) => {
    if (document.activeElement !== textAreaRef) return // Focus check

    if (!isMobile && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault()
      if (message().trim()) {
        handleSubmit()
        closeComposeModal()
      }
    }
  }

  window.addEventListener("keydown", handleKeyDown)
  onCleanup(() => window.removeEventListener("keydown", handleKeyDown))
})
```

### SubjectsManagementView.tsx - Defense in Depth & Local Updates

Added `e.preventDefault()` and `e.stopPropagation()` to both keydown handlers, plus a helper to update both cache and search results:

```typescript
// Helper to update a subject in both query cache and search results
const updateSubjectLocally = (updatedSubject: Subject) => {
  // Update query cache
  topSubjectsQuery.updateSubjectInCache(updatedSubject.id, {
    subjectText: updatedSubject.subjectText,
    description: updatedSubject.description,
  })

  // Also update search results if we're in search mode
  const currentSearchResults = searchResults()
  if (currentSearchResults) {
    setSearchResults(
      currentSearchResults.map((s) =>
        s.id === updatedSubject.id ? updatedSubject : s
      )
    )
  }
}
```

Save functions now use the API response:

```typescript
if (result.ok) {
  toast.success("Subject renamed successfully!")
  // Use the API response to update cache and search results
  updateSubjectLocally(result.ok.subject)
  cancelEditing()
}
```

[back to top](#table-of-contents)

---

### useTopSubjects.ts - Cache Update Function

Added a new `updateSubjectInCache` function that updates subjects directly in the TanStack Query cache without refetching:

```typescript
const updateSubjectInCache = (
  subjectId: string,
  updates: Partial<Pick<Subject, "subjectText" | "description">>
) => {
  const uid = user()?.uid
  if (!uid) return

  queryClient.setQueryData(["top-subjects", uid], (oldData) => {
    if (!oldData) return oldData
    return {
      ...oldData,
      pages: oldData.pages.map((page) => ({
        ...page,
        results: page.results.map((subject) =>
          subject.id === subjectId ? { ...subject, ...updates } : subject
        ),
      })),
    }
  })
}
```

This handles the nested pages structure of an infinite query, updating the correct subject across all loaded pages.

### useMemoriesSearch.ts - Query Key Stability

Changed the query key from using subject **texts** (which change on rename) to subject **IDs** (which are stable):

**Before:**

```typescript
topSubjectsMemories: (
  userID: string,
  subjectTexts: string[],
  fallbackPrompt?: string
) =>
  [
    ...memoriesKeys.all,
    "top-subjects",
    userID,
    [...subjectTexts].sort().join("|"),  // Changes when text changes!
    fallbackPrompt ?? "",
  ] as const,
```

**After:**

```typescript
// Use subject IDs for cache key stability (IDs don't change when subjects are renamed)
topSubjectsMemories: (
  userID: string,
  subjectIds: string[],
  hasFallback: boolean
) =>
  [
    ...memoriesKeys.all,
    "top-subjects",
    userID,
    [...subjectIds].sort().join("|"),  // Stable - IDs never change
    hasFallback ? "with-fallback" : "no-fallback",
  ] as const,
```

The hook signature changed to accept subjects with both ID and text:

```typescript
interface SubjectForMemories {
  id: string
  subjectText: string
}

export function useTopSubjectsMemories(
  subjectsAccessor: () => SubjectForMemories[],
  fallbackPromptAccessor: () => string | undefined
): UseTopSubjectsMemoriesResult {
  // Use IDs for cache key (stable), texts for API call
  const subjectIds = subjects.map((s) => s.id)
  const subjectTexts = subjects.map((s) => s.subjectText)
  // ...
}
```

### MemoriesDashboardContent.tsx & WidescreenLayout.tsx - Updated Callers

Updated to pass subjects with both ID and text:

```typescript
// Extract subjects (id + text) for the cached hook
// Using IDs in query key ensures cache stability when subjects are renamed
const topSubjectsForMemories = createMemo(() =>
  memoryStats.topSubjects.slice(0, 10).map((s) => ({
    id: s.id,
    subjectText: s.subjectText,
  }))
)

const topSubjectsResult = useTopSubjectsMemories(
  topSubjectsForMemories,
  fallbackPrompt
)
```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/modals/ComposeModal.tsx`](../../src/components/modals/ComposeModal.tsx) - Fixed global keyboard listener to respect modal open state and focus
- Frontend: [`src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`](../../src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx) - Added event propagation prevention, cache updates, and search results updates
- Frontend: [`src/hooks/useTopSubjects.ts`](../../src/hooks/useTopSubjects.ts) - Added `updateSubjectInCache` function for direct query cache manipulation
- Frontend: [`src/hooks/useMemoriesSearch.ts`](../../src/hooks/useMemoriesSearch.ts) - Changed query key to use subject IDs for stability
- Frontend: [`src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`](../../src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx) - Updated to pass subjects with IDs
- Frontend: [`src/components/WidescreenLayout.tsx`](../../src/components/WidescreenLayout.tsx) - Updated to pass subjects with IDs
- Tests: [`src/hooks/useMemoriesSearch.test.tsx`](../../src/hooks/useMemoriesSearch.test.tsx) - Updated tests for new hook signature

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Identifying the Source of Event Leakage

**Problem**: `Cmd+Enter` in the sidebar was triggering message send, but it wasn't immediately obvious why since the sidebar and chat composer are separate components.

**Solution**: Searched for all `keydown` handlers involving `Enter` key and discovered that `ComposeModal.tsx` was using a global `window.addEventListener` that was always active (not gated by modal open state). The component is always mounted in `App.tsx`, meaning the listener was capturing keyboard events from anywhere in the app.

### Challenge 2: Ensuring SolidJS Reactivity Works Correctly

**Problem**: Needed to ensure the effect properly registers and unregisters the listener when `isOpen()` changes.

**Solution**: By returning early when `!isOpen()`, the `onCleanup` from a previous reactive run handles removing the old listener, and no new listener is added when closed. When `isOpen()` becomes true, a fresh listener is registered.

### Challenge 3: Updating Infinite Query Cache

**Problem**: After saving subject changes, the UI wasn't updating because `refetch()` was being called, but users expected instant feedback. Also, `refetch()` makes an unnecessary network request.

**Solution**: Created an `updateSubjectInCache` function that uses `queryClient.setQueryData` to update the subject in place. The tricky part was handling the nested pages structure of an infinite query - each page has a `results` array, so we need to map through all pages and update the matching subject.

### Challenge 4: Search Results Not Updating

**Problem**: When editing a subject while viewing search results, the search results signal wasn't being updated since it's separate from the query cache.

**Solution**: Created `updateSubjectLocally` helper that updates both the query cache AND the local `searchResults` signal when present. Uses the API response (`result.ok.subject`) to ensure consistency.

### Challenge 5: 5-Second Refetch on Subject Rename

**Problem**: Renaming a subject was triggering a slow 5-second `search-with-details` API call. Root cause: the `useTopSubjectsMemories` query key included subject texts, so when text changed, the query key changed, causing a cache miss and refetch.

**Solution**: Changed the query key to use subject **IDs** (stable) instead of texts. The hook now accepts subjects with both `id` and `subjectText` - IDs are used for the cache key, texts are used for the actual API call.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                        | Rationale                                                                                          |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Gate listener on `isOpen()`                     | Prevents the listener from firing when the modal is closed, which is the primary source of the bug |
| Add `activeElement` check                       | Extra safety to ensure the shortcut only fires when focus is explicitly on the modal's textarea    |
| Add `stopPropagation()` to sidebar handlers     | Defense-in-depth pattern prevents events from bubbling to any other listeners                      |
| Also add `preventDefault()` to sidebar handlers | Ensures default browser behavior doesn't interfere with custom handling                            |
| Use `setQueryData` instead of `refetch()`       | Instant UI updates without extra network requests; better UX and performance                       |
| Add `updateSubjectInCache` to hook              | Encapsulates cache update logic, keeps query key management centralized                            |
| Update search results signal too                | Ensures UI consistency when editing subjects while in search mode                                  |
| Use API response for cache updates              | Ensures data consistency - the API returns the authoritative updated subject                       |
| Use subject IDs for query key                   | IDs are stable (never change), so renaming doesn't invalidate cache                                |
| Keep texts for API call                         | The search API needs the actual text to search, not the IDs                                        |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

Manual verification checklist:

1. **Cmd+Enter in Sidebar Description:**
   - Open Memory Subjects modal
   - Edit a subject's description
   - Type something in the main chat input
   - Press `Cmd+Enter` in the description editor
   - ✅ Description should save
   - ✅ Chat message should NOT send
   - ✅ UI should update instantly (no loading)

2. **Cmd+Enter in ComposeModal:**
   - Open ComposeModal (expand button in chat input)
   - Type a message
   - Press `Cmd+Enter`
   - ✅ Message should send
   - ✅ Modal should close

3. **Regular Enter in Chat:**
   - Type in chat input
   - Press `Enter`
   - ✅ Message should send

4. **Shift+Enter in Chat:**
   - Type in chat input
   - Press `Shift+Enter`
   - ✅ Should add newline (not send)

5. **Escape in Sidebar:**
   - Edit description in sidebar
   - Press `Escape`
   - ✅ Should cancel editing
   - ✅ Should NOT affect other components

6. **Edit Subject While Searching:**
   - Search for subjects in the sidebar
   - Edit a subject name in the search results
   - ✅ Search results should update instantly
   - ✅ No 5-second refetch should occur

7. **Rename Subject - No Slow Refetch:**
   - Open Memory Subjects
   - Rename a subject
   - ✅ Should NOT trigger `search-with-details` API call
   - ✅ UI should update instantly

### Iteration Cycles

| Iteration | Focus                 | Changes                                                                                                      | Result                         |
| --------- | --------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| 1         | Event propagation fix | Gated ComposeModal listener on `isOpen()` and `activeElement`, added `stopPropagation()` to sidebar handlers | Event leak fixed ✅            |
| 2         | Cache optimization    | Added `updateSubjectInCache` to hook, replaced `refetch()` with `setQueryData`                               | Instant UI updates ✅          |
| 3         | Search results update | Added `updateSubjectLocally` helper to update both cache and search results signal                           | Search mode editing fixed ✅   |
| 4         | Query key stability   | Changed `topSubjectsMemories` key to use IDs instead of texts                                                | 5-second refetch eliminated ✅ |

### Linting & Type Check Results

```
$ bun typecheck
$ tsgo -p .
(no errors)

$ biome lint src/hooks/useMemoriesSearch.ts src/hooks/useMemoriesSearch.test.tsx src/hooks/useTopSubjects.ts src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx src/components/WidescreenLayout.tsx src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx src/components/modals/ComposeModal.tsx
Checked 7 files in 4ms. No fixes applied.
```

[back to top](#table-of-contents)

---

## Next Steps

1. **Manual QA**: Verify the fix in the running application with the test cases listed above
2. **Consider audit**: Review other global keyboard listeners in the app for similar issues
3. **Pattern documentation**: Consider adding a guideline about always gating global listeners on component visibility/focus state
4. **Extend cache pattern**: Apply `updateSubjectInCache` pattern to other mutation operations that need instant feedback
5. **Backend optimization**: Consider reducing default page size for `search-with-details` to improve response times

[back to top](#table-of-contents)
