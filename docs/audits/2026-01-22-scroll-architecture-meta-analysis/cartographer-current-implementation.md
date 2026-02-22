# Cartographer: Current ChatFeed Implementation Analysis

**Date:** 2026-01-22
**Branch:** `claude/react-to-solidjs-migration-kAo2L`
**Analyst:** Cartographer (Implementation Specialist)

---

## Executive Summary

The current scroll architecture uses **normal column layout** (`flex-direction: column`) with geometry-based scroll management. The system is designed around the "No Autoscroll" paradigm where user scroll always wins during streaming.

---

## Architecture Overview

### Display Flow

- **CSS Flow**: `flex-direction: column` (NOT column-reverse)
- **DOM Order**: Messages array reversed in code to display oldest-first
- **Scroll Origin**: Natural scrolling - `scrollTop = 0` is visual top

### Container Hierarchy

```
.chat-feed-container (flex column, height: 100%, overflow: hidden)
  → CustomScrollToBottom wrapper
    → .messages-container (flex column, height: 100%, overflow-y: hidden)
      → .messages-scroll-view (flex column, height: 100%, overflow-y: auto)
        → .messages-list (padding-bottom: var(--gesture-buffer))
          → LoadMoreButton (at visual top)
          → ServerMessages (message pairs)
          → SendMessage (sticky bottom)
```

---

## Key Components

### 1. CustomScrollToBottom.tsx (183 lines)

**Location:** `src/components/CustomScrollToBottom.tsx`

**Design Invariants (from code comments):**

- NO auto-scroll during streaming - user scroll always wins
- NO "stickiness" logic - pure geometry check for button visibility
- Browser scroll anchoring DISABLED (`overflow-anchor: none`)

**Responsibilities:**

1. Initial scroll to bottom after content loads (runs once)
2. Show scroll-to-bottom button when: overflow exists AND user scrolled away from bottom
3. Handle user-triggered scroll-to-bottom on button click
4. Handle mobile keyboard offset for button positioning

**Core Logic:**

```typescript
// Geometry check - button visible when NOT at bottom
const distanceFromBottom = scrollHeight - scrollTop - clientHeight
const isAtBottom = distanceFromBottom < DISTANCE_FROM_BOTTOM_TOLERANCE
setShowScrollToBottom(hasOverflow && !isAtBottom)
```

### 2. ChatFeed.tsx (390 lines)

**Location:** `src/components/ChatFeed.tsx`

**Scroll Features:**

**A. Pagination Scroll Preservation (lines 42-92):**

```typescript
let scrollPreservationData: { scrollHeight: number; scrollTop: number } | null =
  null

// Before fetch
scrollPreservationData = {
  scrollHeight: scrollContainer.scrollHeight,
  scrollTop: scrollContainer.scrollTop,
}

// After fetch (in createEffect)
const heightDelta =
  scrollContainer.scrollHeight - scrollPreservationData.scrollHeight
scrollContainer.scrollTop = scrollPreservationData.scrollTop + heightDelta
```

**B. ChatGPT-Style Slide-Up (lines 94-137):**

```typescript
createEffect(
  on(
    () => streamingAssistant()?.pendingMessageId,
    (pendingId, prevPendingId) => {
      if (pendingId && !prevPendingId) {
        // Scroll user message mostly out of view
        const userMessageRect = userMessage.getBoundingClientRect()
        const currentBottomFromTop = userMessageRect.bottom - containerRect.top
        const desiredBottomFromTop =
          SCROLL_CONSTANTS.USER_MESSAGE_VISIBLE_SLIVER // 80px
        const scrollNeeded = currentBottomFromTop - desiredBottomFromTop
        scrollContainer.scrollTo({
          top: scrollContainer.scrollTop + scrollNeeded,
          behavior: "smooth",
        })
      }
    }
  )
)
```

**C. Monotonic Gesture Buffer (lines 273-286):**

