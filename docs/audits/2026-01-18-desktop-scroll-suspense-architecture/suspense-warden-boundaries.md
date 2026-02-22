# Suspense-Warden's Suspense Boundary Audit Report

**Auditor**: Suspense-Warden
**Specialty**: Suspense Boundary Architecture
**Date**: 2026-01-18
**Scope**: App-wide Suspense boundary analysis with focus on desktop layout

---

## Executive Summary

The application demonstrates **strong awareness of SolidJS Suspense pitfalls** with well-documented guard patterns in `DesktopLayout.tsx`. However, there are **inconsistencies in boundary placement** that could cause waterfall loading in some scenarios. The desktop sidebar views have proper Suspense isolation, but the nested structure creates potential for serial loading rather than parallel. **Overall: good architectural decisions with room for optimization.**

**Status**: Issues Found

---

## Suspense Hierarchy Map

```
App.tsx
|
+-- PersistQueryClientProvider
    |
    +-- AuthProvider
        |
        +-- [9 nested context providers...]
            |
            +-- ModalProvider
                |
                +-- Router
                    |
                    +-- /login route
                    |   +-- [Suspense: FullScreenSpinner]
                    |       +-- lazy(Login)
                    |
                    +-- / route (main app)
                        +-- [Suspense: AppSkeleton]  <-- PRIMARY BOUNDARY
                            +-- AuthenticatedRoute
                                +-- Layout
                                    +-- HomeScreen
                                        |
                                        +-- LayoutSelector
                                        |   |
                                        |   +-- [Show: isWidescreen]
                                        |   |   +-- DesktopLayout
                                        |   |       +-- (No explicit Suspense - relies on outer)
                                        |   |       +-- Sidebar Views:
                                        |   |           +-- [Suspense] SubjectsManagementView
                                        |   |           +-- [Suspense] Graph View
                                        |   |           +-- [Suspense] Chats View
                                        |   |
                                        |   +-- [fallback: MobileLayout]
                                        |       +-- (No explicit Suspense)
                                        |
                                        +-- [Suspense: SendMessage placeholder]
                                            +-- SendMessage

ModalRegistry (LazyShow pattern):
+-- [LazyShow] ImageViewer
+-- [LazyShow] Settings
+-- [LazyShow] Memories (MemoriesDashboardOverlay)
+-- MemoryNodeModal (not lazy)
+-- [LazyShow] PersonalityAssessments
+-- WhatsNew (not lazy)
+-- TokenModal (not lazy)
```

---

## Findings

### CRITICAL: Unguarded Query Access Patterns

**Severity**: High
**Files Affected**: Multiple sidebar components in DesktopLayout

#### Issue 1: SubjectsManagementView Query Access (Lines 70-76)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`

```typescript
// Line 70-76 - Potential Suspense trigger
const subjects = createMemo(
  () => searchResults() ?? topSubjectsQuery.subjects()
)
const loading = createMemo(
  () =>
    topSubjectsQuery.isLoading() || (isSearching() && subjects().length === 0)
)
```

**Analysis**: The `topSubjectsQuery.subjects()` call accesses query data without an explicit `.isLoading` guard in the memo itself. While this component is wrapped in a Suspense boundary in DesktopLayout (line 649-663), the pattern differs from the well-documented guard pattern used in DesktopLayout's `graphMemories()`.

**Recommendation**: While currently protected by outer Suspense, adding explicit guards would make the component more resilient and self-documenting:

```typescript
const subjects = createMemo(() => {
  if (topSubjectsQuery.isLoading()) return searchResults() ?? []
  return searchResults() ?? topSubjectsQuery.subjects()
})
```

---

### GOOD PATTERN: Properly Guarded Query Access in DesktopLayout

**Severity**: Positive Observation
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

```typescript
// Lines 117-136 - EXCELLENT pattern documentation
// IMPORTANT: Guard .data access with .isLoading check to prevent Suspense from
// blocking the entire layout. Without this guard, accessing .data while loading
// triggers suspension of DesktopLayout, which blocks ChatFeed from rendering.
const graphMemories = createMemo((): Memory[] => {
  if (subjectGraphResult.isLoading) return []
  const data = subjectGraphResult.data
  if (!data) return []
  return data.memories
})

// Same guard pattern to prevent suspension
const graphPairDetails = createMemo(
  (): Record<string, ComprehensivePairDetails> => {
    if (subjectGraphResult.isLoading) return {}
    const data = subjectGraphResult.data
    if (!data) return {}
    return data.details
  }
)
```

**Analysis**: This is the correct pattern for SolidJS. The comments at lines 119-120 explain exactly why this guard is necessary. This prevents DesktopLayout suspension which would block ChatFeed rendering.

---

### MODERATE: Waterfall Potential in Sidebar View Suspense Boundaries

