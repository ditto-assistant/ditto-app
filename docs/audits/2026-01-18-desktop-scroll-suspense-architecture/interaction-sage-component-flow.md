# Interaction-Sage's Component Interaction Audit Report

**Auditor**: Interaction-Sage
**Specialty**: Component Interaction Flow
**Date**: 2026-01-18
**Scope**: TopBar, Sidebar, ChatFeed, Memory Network interaction patterns

---

## Executive Summary

The component interaction architecture between TopBar, DesktopLayout sidebar, and ChatFeed demonstrates a thoughtful design with intentional scroll preservation mechanisms and modal interception. However, several concerning patterns exist: a polling-based modal interception mechanism (100ms setInterval), potential for state conflicts between direct sidebar control and modal-based toggle, and complex multi-source state updates to sidebarOpen that could cause unpredictable behavior.

**Status**: Issues Found

---

## Interaction Flow Diagrams

### Brain Icon Click Flow (TopBar to Sidebar)

```
TopBar Brain Click
        |
        v
handleBrainClick() [TopBar.tsx:30-36]
        |
        +--[isWidescreen()? YES]--> setSidebarOpen(!sidebarOpen())
        |                                    |
        |                                    v
        |                          useMemoryNetwork context
        |                                    |
        |                                    v
        |                          DesktopLayout reads sidebarOpen()
        |                                    |
        |                                    v
        |                          Sidebar CSS width change
        |                          (0px or ${sidebarWidth}px)
        |
        +--[isWidescreen()? NO]--> modal.createOpenHandler(ModalId.memories)()
                                             |
                                             v
                                   ModalProvider store update
                                             |
                                             v
                                   [INTERCEPTION POINT]
                                   DesktopLayout polling effect
                                   (setInterval @ 100ms) [line 338]
                                             |
                                             v
                                   checkModalState() detects modal
                                             |
                                             v
                                   modal.createCloseHandler()
                                   + setSidebarOpen(true)
```

### Show Memory Network Flow (ChatFeed to Sidebar)

```
ChatMessage "Show Memories" button
        |
        v
handleShowMemories(message) [ChatFeed.tsx:1073-1080]
        |
        v
showMemoryNetwork(message) [useMemoryNetwork.tsx:227-252]
        |
        +--[window.matchMedia check]
        |
        +--[Widescreen?]
        |       |
        |       +-- setCurrentRootMemory(message)
        |       +-- setSidebarOpen(true)
        |       +-- fetchMemories(message) [async]
        |
        +--[Mobile/Tablet?]
                |
                +-- setCurrentRootMemory(message)
                +-- openModal()
                +-- fetchMemories(message) [async]

                            |
                            v
                  DesktopLayout Effect [line 417-425]
                  on(sidebarOpen) detects false->true transition
                            |
                            v
                  if (currentRootMemory()) {
                    setSidebarView("graph")
                    userSelectedMemoryRef = currentRootMemory()
                  }
```

### Subject Click Flow (Sidebar to Graph Search)

```
Subject Card Click [SubjectsManagementView.tsx:339-348]
        |
        v
props.onSubjectClick(subject)
        |
        v
handleSubjectClick(subject) [DesktopLayout.tsx:244-247]
        |
        +-- setSidebarView("graph")
        +-- handleGraphSearch(subject.subjectText) [async]
                    |
                    v
              setGraphSearchState({ isSearching: true, ... })
                    |
                    v
              searchMemoriesWithDetails([term])
                    |
                    v
              setGraphSearchState({ memories, pairDetails, ... })
                    |
                    v
              graphNetworkState() memo re-evaluates
                    |
                    v
              MemoriesNetworkGraph receives new props
```

### View Toggle Flow (Subjects/Graph/Chats)

```
View Toggle Button Click [DesktopLayout.tsx:592-640]
        |
        +--[Subjects]
        |       +-- triggerHaptic()
        |       +-- setSidebarView("subjects")
        |       +-- setCurrentRootMemory(null)
        |       +-- userSelectedMemoryRef = null
        |
        +--[Graph]
        |       +-- triggerHaptic()
        |       +-- setSidebarView("graph")
        |       +-- setCurrentRootMemory(null)
        |       +-- userSelectedMemoryRef = null
        |
        +--[Chats]
                +-- triggerHaptic()
                +-- setSidebarView("chats")
                +-- lastAutoLoadedMessageIdRef = null
                        |
                        v
                Effect [line 351-408] auto-loads latest message
```

