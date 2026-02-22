# Scroll-Keeper's Scroll Preservation Audit Report

**Auditor**: Scroll-Keeper
**Specialty**: Scroll State Preservation
**Date**: 2026-01-18
**Scope**: ChatFeed scroll preservation in DesktopLayout widescreen mode

---

## Executive Summary

The scroll preservation implementation in DesktopLayout is **well-intentioned but has significant architectural issues**. The `withScrollPreservation` helper uses a scroll-ratio-based approach that can cause scroll position drift, especially when the user is at or near the bottom of the conversation. Additionally, there are multiple code paths that toggle sidebar state WITHOUT using the scroll preservation helper, creating inconsistent behavior across different interaction patterns.

**Status**: Issues Found

---

## Findings

### Critical Issue 1: Scroll Ratio Preservation Algorithm Flawed for Bottom-Anchored Users

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` lines 269-295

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

**Problem**: The algorithm preserves scroll _ratio_ (position / maxScroll), not absolute position. When a user is at the bottom of the chat (ratio = 1.0), this works correctly. However, when the user is slightly above the bottom (e.g., ratio = 0.95), the sidebar toggle causes the `maxScroll` value to change (because viewport width changes affect line wrapping and content height). The restored position `0.95 * newMaxScroll` may not correspond to the same content position, causing visible scroll jump.

**Severity**: Medium - Users will notice content "jumping" when toggling sidebar, especially in long conversations with wrapped text.

---

### Critical Issue 2: TopBar Brain Button Does NOT Use Scroll Preservation

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx` lines 30-36

```typescript
const handleBrainClick = () => {
  if (isWidescreen()) {
    setSidebarOpen(!sidebarOpen())
  } else {
    modal.createOpenHandler(ModalIdEnum.memories)()
  }
}
```

**Problem**: The TopBar's brain button directly calls `setSidebarOpen(!sidebarOpen())` WITHOUT wrapping it in `withScrollPreservation`. This means clicking the brain icon in the TopBar to toggle the sidebar will cause scroll position loss, while clicking the collapse button in the resize handle (which uses `toggleCollapse()`) will preserve scroll position.

**Severity**: High - Inconsistent user experience: two ways to toggle sidebar produce different scroll behavior.

---

### Critical Issue 3: `showMemoryNetwork` Does NOT Use Scroll Preservation

**Location**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useMemoryNetwork.tsx` lines 227-252

```typescript
const showMemoryNetwork = (message: Memory) => {
  // ...
  if (isWidescreen) {
    context.setSidebarOpen(true)
  }
  // ...
}
```

**Problem**: When a user clicks "Show memory graph" on a chat message, `showMemoryNetwork` opens the sidebar directly without scroll preservation. This can cause the ChatFeed to jump when the sidebar opens.

**Severity**: Medium - Scroll jump when opening memory network from a message.

---

### Critical Issue 4: Sidebar View Toggle Buttons Do NOT Use Scroll Preservation

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` lines 592-635

```typescript
onClick={() => {
  triggerHaptic(HapticPattern.Light)
  setSidebarView("subjects")
  setCurrentRootMemory(null)
  userSelectedMemoryRef = null
}}
```

**Problem**: Switching between "Subjects", "Graph", and "Chats" views in the sidebar does not preserve ChatFeed scroll position. While the sidebar width doesn't change during view switches, the content change could trigger re-renders that affect scroll position in some edge cases.

**Severity**: Low - View switching doesn't change layout dimensions, so scroll should remain stable. However, the Suspense fallback during view transitions could theoretically cause brief layout shifts.

---

### Issue 5: Double RAF May Not Be Sufficient for All Layout Settle Scenarios

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` lines 283-294

```typescript
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    // ... restore scroll
  })
})
```

**Problem**: The double `requestAnimationFrame` pattern is a common technique to wait for DOM updates, but it may not be sufficient when:

1. CSS transitions are involved (the sidebar has `transition: all 0.2s`)
2. Suspense boundaries are resolving
3. Large DOM mutations are occurring

The WidescreenLayout.css shows comments like "No transitions - instant snap open/close" but there are still transitions on child elements like `.widescreen-resize-handle`.

**Severity**: Low - Most cases should work, but edge cases may still experience scroll drift.

---

### Issue 6: Potential Conflict Between Two Scroll Management Systems

**ChatFeed's Scroll Management** (`/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`):

- Uses `MutationObserver` for pagination scroll preservation
- Tracks `isDetachedFromBottomRef`, `lastManualScrollAtRef`
- Has complex auto-scroll logic with multiple timeouts and RAF loops
- Manages scroll state via `forceScrollToBottomRef`, `captureScrollPositionRef`

**DesktopLayout's Scroll Management**:

- Uses `withScrollPreservation` for sidebar toggle
- Uses DOM query `document.querySelector(".messages-scroll-view")` to access scroll container

**Problem**: DesktopLayout's scroll restoration could conflict with ChatFeed's scroll management, especially during streaming. If ChatFeed is in the middle of an auto-scroll operation when `withScrollPreservation` fires, the two systems could fight each other.

For example:

1. User toggles sidebar during message streaming
2. `withScrollPreservation` captures scroll position (e.g., ratio 0.98)
3. Sidebar toggles, layout changes
4. ChatFeed's streaming auto-scroll fires, sets `scrollTop = scrollHeight`
5. `withScrollPreservation`'s double-RAF fires, sets `scrollTop = 0.98 * maxScroll`
6. ChatFeed's next RAF tick fires, sets `scrollTop = scrollHeight` again
7. User sees scroll "flickering"

**Severity**: Medium-High - Race condition during streaming could cause visible scroll jitter.

---

## Positive Observations

### 1. Modal Interception Pattern Works Correctly

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` lines 297-346