**Severity**: Moderate
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

**Location**: Lines 648-919 (Sidebar view rendering)

```typescript
// Line 648-663 - Subjects View Suspense
<Show when={sidebarView() === "subjects"}>
  <Suspense fallback={<LoadingSpinner />}>
    <SubjectsManagementView ... />
  </Suspense>
</Show>

// Line 667-752 - Graph View Suspense
<Show when={sidebarView() === "graph"}>
  <Suspense fallback={<LoadingSpinner />}>
    {/* Nested Show with fallbacks */}
  </Suspense>
</Show>

// Line 756-918 - Chats View Suspense
<Show when={sidebarView() === "chats"}>
  <Suspense fallback={<LoadingSpinner />}>
    {/* Nested Show with fallbacks */}
  </Suspense>
</Show>
```

**Analysis**: Each sidebar view has its own Suspense boundary. This is **good for isolation** - one view suspending doesn't block others. However:

1. The `Show when` conditionals mean only ONE view renders at a time
2. View switching is instant since queries are pre-fetched
3. No waterfall between views since they're mutually exclusive

**Verdict**: This pattern is actually correct for tabbed content. No waterfall issue here.

---

### MODERATE: SendMessage Inner Suspense

**Severity**: Moderate
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/HomeScreen.tsx`

```typescript
// Lines 137-150
<Suspense
  fallback={
    <div class="w-full h-20 bg-background/80 backdrop-blur-md border-t border-border" />
  }
>
  <div style={{ display: isCameraOpen() ? "none" : "block" }}>
    <SendMessage ... />
  </div>
</Suspense>
```

**Analysis**: This inner Suspense boundary is placed around SendMessage with a comment at line 136: "Inner Suspense prevents user/model queries from triggering outer AppSkeleton".

This is a **good architectural decision**. SendMessage uses:

- `useUser()` - queries user profile
- `useModelPreferences()` - queries model preferences

Without this inner Suspense, these queries could trigger the outer AppSkeleton, causing the entire app to show loading state when only the input area needs to load.

---

### LOW: LazyShow Pattern in Modal Registry

**Severity**: Low (Informational)
**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx`

```typescript
// Lines 8-20 in LazyShow.tsx
export function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load)

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}
```

**Analysis**: `LazyShow` uses `createResource` which WILL suspend in SolidJS. The modal registry (lines 112-183 in App.tsx) uses this pattern correctly:

```typescript
[ModalId.settings]: {
  component: () => (
    <LazyShow
      load={() => import("@/components/modals/Settings")}
      fallback={<SettingsSkeletonModal />}
    >
      {(Settings) => <Settings />}
    </LazyShow>
  ),
},
```

**Important**: The fallback shows the modal shell with a skeleton, so users see immediate feedback. The modal's internal data fetches do NOT cause additional suspension because:

1. The modal component handles its own loading states
2. `LazyShow` fallback handles the chunk load suspension

---

### LOW: TopBar Has No Suspense-Triggering Code

**Severity**: Positive Observation
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx`

**Analysis**: TopBar is pure synchronous JSX with no queries or resource access:

- Uses `useTheme()` - returns signals, no Suspense
- Uses `useMediaQuery()` - returns signal, no Suspense
- Uses `useMemoryNetwork()` - only accesses signals, not query data
- Uses `useModal()` - returns handlers, no Suspense

**Verdict**: TopBar is correctly isolated from any Suspense boundaries. It renders immediately regardless of sidebar state.

---

### LOW: ChatFeed Uses Memos with Loading Guards

**Severity**: Positive Observation
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`

```typescript
// Lines 1090-1097
const isLoading = createMemo(
  () => isAuthLoading() || conversationHistory.isLoading
)

const hasContent = createMemo(
  () => messages().length > 0 || !!optimisticMessage()
)
```

**Analysis**: ChatFeed properly guards against loading states with memos. The `Switch/Match` pattern (lines 1101-1255) handles loading, empty, and content states without triggering Suspense.

---

## Suspense Behavior Analysis

### Question: Does accessing query.data without .isLoading guard cause suspension?

**Answer**: YES, in SolidJS with solid-query. Unlike React Query:

1. `solid-query` integrates with SolidJS's Suspense system
2. Accessing `.data` while `isLoading === true` CAN trigger suspension
3. The safe pattern documented in CLAUDE.md is correct:

```typescript
// WRONG - CAN trigger suspension
const value = createMemo(() => query.data?.property)

// CORRECT - Safe, no suspension
const value = createMemo(() => (query.isLoading ? null : query.data?.property))
```

### Question: Are there waterfall loading issues?

**Answer**: Mostly NO. The architecture is well-designed:

