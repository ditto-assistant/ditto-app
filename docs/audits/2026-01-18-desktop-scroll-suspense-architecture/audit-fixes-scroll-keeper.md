# Fix Plan: Scroll-Keeper's Findings

**Source Audit**: scroll-keeper-scroll-preservation.md
**Planner**: Planner-ScrollKeeper
**Date**: 2026-01-18

---

## Summary

| Severity | Findings | Files | Est. LOC Changes |
| -------- | -------- | ----- | ---------------- |
| High     | 4        | 3     | ~120             |
| Medium   | 1        | 1     | ~15              |
| Low      | 1        | 1     | ~10              |

**Total Files**: 3
**Total Est. LOC**: ~145
**Recommended Workers**: 2 (Package 1 and Package 2 can run in parallel)

---

## Work Packages

### Package 1: Unify Sidebar Toggle Entry Points (High Priority)

**Assigned To**: Worker-1
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx` (~15 LOC changes)
- `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx` (~25 LOC changes)

**Fixes**:

#### 1. **TopBar Brain Button Does NOT Use Scroll Preservation** (High)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx:30-36`

**Current Code**:

```typescript
const handleBrainClick = () => {
  if (isWidescreen()) {
    setSidebarOpen(!sidebarOpen())
  } else {
    modal.createOpenHandler(ModalIdEnum.memories)()
  }
}
```

**Problem**: Direct `setSidebarOpen` call without scroll preservation causes ChatFeed to jump when toggling sidebar via TopBar brain icon. The collapse button in DesktopLayout uses `withScrollPreservation`, but TopBar does not.

**Fix**: Create a shared scroll preservation utility and use it in TopBar.

**Step 1**: Create shared utility in `/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts`:

```typescript
// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses absolute pixel preservation for users not at bottom, and keeps users
 * at bottom if they were already there.
 *
 * @param action - The synchronous action that causes the layout change
 * @param scrollSelector - CSS selector for the scroll container (default: ".messages-scroll-view")
 */
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = ".messages-scroll-view"
): void {
  const scrollContainer = document.querySelector(
    scrollSelector
  ) as HTMLElement | null

  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    const distanceFromBottom =
      scrollContainer.scrollHeight -
      scrollContainer.scrollTop -
      scrollContainer.clientHeight
    // Use REATTACH_THRESHOLD for consistency with ChatFeed's bottom detection
    wasAtBottom = distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
  }

  action()

  // Restore scroll position after layout settles
  // Double RAF ensures the browser has painted the new layout
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const container = document.querySelector(
        scrollSelector
      ) as HTMLElement | null
      if (container) {
        if (wasAtBottom) {
          // User was at bottom, keep them at bottom
          container.scrollTop = container.scrollHeight
        } else {
          // User was scrolled up, restore absolute position
          container.scrollTop = savedScrollTop
        }
      }
    })
  })
}
```

**Step 2**: Update TopBar.tsx to use the shared utility:

```typescript
// TopBar.tsx - Add import at top
import { withScrollPreservation } from "@/lib/scroll-preservation"

// Update handleBrainClick (lines 30-36)
const handleBrainClick = () => {
  if (isWidescreen()) {
    withScrollPreservation(() => {
      setSidebarOpen(!sidebarOpen())
    })
  } else {
    modal.createOpenHandler(ModalIdEnum.memories)()
  }
}
```

**Verification**:

1. Scroll to middle of conversation
2. Click brain icon in TopBar to toggle sidebar
3. Verify scroll position is preserved (same content visible)
4. Repeat while at bottom of conversation - verify stays at bottom

---

#### 2. **showMemoryNetwork Does NOT Use Scroll Preservation** (High)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx:227-252`

**Current Code**:

```typescript
const showMemoryNetwork = (message: Memory) => {
  try {
    const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

    context.setCurrentRootMemory(message)

    if (isWidescreen) {
      // Opens sidebar directly without scroll preservation
      context.setSidebarOpen(true)
    } else {
      openModal()
    }

    context.fetchMemories(message)
  } catch (error: unknown) {
    // ...
  }
}
```

**Problem**: When user clicks "Show memory graph" on a chat message, the sidebar opens without scroll preservation, causing ChatFeed to jump.

**Fix**: Use the shared scroll preservation utility:

