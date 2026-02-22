# Ditto vs ChatGPT Scroll Architecture Analysis

**Author**: Claude Agent (Reverse Engineering)\
**Date**: 2026-01-19\
**Topics Covered**: Scroll behavior comparison, DOM structure, CSS properties, layout differences

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Test Results](#test-results)
- [DOM Structure Comparison](#dom-structure-comparison)
- [CSS Properties Comparison](#css-properties-comparison)
- [Scroll Behavior Comparison](#scroll-behavior-comparison)
- [Key Issues Found](#key-issues-found)
- [Recommendations](#recommendations)

---

## Executive Summary

This report documents a live reverse-engineering comparison between ChatGPT's scroll architecture and Ditto's current implementation (uncommitted changes on `claude/react-to-solidjs-migration-kAo2L` branch).

**Critical Finding**: Ditto's scroll anchoring is **not working as expected**. When a user sends a message:

- **ChatGPT**: Automatically scrolls to show new content, user message scrolls off top
- **Ditto**: No scroll occurs, scrollTop stays fixed, new message appears below viewport

The implementation relies on `overflow-anchor: auto` but is missing the scroll-to-bottom trigger when new messages are sent.

[back to top](#table-of-contents)

---

## Test Results

### Test 1: Send Long User Message

| Metric                          | ChatGPT                                     | Ditto               |
| ------------------------------- | ------------------------------------------- | ------------------- |
| Pre-send scrollTop              | 6204                                        | 6586                |
| Post-send scrollTop             | 7262 (changed)                              | 6586 (unchanged!)   |
| Scroll events fired             | 28                                          | 0                   |
| scrollTo() calls                | 0                                           | 0                   |
| scrollIntoView() calls          | 0                                           | 0                   |
| User message visible after send | Partially (scrolls off as response streams) | No (below viewport) |

### Test 2: Scroll API Interception

Both ChatGPT and Ditto show **0 JavaScript scroll API calls**. However:

- **ChatGPT**: Browser's CSS scroll anchoring automatically adjusts scrollTop during streaming
- **Ditto**: No automatic scroll adjustment occurs

### Test 3: User Message Visibility During Streaming

| Timing           | ChatGPT         | Ditto                        |
| ---------------- | --------------- | ---------------------------- |
| Just sent        | Fully visible   | Below viewport (not visible) |
| During streaming | Scrolls off top | N/A (no scrolling)           |
| After completion | 0% visible      | Still below viewport         |

[back to top](#table-of-contents)

---

## DOM Structure Comparison

### ChatGPT Structure

```
div.@w-sm/main (SCROLL CONTAINER)
├── overflow-y: auto
├── flex, flex-col
│
└── main
    └── div.group/thread.flex.flex-col.min-h-full
        └── div.composer-parent.flex.flex-1.flex-col
            │
            ├── div (MESSAGES AREA) - flex-grow: 1
            │   ├── div.h-px.absolute.top-0 (TOP ANCHOR - 1px)
            │   ├── div.flex.flex-col.pb-25 (MESSAGE LIST, padding-bottom: 100px)
            │   └── div.h-px.absolute.bottom-0 (BOTTOM ANCHOR - 1px)
            │
            └── div.sticky.bottom-0 (COMPOSER) ← STICKY!
                └── position: sticky; bottom: 0
```

### Ditto Structure

```
div.widescreen-layout (FIXED FULL VIEWPORT)
├── position: fixed; inset: 0
│
└── main.widescreen-chat-content (FLEX COLUMN)
    ├── display: flex; flex-direction: column
    │
    ├── header.top-bar (height: 81px)
    │
    ├── div.chat-feed-container (flex: 1)
    │   └── div.messages-scroll-view (SCROLL CONTAINER)
    │       ├── overflow-y: auto
    │       ├── overflow-anchor: auto
    │       ├── padding-bottom: 100px
    │       │
    │       ├── LoadMoreButton
    │       └── message-pair divs...
    │
    └── footer (height: 129px) ← STATIC POSITION!
        └── position: static (NOT sticky!)
```

### Key Structural Differences

| Aspect               | ChatGPT                       | Ditto                         |
| -------------------- | ----------------------------- | ----------------------------- |
| Composer position    | `sticky bottom-0`             | `static`                      |
| Layout approach      | Sticky composer inside scroll | Flex column with fixed footer |
| 1px anchor elements  | Yes (top & bottom)            | No                            |
| Message list padding | `pb-25` (100px)               | `padding-bottom: 100px` (CSS) |
| Composer overlap     | `-mb-28px` on messages        | No overlap                    |

[back to top](#table-of-contents)

---

## CSS Properties Comparison

### Scroll Container Properties

| Property           | ChatGPT  | Ditto   |
| ------------------ | -------- | ------- |
| `overflow-y`       | `auto`   | `auto`  |
| `overflow-anchor`  | `auto`   | `auto`  |
| `scroll-behavior`  | `auto`   | `auto`  |
| `scroll-snap-type` | `none`   | `none`  |
| `display`          | `flex`   | `block` |
| `flex-direction`   | `column` | N/A     |

### Composer/Input Positioning

| Property               | ChatGPT                 | Ditto                       |
| ---------------------- | ----------------------- | --------------------------- |
| `position`             | `sticky`                | `static`                    |
| `bottom`               | `0`                     | `auto`                      |
| Container relationship | Inside scroll container | Sibling to scroll container |

[back to top](#table-of-contents)

---

## Scroll Behavior Comparison

### How ChatGPT Achieves Auto-Scroll

1. **Composer is INSIDE the scroll container** with `position: sticky; bottom: 0`
2. When new content is added at the bottom, the scroll container grows
3. Browser's `overflow-anchor: auto` keeps visible content anchored
4. Sticky composer stays at viewport bottom as content grows
5. Result: User sees new content streaming, old content scrolls up naturally

### Why Ditto's Scroll Anchoring Fails

1. **Composer is OUTSIDE the scroll container** (sibling in flex layout)
2. When new content is added, scroll container height increases
3. But scrollTop doesn't change (content goes below viewport)
4. User doesn't see the new message without manual scrolling

### The Missing Piece

Ditto's `CustomScrollToBottom` only scrolls to bottom **on mount** (lines 92-97):

```typescript
createEffect(() => {
  if (scrollContainerRef) {
    scrollContainerRef.scrollTop = scrollContainerRef.scrollHeight
  }
})
```

**There's no scroll-to-bottom when `hasOptimisticMessages` changes!**

[back to top](#table-of-contents)

---

## Key Issues Found

### Issue 1: No Scroll-to-Bottom on New Message

**Problem**: When a user sends a message, scrollTop stays fixed. The new message appears below the viewport.

**Root Cause**: `CustomScrollToBottom` doesn't react to `hasOptimisticMessages` prop changes.

**Evidence**:

- Pre-send scrollTop: 6586
- Post-send scrollTop: 6586 (unchanged)
- 0 scroll events fired

### Issue 2: Footer is Not Sticky

**Problem**: The SendMessage component uses `position: static` instead of `position: sticky; bottom: 0`.

**Impact**: Can't use the ChatGPT-style architecture where composer stays at bottom while content scrolls.

**ChatGPT approach**:

```css
.composer {
  position: sticky;
  bottom: 0;
}
```

**Ditto current approach**:

```css
footer {
  position: static; /* Lives in flex column outside scroll container */
}
```

### Issue 3: Missing 1px Anchor Elements

**Problem**: ChatGPT has invisible 1px anchor elements at top and bottom of the message list. Ditto doesn't have these.

**ChatGPT**:

```html
<div class="pointer-events-none h-px w-px absolute top-0"></div>
<!-- messages -->
<div class="pointer-events-none h-px w-px absolute bottom-0"></div>
```

### Issue 4: Sidebar Scroll State Connection

**Observation**: The sidebar (`div.flex-1.overflow-y-auto`) has its own scroll state. During testing, no sidebar scroll events fired when chat scroll changed. The connection between them (mentioned by user) wasn't observed - may need further investigation.

[back to top](#table-of-contents)

---

## Recommendations

### Option A: Fix Current Architecture (Minimal Changes)

Add scroll-to-bottom trigger when `hasOptimisticMessages` changes:

```typescript
// In CustomScrollToBottom.tsx
createEffect(() => {
  if (props.hasOptimisticMessages && scrollContainerRef) {
    scrollContainerRef.scrollTop = scrollContainerRef.scrollHeight
  }
})
```

**Pros**: Minimal code change
**Cons**: Doesn't adopt ChatGPT's superior sticky architecture

### Option B: Adopt ChatGPT Architecture (Recommended)

1. Move composer INSIDE the scroll container
2. Use `position: sticky; bottom: 0` for composer
3. Add 1px anchor elements
4. Remove the flex column layout for chat content

```html
<div class="messages-scroll-view">
  <div class="messages">
    <!-- messages here -->
  </div>
  <div class="composer sticky bottom-0">
    <!-- input here -->
  </div>
</div>
```

**Pros**:

- Matches ChatGPT's proven architecture
- Browser handles scroll anchoring automatically
- No JavaScript scroll manipulation needed

**Cons**:

- Larger refactor
- Need to handle infinite scroll differently (LoadMoreButton at top)

### Option C: Hybrid Approach

Keep current flex layout but add proper scroll-to-bottom behavior:

1. Add effect that scrolls to bottom when new message is sent
2. Add spacer mechanism (from original implementation) for user message anchoring
3. Keep footer outside scroll container

[back to top](#table-of-contents)

---

## Raw Data

### Ditto Scroll Container Analysis

```javascript
{
  scrollTop: 6586,
  scrollHeight: 8578,
  clientHeight: 700,
  maxScroll: 7878,
  distanceFromBottom: 1292,  // NOT at bottom!
  overflowAnchor: "auto"
}
```

### Ditto Layout Structure

```javascript
{
  mainLayout: {
    class: "widescreen-layout fixed inset-0 flex h-svh overflow-hidden",
    position: "fixed"
  },
  chatContent: {
    class: "widescreen-chat-content",
    display: "flex",
    flexDirection: "column",
    height: 910
  },
  footer: {
    position: "static",  // NOT sticky!
    height: 129
  }
}
```

### Children of Scroll Container

```javascript
;[
  { class: "flex items-center justify-center py-3", height: 60 }, // LoadMoreButton
  { class: "message-pair", height: 434 },
  { class: "message-pair", height: 1984 },
  { class: "message-pair", height: 2127 },
  { class: "message-pair", height: 1621 },
  { class: "message-pair", height: 1012 },
  { class: "message-pair", height: 1240 }, // Latest message pair
]
// No spacer element present
```

[back to top](#table-of-contents)