---

## Findings

### Critical Issues

#### 1. Polling-Based Modal Interception (Lines 297-346)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

```typescript
// Lines 337-338
checkModalState()
modalCheckInterval = setInterval(checkModalState, 100)
```

**Problem**: A 100ms polling interval constantly checks modal state instead of using reactive patterns. This:

- Creates unnecessary CPU overhead (10 checks/second)
- Introduces race conditions between modal open and checkModalState execution
- Violates SolidJS reactive principles

**Evidence of Race Condition Risk**:

```typescript
// Line 308-331
const checkModalState = () => {
  const modalState = modal.getModalState(ModalId.memories)
  if (modalState) {
    // Close the modal since we're handling it in sidebar
    modal.createCloseHandler(ModalId.memories)()

    // If we have a root memory selected...
    if (currentRootMemory()) {
      return // Early return - good
    }

    withScrollPreservation(() => {
      // Toggle behavior...
    })
  }
}
```

The modal opens, gets immediately closed, and sidebar toggles. If a user rapidly clicks the Brain icon, multiple modal open/close cycles could occur within the 100ms window.

#### 2. Dual State Control for Sidebar Open State

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx`
- `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`
- `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx`

**Problem**: `sidebarOpen` is controlled from multiple sources:

1. TopBar's `handleBrainClick`: Direct toggle
2. DesktopLayout's modal interception: Sets to true/false
3. DesktopLayout's resize handler: Sets to false when resized too small
4. showMemoryNetwork: Sets to true
5. toggleCollapse: Direct toggle

```typescript
// TopBar.tsx:32 - Direct toggle
setSidebarOpen(!sidebarOpen())

// DesktopLayout.tsx:323-328 - Toggle via modal interception
if (sidebarView() === "subjects" && sidebarOpen()) {
  setSidebarOpen(false)
} else {
  setSidebarView("subjects")
  setSidebarOpen(true)
}

// DesktopLayout.tsx:449 - Close on resize
setSidebarOpen(false)

// useMemoryNetwork.tsx:238 - Force open
context.setSidebarOpen(true)
```

Without coordination, these competing state updates could fight each other.

### High-Priority Issues

#### 3. View Switches Clear Root Memory State

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

**Lines 592-640**: View toggle buttons

```typescript
onClick={() => {
  triggerHaptic(HapticPattern.Light)
  setSidebarView("subjects")
  setCurrentRootMemory(null)  // <-- Clears root memory
  userSelectedMemoryRef = null
}}
```

**Impact**: When switching from "graph" to "subjects" view, any selected memory is cleared. If the user then switches back to "graph", they lose context. This is intentional but could cause user confusion.

#### 4. Suspense Boundary in Sidebar Views Could Affect Layout

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

**Lines 649-663, 668-752, 757-918**: Each sidebar view is wrapped in Suspense

```typescript
<Suspense fallback={<div class="widescreen-sidebar-loading">...</div>}>
  <SubjectsManagementView ... />
</Suspense>
```

**Concern**: When Suspense triggers during lazy component loading or data fetching, the fallback loading spinner replaces the content. This is handled correctly with guarded `.data` access patterns (lines 121-136):

```typescript
// IMPORTANT: Guard .data access with .isLoading check to prevent Suspense
const graphMemories = createMemo((): Memory[] => {
  if (subjectGraphResult.isLoading) return [] // Safe guard
  const data = subjectGraphResult.data
  if (!data) return []
  return data.memories
})
```

### Medium-Priority Issues

#### 5. withScrollPreservation Relies on DOM Query

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

**Lines 269-295**:

```typescript
const withScrollPreservation = (action: () => void) => {
  const scrollContainer = document.querySelector(
    ".messages-scroll-view"
  ) as HTMLElement | null
  // ...
}
```

**Problem**: Uses DOM query instead of ref. If the selector changes or the element isn't mounted, this fails silently. The double `requestAnimationFrame` is a fragile timing hack.

#### 6. mutable Refs Used for State Tracking

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`