```typescript
// useMemoryNetwork.tsx - Add import at top
import { withScrollPreservation } from "@/lib/scroll-preservation"

// Update showMemoryNetwork (lines 227-252)
const showMemoryNetwork = (message: Memory) => {
  try {
    // Check if we're in widescreen mode at click time (one-shot check, NOT reactive)
    const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

    // Set the root memory to display
    context.setCurrentRootMemory(message)

    if (isWidescreen) {
      // Open sidebar with scroll preservation
      withScrollPreservation(() => {
        context.setSidebarOpen(true)
      })
    } else {
      // Open modal in mobile/tablet mode
      openModal()
    }

    // Trigger the data fetch
    context.fetchMemories(message)
  } catch (error: unknown) {
    console.error("Error showing memory network:", error)
    toast.error(
      `Failed to show memory network: ${error instanceof Error ? error.message : "Unknown error"}`
    )
  }
}
```

**Verification**:

1. Scroll to a message in middle of conversation
2. Click the memory network icon on that message
3. Verify sidebar opens and scroll position is preserved
4. Repeat at bottom of conversation - verify stays at bottom

---

### Package 2: Improve Scroll Preservation Algorithm (High Priority)

**Assigned To**: Worker-2
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` (~60 LOC changes)

**Fixes**:

#### 3. **Scroll Ratio Algorithm Flawed for Bottom-Anchored Users** (High)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx:269-295`

**Current Code**:

```typescript
const withScrollPreservation = (action: () => void) => {
  const scrollContainer = document.querySelector(
    ".messages-scroll-view"
  ) as HTMLElement | null
  let scrollRatio = 0
  if (scrollContainer) {
    const maxScroll =
      scrollContainer.scrollHeight - scrollContainer.clientHeight
    scrollRatio = maxScroll > 0 ? scrollContainer.scrollTop / maxScroll : 0
  }

  action()

  // Restore scroll position after layout settles
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const container = document.querySelector(
        ".messages-scroll-view"
      ) as HTMLElement | null
      if (container) {
        const newMaxScroll = container.scrollHeight - container.clientHeight
        const targetScroll = scrollRatio * newMaxScroll
        container.scrollTop = targetScroll
      }
    })
  })
}
```

**Problem**: Uses ratio-based scroll restoration which can cause drift when content height changes due to line wrapping during width changes. Users at 95% scroll might end up at a different content position.

**Fix**: Replace DesktopLayout's local `withScrollPreservation` with the shared utility, then import and use it:

```typescript
// DesktopLayout.tsx - Remove lines 269-295 (the local withScrollPreservation function)
// Add import at top:
import { withScrollPreservation } from "@/lib/scroll-preservation"
```

**Note**: The existing usages of `withScrollPreservation` in DesktopLayout (lines 321, 476) will now use the improved shared implementation automatically.

**Verification**:

1. In a conversation with long messages (lots of line wrapping)
2. Scroll to ~75% down (not at bottom)
3. Toggle sidebar open/closed
4. Verify the exact same content is visible (not drifted up/down)
5. Compare behavior with ratio-based approach on same content

---

#### 4. **Potential Conflict Between Two Scroll Management Systems** (High)

**Location**:

- `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx:269-295` (sidebar scroll preservation)
- `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx` (streaming auto-scroll)

**Current Code**: ChatFeed has its own scroll management with `isDetachedFromBottomRef`, `forceScrollToBottom`, and RAF-based streaming follow. DesktopLayout's `withScrollPreservation` can conflict with these systems during streaming.

**Problem**: Race condition during streaming:

1. User toggles sidebar during message streaming
2. `withScrollPreservation` captures scroll position
3. Sidebar toggles, layout changes
4. ChatFeed's streaming auto-scroll fires, sets `scrollTop = scrollHeight`
5. `withScrollPreservation`'s double-RAF fires, sets scroll to preserved position
6. ChatFeed's next RAF tick fires again
7. User sees scroll "flickering"

**Fix**: Add a coordination mechanism - set a flag that ChatFeed can check to pause auto-scroll during sidebar transitions.

**Step 1**: Update the shared utility to support a transitioning flag:

```typescript
// scroll-preservation.ts - Updated version

import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

// Global flag to indicate sidebar transition in progress
// ChatFeed should check this and skip auto-scroll during transitions
let isSidebarTransitioning = false

export function getIsSidebarTransitioning(): boolean {
  return isSidebarTransitioning
}

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses absolute pixel preservation for users not at bottom, and keeps users
 * at bottom if they were already there.
 *
 * @param action - The synchronous action that causes the layout change
 * @param scrollSelector - CSS selector for the scroll container (default: ".messages-scroll-view")
 */
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = ".messages-scroll-view"
): void {
  const scrollContainer = document.querySelector(
    scrollSelector
  ) as HTMLElement | null

  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    const distanceFromBottom =
      scrollContainer.scrollHeight -
      scrollContainer.scrollTop -
      scrollContainer.clientHeight
    wasAtBottom = distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
  }

  // Signal that sidebar is transitioning
  isSidebarTransitioning = true

  action()

  // Restore scroll position after layout settles
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const container = document.querySelector(
        scrollSelector
      ) as HTMLElement | null
      if (container) {
        if (wasAtBottom) {
          container.scrollTop = container.scrollHeight
        } else {
          container.scrollTop = savedScrollTop
        }
      }

      // Clear transitioning flag after one more frame for safety
      requestAnimationFrame(() => {
        isSidebarTransitioning = false
      })
    })
  })
}
```