```typescript
let bufferActivated = false

createEffect(() => {
  if (props.isStreaming && !bufferActivated && containerRef) {
    containerRef.style.setProperty(
      "--gesture-buffer",
      "clamp(320px, 50vh, 640px)"
    )
    bufferActivated = true // Never unset
  }
})
```

### 3. ChatFeed.css (160 lines)

**Location:** `src/components/ChatFeed.css`

**Critical CSS Properties:**

```css
.messages-scroll-view {
  overflow-anchor: none; /* DISABLED - prevents fighting with JS scroll */
  flex-direction: column; /* Normal flow, not column-reverse */
}

.messages-list {
  padding-bottom: var(--gesture-buffer, 0); /* Activated on first stream */
}

.follow-button {
  touch-action: none; /* Don't interfere with scrolling gestures */
  pointer-events: auto;
}
```

### 4. constants.ts

**Location:** `src/components/ChatFeed/constants.ts`

| Constant                           | Value | Purpose                                   |
| ---------------------------------- | ----- | ----------------------------------------- |
| `DISTANCE_FROM_BOTTOM_TOLERANCE`   | 150px | "At bottom" detection threshold           |
| `USER_MESSAGE_VISIBLE_SLIVER`      | 80px  | User message kept visible during slide-up |
| `MIN_KEYBOARD_HEIGHT`              | 200px | Mobile keyboard detection threshold       |
| `KEYBOARD_HEIGHT_CHANGE_THRESHOLD` | 50px  | Keyboard handling debounce                |

---

## Streaming Architecture

### Message Flow

1. **Optimistic User Message** - Added to cache immediately (stable DOM)
2. **Streaming Assistant Response** - Rendered with `isOptimistic={true}`
3. **Finalization** - Assistant message replaces streaming version

### Stream Detection (SendMessage.tsx)

```typescript
// Two separate signals - crucial distinction!
const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false) // THIS device SSE
const [isWaitingForResponse, setIsWaitingForResponse] = createSignal(false) // UI state

// Query polling continues when !isLocalStreamActive
enabled: !!authUser()?.uid && !isLocalStreamActive()
```

**Why Separate States?**

- `isLocalStreamActive`: True when THIS device has active SSE connection
- `isWaitingForResponse`: UI loading state (could be from polling detection)
- Allows cross-device stream detection via 4-second polling

---

## What's NOT in the Current Implementation

### No Spacer or ResizeObserver

**Why not needed:**

- Normal column flow means content grows downward (away from scroll origin)
- Scroll position is structurally stable during streaming
- Code comment (line 312): "No spacer or ResizeObserver needed"

### No column-reverse

**Explicitly rejected:**

- Column-reverse causes scroll anchoring compensation when content grows upward
- Creates phantom jumps during DOM mutations
- Current code uses standard column with JS array reversal

---

## Verified Current State

| Feature                        | Status | Implementation                              |
| ------------------------------ | ------ | ------------------------------------------- |
| Normal column layout           | ✅     | `flex-direction: column` in CSS             |
| Messages reversed in JS        | ✅     | `messages().slice().reverse()`              |
| overflow-anchor disabled       | ✅     | `overflow-anchor: none`                     |
| Monotonic Gesture Buffer       | ✅     | Add once on first stream, never remove      |
| Slide-Up Scroll                | ✅     | User message bottom → viewport top - 80px   |
| No autoscroll during streaming | ✅     | Button-only, user-triggered                 |
| Pagination scroll preservation | ✅     | Capture before, restore after               |
| Cross-device stream detection  | ✅     | 4-second polling when local stream inactive |

---

## Design Philosophies

1. **Geometry-Based Over State-Based** - Uses `getBoundingClientRect()` and pixel math
2. **No Auto-Scroll During Streaming** - User scroll always wins
3. **Separation of Concerns** - Local stream detection separate from UI loading state
4. **Progressive Enhancement** - Gesture buffer activates only on first stream
5. **Cross-Device Awareness** - Polling detects activity from other devices/tabs

---

_Cartographer analysis complete. Current implementation verified against codebase._
