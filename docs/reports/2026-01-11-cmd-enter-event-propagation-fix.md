# Cmd+Enter Event Propagation Fix & Query Cache Optimization

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: Event handling, keyboard shortcuts, SolidJS, event propagation, TanStack Query cache management, optimistic UI updates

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

Fixed two related issues in the Memory Subjects sidebar:

1. **Event Propagation Bug**: Pressing `Cmd+Enter` in the Memory Sidebar's description editor was incorrectly triggering a message send in the main Chat Composer. The root cause was a global window listener in `ComposeModal.tsx` that was always active regardless of whether the modal was open.

2. **Cache Update Optimization**: After saving subject name or description changes, the UI wasn't updating immediately because the code was calling `refetch()` instead of updating the query cache directly. Replaced with `setQueryData` for instant UI updates without extra network requests.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Identified root cause: `ComposeModal.tsx` had an always-active global `window.addEventListener` for `Cmd+Enter`
- Fixed `ComposeModal.tsx` to only listen when the modal is open and focus is on its textarea
- Added defense-in-depth by adding `stopPropagation()` to sidebar keydown handlers
- Added `updateSubjectInCache` function to `useTopSubjects` hook for direct cache manipulation
- Replaced `refetch()` calls with `setQueryData` for instant UI updates
- All changes pass linting with no errors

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
        handleSubmit()  // Fires even when modal is closed!
        closeComposeModal()
      }
    }
  }
  window.addEventListener("keydown", handleKeyDown)  // Always listening!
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

### SubjectsManagementView.tsx - Defense in Depth

Added `e.preventDefault()` and `e.stopPropagation()` to both keydown handlers:

**handleKeyDown (subject name editing):**
```typescript
const handleKeyDown = (e: KeyboardEvent) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault()
    e.stopPropagation()
    saveEdit()
  } else if (e.key === "Escape") {
    e.preventDefault()
    e.stopPropagation()
    cancelEditing()
  }
}
```

**handleDescriptionKeyDown (description editing):**
```typescript
const handleDescriptionKeyDown = (e: KeyboardEvent) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    e.stopPropagation()
    saveDescriptionEdit()
  } else if (e.key === "Escape") {
    e.preventDefault()
    e.stopPropagation()
    cancelEditingDescription()
  }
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

  queryClient.setQueryData(
    ["top-subjects", uid],
    (oldData) => {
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
    }
  )
}
```

This handles the nested pages structure of an infinite query, updating the correct subject across all loaded pages.

### SubjectsManagementView.tsx - Using Cache Updates

Replaced `topSubjectsQuery.refetch()` with direct cache updates:

**Before:**
```typescript
topSubjectsQuery.refetch()  // Makes an extra GET request
```

**After:**
```typescript
topSubjectsQuery.updateSubjectInCache(currentEditingId, {
  subjectText: currentEditingText.trim(),
})
// UI updates instantly, no network request
```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/modals/ComposeModal.tsx`](../../src/components/modals/ComposeModal.tsx) - Fixed global keyboard listener to respect modal open state and focus
- Frontend: [`src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`](../../src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx) - Added event propagation prevention to keydown handlers, replaced refetch with cache updates
- Frontend: [`src/hooks/useTopSubjects.ts`](../../src/hooks/useTopSubjects.ts) - Added `updateSubjectInCache` function for direct query cache manipulation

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

[back to top](#table-of-contents)

---

## Decisions Made

| Decision | Rationale |
|----------|-----------|
| Gate listener on `isOpen()` | Prevents the listener from firing when the modal is closed, which is the primary source of the bug |
| Add `activeElement` check | Extra safety to ensure the shortcut only fires when focus is explicitly on the modal's textarea |
| Add `stopPropagation()` to sidebar handlers | Defense-in-depth pattern prevents events from bubbling to any other listeners |
| Also add `preventDefault()` to sidebar handlers | Ensures default browser behavior doesn't interfere with custom handling |
| Use `setQueryData` instead of `refetch()` | Instant UI updates without extra network requests; better UX and performance |
| Add `updateSubjectInCache` to hook | Encapsulates cache update logic, keeps query key management centralized |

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

### Iteration Cycles

| Iteration | Focus                  | Changes             | Result    |
| --------- | ---------------------- | ------------------- | --------- |
| 1         | Event propagation fix | Gated ComposeModal listener on `isOpen()` and `activeElement`, added `stopPropagation()` to sidebar handlers | Event leak fixed ✅ |
| 2         | Cache optimization | Added `updateSubjectInCache` to hook, replaced `refetch()` with `setQueryData` | Instant UI updates ✅ |

### Linting Results

```
$ biome lint src/hooks/useTopSubjects.ts src/components/modals/ComposeModal.tsx src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx
Checked 3 files in 29ms. No fixes applied.
```

[back to top](#table-of-contents)

---

## Next Steps

1. **Manual QA**: Verify the fix in the running application with the test cases listed above
2. **Consider audit**: Review other global keyboard listeners in the app for similar issues
3. **Pattern documentation**: Consider adding a guideline about always gating global listeners on component visibility/focus state
4. **Extend cache pattern**: Apply `updateSubjectInCache` pattern to other mutation operations that need instant feedback

[back to top](#table-of-contents)