**Step 2**: Update ChatFeed.tsx to check the transitioning flag:

```typescript
// ChatFeed.tsx - Add import
import { getIsSidebarTransitioning } from "@/lib/scroll-preservation"

// In scrollToBottom function (around line 207-234), add check:
const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
  // Don't scroll during sidebar transition
  if (getIsSidebarTransitioning()) return
  // ... rest of existing code
}

// In forceScrollToBottom function (around line 237-272), add check:
const forceScrollToBottom: ForceScrollFunction = () => {
  // Don't scroll during sidebar transition
  if (getIsSidebarTransitioning()) return
  // ... rest of existing code
}

// In the RAF tick function for streaming (around line 692-728), add check:
const tick = (now: number) => {
  // ... existing checks ...

  // Add this check before scrolling:
  if (getIsSidebarTransitioning()) {
    rafIdRef = requestAnimationFrame(tick)
    return
  }

  // ... rest of existing code
}
```

**Verification**:

1. Start a new conversation to trigger streaming
2. While response is streaming, toggle the sidebar
3. Verify no scroll flickering or jitter
4. Verify after transition completes, auto-scroll resumes if user was at bottom

---

### Package 3: Low Priority Improvements (Can be deferred)

**Assigned To**: Worker-1 (after Package 1 complete)
**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` (~25 LOC changes)

**Fixes**:

#### 5. **Double RAF May Not Be Sufficient for All Layout Settle Scenarios** (Medium)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx:283-294`

**Current Code**:

```typescript
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    // ... restore scroll
  })
})
```

**Problem**: While double RAF works for most cases, CSS transitions (sidebar has `transition: all 0.2s`) may not have completed when scroll is restored.

**Fix**: The shared utility already uses triple RAF. Additionally, consider adding a transition-aware approach:

```typescript
// In scroll-preservation.ts, optionally add transition detection:
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = ".messages-scroll-view"
): void {
  // ... capture code ...

  isSidebarTransitioning = true
  action()

  // Use triple RAF plus small timeout for CSS transition safety
  const restoreScroll = () => {
    const container = document.querySelector(
      scrollSelector
    ) as HTMLElement | null
    if (container) {
      if (wasAtBottom) {
        container.scrollTop = container.scrollHeight
      } else {
        container.scrollTop = savedScrollTop
      }
    }

    requestAnimationFrame(() => {
      isSidebarTransitioning = false
    })
  }

  // Triple RAF for layout + transition safety
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        restoreScroll()
      })
    })
  })
}
```

**Verification**:

1. Toggle sidebar rapidly multiple times
2. Verify scroll position remains stable
3. Verify no visible jump during the 200ms transition

---

#### 6. **Sidebar View Toggle Buttons Do NOT Use Scroll Preservation** (Low)

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx:592-635`

**Current Code**:

```typescript
onClick={() => {
  triggerHaptic(HapticPattern.Light)
  setSidebarView("subjects")
  setCurrentRootMemory(null)
  userSelectedMemoryRef = null
}}
```

**Problem**: View switching (Subjects/Graph/Chats) doesn't preserve scroll position. While sidebar width doesn't change during view switches, Suspense fallbacks could cause layout shifts.

**Analysis**: This is low severity because:

- Sidebar width doesn't change during view switches
- Content changes are inside the sidebar, not affecting ChatFeed dimensions
- Suspense boundaries are contained within the sidebar

**Fix (Optional)**: If issues are observed, wrap view changes in scroll preservation:

```typescript
onClick={() => {
  triggerHaptic(HapticPattern.Light)
  withScrollPreservation(() => {
    setSidebarView("subjects")
    setCurrentRootMemory(null)
    userSelectedMemoryRef = null
  })
}}
```

**Verification**:

1. Scroll to middle of conversation
2. Switch between Subjects, Graph, and Chats views
3. Verify scroll position in ChatFeed doesn't change

---

## Fix Dependencies

```mermaid
graph TD
    A[Create scroll-preservation.ts] --> B[TopBar.tsx fix]
    A --> C[useMemoryNetwork.tsx fix]
    A --> D[DesktopLayout.tsx fix]
    A --> E[ChatFeed.tsx coordination]
    D --> E