1. **DesktopLayout sidebar views** are mutually exclusive (one renders at a time)
2. **useSubjectGraph** is called unconditionally at DesktopLayout mount, so it starts fetching immediately
3. **useMemoryNetwork** queries are triggered by user action (clicking a message)
4. **Modal LazyShow** pattern shows skeleton immediately while chunk loads

### Question: When sidebar opens, does it block ChatFeed rendering?

**Answer**: NO, due to the guard pattern in DesktopLayout:

```typescript
// This prevents suspension of the entire DesktopLayout
const graphMemories = createMemo((): Memory[] => {
  if (subjectGraphResult.isLoading) return []  // Guard prevents suspension
  ...
})
```

ChatFeed is rendered as `{props.chatFeed}` in the main content area (line 531), completely separate from the sidebar's Suspense boundaries.

### Question: Is TopBar affected by sidebar Suspense boundaries?

**Answer**: NO. TopBar is rendered as `{props.topBar}` at line 530, outside of:

1. Any sidebar conditional rendering
2. Any Suspense boundaries in the sidebar
3. Any query data access

### Question: Are lazy-loaded components properly isolated?

**Answer**: YES. The `LazyShow` pattern provides proper isolation:

1. `createResource` handles chunk loading with Suspense
2. Fallback skeleton renders immediately
3. Internal component queries don't bubble up suspension

### Question: What happens when switching between mobile and desktop layouts?

**Answer**: The `LayoutSelector` component handles this cleanly:

```typescript
// Clean conditional rendering - no Suspense implications
<Show
  when={isWidescreen()}
  fallback={<MobileLayout ... />}
>
  <DesktopLayout ... />
</Show>
```

Both layouts receive the same props (topBar, chatFeed, sendMessage) which are already rendered. The layout switch is purely a container change, not a re-render of content.

---

## Positive Observations

1. **Excellent Documentation**: Lines 117-120 in DesktopLayout.tsx explain the guard pattern clearly
2. **Proper Inner Suspense for SendMessage**: Prevents model preference queries from triggering app-wide skeleton
3. **LazyShow Modal Pattern**: Shows skeleton immediately while chunk loads, good UX
4. **TopBar Isolation**: No query access means instant render regardless of app state
5. **ChatFeed Loading States**: Uses Switch/Match pattern instead of Suspense for loading
6. **Sidebar View Isolation**: Each view has its own Suspense boundary

---

## Recommendations

### Priority 1: Standardize Guard Pattern Across All Query Access

**Action**: Add `.isLoading` guards to SubjectsManagementView subjects memo:

```typescript
// In SubjectsManagementView.tsx line 70-72
const subjects = createMemo(() => {
  if (topSubjectsQuery.isLoading() && !searchResults()) return []
  return searchResults() ?? topSubjectsQuery.subjects()
})
```

### Priority 2: Document Query Access Patterns in CLAUDE.md

The existing documentation is good, but could be enhanced with:

1. List of hooks that return query objects requiring guards
2. Code snippets showing the guard pattern for each
3. Testing methodology to verify no suspension occurs

### Priority 3: Consider Prefetching Graph Data

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

Currently `useSubjectGraph(7)` is called at mount, which is good. Consider:

1. Prefetching in HomeScreen before DesktopLayout mounts
2. This would eliminate any loading state when first opening sidebar

### Priority 4: Audit All createMemo That Access Query Data

Search pattern to find potential issues:

```bash
grep -rn "createMemo.*query.*data" src/
```

Each result should be verified to have a `.isLoading` guard or be inside a proper Suspense boundary.

---

## Appendix: File References

| File                                | Purpose                          | Suspense Relevance         |
| ----------------------------------- | -------------------------------- | -------------------------- |
| `src/App.tsx`                       | Root with main Suspense boundary | Lines 287-291, 298-305     |
| `src/components/HomeScreen.tsx`     | Inner Suspense for SendMessage   | Lines 137-150              |
| `src/components/DesktopLayout.tsx`  | Sidebar Suspense boundaries      | Lines 648-919              |
| `src/components/LayoutSelector.tsx` | Layout switching (no Suspense)   | Clean Show pattern         |
| `src/components/TopBar.tsx`         | No query access                  | Safe from suspension       |
| `src/components/ChatFeed.tsx`       | Loading via Switch/Match         | No Suspense triggers       |
| `src/lib/LazyShow.tsx`              | Modal chunk loading              | createResource pattern     |
| `src/hooks/useSubjectGraph.ts`      | Graph data query                 | Used with guards           |
| `src/hooks/useMemoryNetwork.tsx`    | Memory network queries           | Signal-based return        |
| `src/hooks/useTopSubjects.ts`       | Infinite query for subjects      | Returns accessor functions |

---

_Report by Suspense-Warden - "Suspend wisely, render smoothly"_
