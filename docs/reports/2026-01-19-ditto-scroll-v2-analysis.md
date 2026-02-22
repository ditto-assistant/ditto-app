# Ditto Scroll Architecture Analysis v2

**Author**: Claude Agent (Instrumented Testing)\
**Date**: 2026-01-19\
**Branch**: `claude/react-to-solidjs-migration-kAo2L` (post-edit)\
**Topics Covered**: Scroll behavior comparison, sticky composer, opacity issues, user message anchoring

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Critical Issues Found](#critical-issues-found)
- [Test Results Comparison](#test-results-comparison)
- [Detailed Analysis](#detailed-analysis)
- [Recommendations](#recommendations)

---

## Executive Summary

This report documents instrumented testing of Ditto's updated scroll implementation compared to ChatGPT. Two critical issues were identified:

### Issue #1: SendMessage "Peeking" Effect

The sticky SendMessage component uses **80% opacity background** (`bg-background/80`), causing chat messages to visibly "peek through" underneath. ChatGPT uses **100% solid background** with no transparency.

### Issue #2: User Message Scroll-to-Top Not Working

The intended behavior of snapping user message bottom to viewport top is **not occurring**. When a message is sent:

- **Expected**: User message bottom positioned at viewport top (~16px padding)
- **Actual**: User message appears below existing content with minimal scroll adjustment (18px)

[back to top](#table-of-contents)

---

## Critical Issues Found

### Issue #1: Transparent SendMessage Background

**Problem**: Messages visibly "peek through" the SendMessage component.

**Root Cause**: Ditto's sticky composer uses semi-transparent background:

```css
/* Ditto - PROBLEMATIC */
.sticky.bottom-0 {
  background: oklab(0.182203... / 0.8); /* 80% opacity! */
  backdrop-filter: blur(12px);
}

/* ChatGPT - CORRECT */
.sticky.bottom-0 {
  background: rgb(24, 24, 24); /* 100% solid */
  backdrop-filter: none;
}
```

**Visual Evidence**: Screenshot shows teal user message bar visible above the SendMessage input area.

**Fix Required**: Change `bg-background/80` to `bg-background` (100% opacity).

---

### Issue #2: User Message Not Anchoring to Top

**Problem**: When sending a message, the user message does NOT snap to the top of the viewport.

**Test Results**:

| Metric                                        | Expected                     | Actual              |
| --------------------------------------------- | ---------------------------- | ------------------- |
| User message bottom relative to container top | ~16px                        | 771px               |
| Scroll events fired                           | Multiple                     | 1                   |
| scrollTop change                              | Large (to position user msg) | 18px                |
| User message visible after send               | Partially (at top)           | No (below viewport) |

**Root Cause**: The scroll-to-user-message logic is either:

1. Not being triggered
2. Being triggered but not executing correctly
3. Being overridden by something else

---

## Test Results Comparison

### Send Long Message Test

| Metric                           | ChatGPT                    | Ditto                          |
| -------------------------------- | -------------------------- | ------------------------------ |
| Pre-send scrollTop               | 0                          | 6632                           |
| Post-send scrollTop              | 0 (grew naturally)         | 6650 (+18px only!)             |
| Scroll events during streaming   | 0 (browser handles)        | 1                              |
| User message position after send | top: 64px (visible at top) | bottom: 852px (below viewport) |
| scrollTo() API calls             | 0                          | 0                              |

### Sticky Composer Background

| Property                 | ChatGPT                   | Ditto                            |
| ------------------------ | ------------------------- | -------------------------------- |
| `background-color`       | `rgb(24, 24, 24)` (solid) | `oklab(... / 0.8)` (80% opacity) |
| `backdrop-filter`        | `none`                    | `blur(12px)`                     |
| `opacity`                | `1`                       | `1`                              |
| Content visible through? | No                        | **Yes (peeking issue)**          |

### Layout Structure

| Aspect                        | ChatGPT             | Ditto                          |
| ----------------------------- | ------------------- | ------------------------------ |
| Sticky composer inside scroll | Yes                 | Yes (correct!)                 |
| Sticky position               | `sticky; bottom: 0` | `sticky; bottom: 0` (correct!) |
| Background solid              | Yes                 | **No (80% opacity)**           |
| 1px anchor elements           | Yes                 | No                             |

---

## Detailed Analysis

### What ChatGPT Does

1. **On message send**: User message appears at top of content area
2. **During streaming**: Content grows downward, browser scroll anchoring keeps view stable
3. **As content exceeds viewport**: User message naturally scrolls off top as new content fills viewport
4. **Composer**: Solid background, no content peeking through

ChatGPT does **NOT** artificially snap user message to viewport top. They let browser's natural `overflow-anchor: auto` handle positioning.

### What Ditto Does (Current Behavior)

1. **On message send**: User message appears but scroll barely changes (18px)
2. **User message**: Ends up below the viewport, not visible
3. **Composer**: Semi-transparent background lets messages peek through

### Expected Ditto Behavior (Per Original Report)

The original report stated Ditto should:

1. Position user message BOTTOM at viewport TOP (16px padding)
2. Use spacer to fill remaining viewport
3. Shrink spacer as assistant response grows

**This behavior is NOT occurring.**

---

## Scroll Container Analysis

### Ditto DOM Structure (Current)

```
div.messages-scroll-view (SCROLL CONTAINER)
├── overflow-y: auto
├── overflow-anchor: auto
├── padding-bottom: 16px
│
├── div.flex.py-3 (Load More Button)
├── div.message-pair (older messages...)
├── div.message-pair
├── div.message-pair (LATEST - contains user msg we just sent)
│
└── div.sticky.bottom-0 (SendMessage) ← INSIDE scroll container (correct!)
    ├── position: sticky
    ├── bottom: 0
    └── background: 80% opacity (WRONG!)
```

### Key Observation

The sticky composer IS inside the scroll container (matching ChatGPT pattern). However:

1. Background opacity is wrong (80% vs 100%)
2. User message scroll anchoring is not working

---

## Console Data Captured

### Ditto - After Sending Message

```javascript
{
  scrollState: {
    preScrollTop: 6632,
    postScrollTop: 6650,  // Only 18px change!
    scrollHeight: 8444,
    clientHeight: 829
  },
  userMessagePosition: {
    top: 780,
    bottom: 852,
    bottomRelativeToContainerTop: 771,  // Should be ~16!
    isBottomNearTop: false
  },
  scrollEventsCount: 1
}
```

### ChatGPT - After Sending Message

```javascript
{
  scrollState: {
    preScrollTop: 0,
    currentScrollTop: 0,
    scrollHeight: 962,
    clientHeight: 962
  },
  latestUserMessage: {
    top: -72,  // Naturally scrolled off as content grew
    bottom: 48,
    isPartiallyVisible: true
  },
  scrollEventsCount: 0  // Browser handles it automatically
}
```

---

## Recommendations

### Fix #1: Solid Background (Quick Fix)

Change the SendMessage sticky container from:

```tsx
class="sticky bottom-0 z-20 bg-background/80 backdrop-blur-md"
```

To:

```tsx
class="sticky bottom-0 z-20 bg-background"
```

Or if blur effect is desired, use solid background with blur on a pseudo-element.

### Fix #2: Adopt ChatGPT's Browser-Native Scroll Anchoring (DECIDED)

**Decision**: Simplify to ChatGPT's approach - rely entirely on browser's native `overflow-anchor: auto`.

**Rationale**:

- ChatGPT uses **zero JavaScript scroll manipulation** and it works smoothly
- Browser's native scroll anchoring is well-optimized and handles edge cases
- Removes complexity from our codebase
- User message naturally scrolls off top as response streams (acceptable UX)

**Implementation**:

1. Remove any custom scroll-to-user-message logic
2. Remove spacer mechanism if present
3. Ensure `overflow-anchor: auto` is set on scroll container (already done)
4. Let browser handle all scroll positioning automatically

**What this means for UX**:

- User message appears at bottom of existing content when sent
- As assistant response streams, content grows downward
- User message naturally scrolls off top as viewport fills with response
- This matches ChatGPT's behavior exactly

### Fix #3: Add Solid Background Behind Blur (Alternative)

If blur effect is needed:

```tsx
<div class="sticky bottom-0 z-20">
  <div class="absolute inset-0 bg-background" /> {/* Solid background layer */}
  <div class="relative bg-background/80 backdrop-blur-md">
    {/* SendMessage content */}
  </div>
</div>
```

---

## Raw Test Data

### Ditto Sticky Component Analysis

```javascript
{
  stickyComponent: {
    position: "sticky",
    bottom: "0px",
    background: "oklab(0.182203 0.0000082776 0.00000365078 / 0.8)",  // 80%!
    opacity: "1",
    backdropFilter: "blur(12px)",
    height: 129
  }
}
```

### ChatGPT Sticky Component Analysis

```javascript
{
  composerAnalysis: {
    position: "sticky",
    bottom: "0px",
    background: "rgb(24, 24, 24)",  // 100% solid
    opacity: "1",
    backdropFilter: "none"
  }
}
```

---

## Conclusion

Two fixes needed:

1. **Immediate**: Change SendMessage background to 100% solid (remove `/80` from `bg-background/80`)
2. **Simplify**: Adopt ChatGPT's approach - remove custom scroll anchoring, rely on browser's native `overflow-anchor: auto`

**Decision**: We will use browser-native scroll anchoring like ChatGPT. This means:

- No JavaScript scroll manipulation
- No spacer mechanism
- User message naturally scrolls off top as response streams
- Simpler, more reliable code

The current implementation has the correct structure (sticky inside scroll container). After fixing the background opacity and removing custom scroll logic, it should match ChatGPT's behavior.

[back to top](#table-of-contents)