```

**Order of Operations**:

1. First: Create `/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts`
2. Then (parallel):
   - Update TopBar.tsx to use shared utility
   - Update useMemoryNetwork.tsx to use shared utility
   - Update DesktopLayout.tsx to use shared utility and remove local copy
3. Finally: Update ChatFeed.tsx to check transitioning flag

---

## Implementation Summary

### New File to Create

**`/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts`**

```typescript
// scroll-preservation.ts
// Shared scroll preservation utility for sidebar/layout changes

import { SCROLL_CONSTANTS } from "@/components/ChatFeed/constants"

// Global flag to indicate sidebar transition in progress
// ChatFeed should check this and skip auto-scroll during transitions
let isSidebarTransitioning = false

export function getIsSidebarTransitioning(): boolean {
  return isSidebarTransitioning
}

/**
 * Preserves scroll position during layout changes that affect viewport width.
 * Uses absolute pixel preservation for users not at bottom, and keeps users
 * at bottom if they were already there.
 *
 * @param action - The synchronous action that causes the layout change
 * @param scrollSelector - CSS selector for the scroll container (default: ".messages-scroll-view")
 */
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = ".messages-scroll-view"
): void {
  const scrollContainer = document.querySelector(
    scrollSelector
  ) as HTMLElement | null

  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    const distanceFromBottom =
      scrollContainer.scrollHeight -
      scrollContainer.scrollTop -
      scrollContainer.clientHeight
    // Use REATTACH_THRESHOLD for consistency with ChatFeed's bottom detection
    wasAtBottom = distanceFromBottom < SCROLL_CONSTANTS.REATTACH_THRESHOLD
  }

  // Signal that sidebar is transitioning
  isSidebarTransitioning = true

  action()

  // Restore scroll position after layout settles
  // Triple RAF ensures the browser has painted the new layout and transitions have started
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = document.querySelector(
          scrollSelector
        ) as HTMLElement | null
        if (container) {
          if (wasAtBottom) {
            // User was at bottom, keep them at bottom
            container.scrollTop = container.scrollHeight
          } else {
            // User was scrolled up, restore absolute position
            container.scrollTop = savedScrollTop
          }
        }

        // Clear transitioning flag after one more frame for safety
        requestAnimationFrame(() => {
          isSidebarTransitioning = false
        })
      })
    })
  })
}
```

---

## Verification Checklist

- [ ] All high fixes implemented
- [ ] All medium fixes implemented
- [ ] Lint passes: `bun lint`
- [ ] Build succeeds: `bun run build`
- [ ] Manual testing:
  - [ ] TopBar brain button preserves scroll
  - [ ] "Show memory graph" from message preserves scroll
  - [ ] Sidebar toggle in middle of conversation preserves position
  - [ ] Sidebar toggle at bottom keeps user at bottom
  - [ ] No scroll flicker during streaming + sidebar toggle
  - [ ] View switching in sidebar doesn't affect ChatFeed scroll

---

## Risk Assessment

| Fix                         | Risk   | Mitigation                                    |
| --------------------------- | ------ | --------------------------------------------- |
| Shared utility creation     | Low    | Pure function, isolated scope                 |
| TopBar.tsx update           | Low    | Simple wrapper around existing setSidebarOpen |
| useMemoryNetwork.tsx update | Low    | Simple wrapper around existing setSidebarOpen |
| DesktopLayout.tsx refactor  | Medium | Remove local function, ensure all usages work |
| ChatFeed.tsx coordination   | Medium | Test streaming scenarios thoroughly           |
| View toggle preservation    | Low    | Optional, only if issues observed             |

---

_Plan created by Planner-ScrollKeeper_

---

## Review Results

**Reviewer**: Reviewer-ScrollKeeper
**Date**: 2026-01-18
**Overall Status**: ❌ Issues Remain - Build Failure

### Finding Status

| Finding                | Severity | Status       | Notes                                                                                            |
| ---------------------- | -------- | ------------ | ------------------------------------------------------------------------------------------------ |
| TopBar Brain Button    | High     | ✅ Fixed     | Import added at line 20, `withScrollPreservation` wrapper applied at line 34                     |
| showMemoryNetwork      | High     | ✅ Fixed     | Import added at line 16, `withScrollPreservation` wrapper applied at line 239                    |
| Scroll Ratio Algorithm | High     | ✅ Fixed     | DesktopLayout imports shared utility (line 38), uses absolute pixel preservation with triple RAF |
| Scroll System Conflict | High     | ❌ Not Fixed | Missing `getIsSidebarTransitioning` export causes build failure                                  |
| Double RAF Timing      | Medium   | ✅ Fixed     | Shared utility uses triple RAF (lines 39-55 in scroll-preservation.ts)                           |
| Sidebar View Toggle    | Low      | ❌ Not Fixed | Low priority, not implemented (acceptable)                                                       |

### Build Verification

```
$ bun run build
vite v7.3.1 building client environment for production...
transforming...
✓ 2284 modules transformed.
✗ Build failed in 3.47s
error during build:
[vite-plugin-pwa:build] There was an error during the build:
  src/components/ChatFeed.tsx (24:9): "getIsSidebarTransitioning" is not exported by "src/lib/scroll-preservation.ts", imported by "src/components/ChatFeed.tsx".