The modal interception effect correctly uses `withScrollPreservation` when redirecting the memories modal to the sidebar:

```typescript
withScrollPreservation(() => {
  if (sidebarView() === "subjects" && sidebarOpen()) {
    setSidebarOpen(false)
  } else {
    setSidebarView("subjects")
    setSidebarOpen(true)
  }
})
```

### 2. Resize Handle Collapse Button Uses Scroll Preservation

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx` lines 551-561

```typescript
onClick={(e) => {
  e.stopPropagation()
  triggerHaptic(HapticPattern.Light)
  toggleCollapse()
}}
```

The collapse button in the resize handle correctly uses `toggleCollapse()` which wraps `setSidebarOpen` in `withScrollPreservation`.

### 3. ChatFeed Has Robust Pagination Scroll Preservation

The ChatFeed component uses a sophisticated MutationObserver-based approach for pagination:

- Captures `scrollHeight` and `scrollTop` synchronously before fetch
- Observes DOM mutations to detect when content is prepended
- Restores scroll position by calculating height difference
- Uses module-level state to persist across potential component remounts

### 4. CSS Prevents Horizontal Scroll Leak

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.css` lines 49-51

```css
.messages-container {
  overflow-x: hidden; /* Prevent horizontal scroll leak */
}
```

### 5. Follow Button Positioning is Properly Scoped

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.css` lines 103-108

```css
.widescreen-chat-content .messages-container .follow-button {
  position: absolute;
  bottom: 90px;
  right: 20px;
}
```

The follow button switches from `position: fixed` to `position: absolute` in widescreen mode, ensuring it stays within the chat area rather than overlapping the sidebar.

---

## Recommendations

### Priority 1: Unify Sidebar Toggle Entry Points

All sidebar toggle operations should use `withScrollPreservation`:

1. **TopBar.tsx**: Wrap `setSidebarOpen(!sidebarOpen())` in a scroll-preserving helper
2. **useMemoryNetwork.tsx**: Export `withScrollPreservation` from DesktopLayout or create a shared utility, and use it in `showMemoryNetwork`

### Priority 2: Improve Scroll Ratio Algorithm

Consider using absolute pixel preservation instead of ratio-based for users who are NOT at the bottom:

```typescript
const withScrollPreservation = (action: () => void) => {
  const scrollContainer = document.querySelector(
    ".messages-scroll-view"
  ) as HTMLElement | null
  let savedScrollTop = 0
  let wasAtBottom = false

  if (scrollContainer) {
    savedScrollTop = scrollContainer.scrollTop
    const distanceFromBottom =
      scrollContainer.scrollHeight -
      scrollContainer.scrollTop -
      scrollContainer.clientHeight
    wasAtBottom = distanceFromBottom < 50 // REATTACH_THRESHOLD
  }

  action()

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const container = document.querySelector(
        ".messages-scroll-view"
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

### Priority 3: Coordinate with ChatFeed's Scroll System

Add a mechanism to pause ChatFeed's auto-scroll during sidebar transitions:

1. Create a shared signal `isSidebarTransitioning`
2. Set it to `true` before `action()` in `withScrollPreservation`
3. Set it to `false` after scroll restoration
4. In ChatFeed, check this signal in auto-scroll logic and skip if transitioning

### Priority 4: Consider Using CSS `scroll-behavior: auto` During Transitions

Temporarily disable smooth scrolling during sidebar transitions to ensure instant position restoration without animation conflicts.

### Priority 5: Add Integration Tests

Create automated tests that:

1. Open sidebar while at various scroll positions
2. Toggle sidebar during streaming
3. Rapid toggle sidebar multiple times
4. Toggle via TopBar vs collapse button and verify identical behavior

---

_Report by Scroll-Keeper - "Every pixel of scroll matters"_