**Lines 66-67**:

```typescript
let lastAutoLoadedMessageIdRef: string | null = null
let userSelectedMemoryRef: Memory | null = null
```

These mutable refs track state outside SolidJS's reactive system. While sometimes necessary, they can cause subtle bugs if not carefully managed, especially with:

```typescript
// Line 381-382 - Mutation based on reactive accessor
if (isManualSelection) {
  userSelectedMemoryRef = currentMem // Mutating outside reactive system
  return
}
```

#### 7. fetchMemories Uses Polling for Query Completion

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx`

**Lines 144-174**:

```typescript
const fetchMemories = async (memory: Memory): Promise<void> => {
  setCurrentRootMemory(memory)

  return new Promise((resolve, reject) => {
    const checkComplete = () => {
      if (memoriesQuery.isPending || pairDetailsQuery.isPending) {
        setTimeout(checkComplete, 50) // <-- 50ms polling
        return
      }
      // ...
    }
    setTimeout(checkComplete, 10)
  })
}
```

**Problem**: 50ms polling instead of using reactive patterns. This exists for backward compatibility with `.catch()` consumers but is not optimal.

---

## Positive Observations

### 1. Well-Designed Scroll Preservation Mechanism

The `withScrollPreservation` function (lines 269-295) captures scroll ratio before layout changes and restores it afterward. This prevents the common problem of layout shifts jumping scroll position.

### 2. Proper Suspense Guard Patterns

The guarded data access pattern (lines 121-136) prevents unintended Suspense triggers:

```typescript
const graphMemories = createMemo((): Memory[] => {
  if (subjectGraphResult.isLoading) return []
  // ...
})
```

This matches the `useDittoQuery` pattern documented in CLAUDE.md.

### 3. Clean Separation Between Mobile and Desktop Modes

The `isWidescreen()` check (line 31 in TopBar, line 230 in useMemoryNetwork) provides a clear branching point between sidebar mode and modal mode.

### 4. Effect Cleanup Patterns

Proper `onCleanup` usage for interval cleanup (lines 340-345):

```typescript
onCleanup(() => {
  if (modalCheckInterval !== null) {
    clearInterval(modalCheckInterval)
    modalCheckInterval = null
  }
})
```

### 5. Haptic Feedback Integration

Consistent use of `triggerHaptic()` for user feedback on interactions.

---

## Recommendations

### Priority 1: Replace Polling with Reactive Patterns

**Modal Interception**: Replace the 100ms setInterval with a reactive effect:

```typescript
// Current problematic approach (lines 297-346)
modalCheckInterval = setInterval(checkModalState, 100)

// Recommended reactive approach
createEffect(() => {
  const modalState = modal.getModalState(ModalId.memories)
  if (modalState) {
    // Handle modal -> sidebar redirect
    untrack(() => {
      modal.createCloseHandler(ModalId.memories)()
      // ... rest of logic
    })
  }
})
```

### Priority 2: Consolidate Sidebar State Control

Create a single source of truth for sidebar state changes with clear priority rules:

1. User explicit actions (TopBar click, collapse button) take highest priority
2. showMemoryNetwork should open but not close
3. Resize handler should close but set a "user-closed" flag

### Priority 3: Use Refs Instead of DOM Queries

Replace `document.querySelector(".messages-scroll-view")` with a proper ref passed down or through context.

### Priority 4: Replace fetchMemories Polling

Use SolidJS's reactive query invalidation patterns instead of polling:

```typescript
// Instead of polling, return a reactive result
const fetchMemories = (memory: Memory) => {
  setCurrentRootMemory(memory)
  // Let consumers use the reactive loading state
  return { loading, error }
}
```

### Priority 5: Add Interaction Debouncing

For rapid Brain icon clicks, add debounce protection to prevent modal open/close race conditions.

---

_Report by Interaction-Sage - "Every interaction tells a story"_