```

### Critical Issue: Missing Export

**Location**: `/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts`

The fix plan specified that `scroll-preservation.ts` should include:

1. A module-level `isSidebarTransitioning` flag
2. An exported `getIsSidebarTransitioning()` function
3. Setting `isSidebarTransitioning = true` before action
4. Setting `isSidebarTransitioning = false` after scroll restoration

**Current State**: The file only exports `withScrollPreservation` without the transitioning flag mechanism.

**ChatFeed.tsx Impact**: ChatFeed.tsx imports `getIsSidebarTransitioning` at line 24 and uses it in:

- `scrollToBottom` function (line 206)
- `forceScrollToBottom` function (line 242)
- RAF tick function (line 699)

This causes the build to fail.

### Required Fix

Add the missing transitioning flag to `scroll-preservation.ts`:

```typescript
// Add at module level
let isSidebarTransitioning = false

export function getIsSidebarTransitioning(): boolean {
  return isSidebarTransitioning
}

// Modify withScrollPreservation to set flag before action and clear after restoration
export function withScrollPreservation(
  action: () => void,
  scrollSelector: string = ".messages-scroll-view"
): void {
  // ... capture code ...

  isSidebarTransitioning = true // Add this
  action()

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        // ... restoration code ...

        // Clear flag after one more frame
        requestAnimationFrame(() => {
          isSidebarTransitioning = false // Add this
        })
      })
    })
  })
}
```

### Files Verified

1. **`/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts`** (NEW)
   - ✅ Created with `withScrollPreservation` function
   - ✅ Uses absolute pixel preservation (not ratio-based)
   - ✅ Uses `SCROLL_CONSTANTS.REATTACH_THRESHOLD` for bottom detection
   - ✅ Uses triple RAF for layout settling
   - ❌ Missing `isSidebarTransitioning` flag and `getIsSidebarTransitioning` export

2. **`/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx`**
   - ✅ Import added at line 20
   - ✅ `handleBrainClick` wraps `setSidebarOpen` in `withScrollPreservation` (line 34)

3. **`/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx`**
   - ✅ Import added at line 16
   - ✅ `showMemoryNetwork` wraps `setSidebarOpen` in `withScrollPreservation` (line 239)

4. **`/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx`**
   - ✅ Import added at line 38
   - ✅ Local `withScrollPreservation` removed (was lines 269-295)
   - ✅ Uses shared utility in `toggleCollapse` (line 446)
   - ✅ Uses shared utility in modal interception effect (line 304)

5. **`/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`**
   - ✅ Import added at line 24
   - ✅ Uses `getIsSidebarTransitioning()` check in `scrollToBottom` (line 206)
   - ✅ Uses `getIsSidebarTransitioning()` check in `forceScrollToBottom` (line 242)
   - ✅ Uses `getIsSidebarTransitioning()` check in RAF tick (line 699)
   - ❌ Build fails because the imported function doesn't exist

### Summary

4 out of 6 findings were correctly implemented:

- TopBar brain button now uses scroll preservation
- showMemoryNetwork now uses scroll preservation
- Scroll ratio algorithm replaced with absolute pixel preservation
- Double RAF upgraded to triple RAF

1 finding (Critical Priority 4 - Scroll System Conflict) was **partially implemented**:

- ChatFeed.tsx correctly imports and uses the flag
- BUT scroll-preservation.ts is missing the flag and export

1 finding (Low Priority 6 - Sidebar View Toggle) was not implemented (acceptable as low priority).

**Action Required**: Add `isSidebarTransitioning` flag and `getIsSidebarTransitioning` export to `/Users/peyton/code/ditto/ditto-app/src/lib/scroll-preservation.ts` to fix the build.

---

_Reviewed by Reviewer-ScrollKeeper_
