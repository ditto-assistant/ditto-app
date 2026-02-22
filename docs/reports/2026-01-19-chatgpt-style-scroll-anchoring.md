# ChatGPT-Style Scroll Anchoring Implementation

**Author**: Peyton-Spencer\
**Date**: 2026-01-19\
**Topics Covered**: Scroll behavior, SolidJS reactivity, DOM measurements, ResizeObserver, spacer animation

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [ChatGPT Reverse Engineering](#chatgpt-reverse-engineering)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Implemented ChatGPT-style scroll anchoring in the ChatFeed component. When a user sends a message, the user message BOTTOM is positioned at the viewport TOP (with 16px padding), effectively cutting off most of the user message above the viewport. This maximizes space for the AI response to stream in. A spacer div fills the remaining viewport, shrinking via ResizeObserver as the assistant response grows, then animating to 0 when streaming completes.

The implementation required extensive debugging to resolve intermittent spacer creation failures caused by SolidJS's Show block re-rendering behavior. The fix involved tracking spacer creation by message ID at the component level rather than within the Show block scope.

[back to top](#table-of-contents)

---

## ChatGPT Reverse Engineering

**Date**: 2026-01-19 (live instrumentation via Chrome MCP)

This section documents the actual scroll architecture used by ChatGPT, discovered through JavaScript instrumentation and DOM analysis.

### DOM Structure

```
div.@w-sm/main (SCROLL CONTAINER)
├── overflow-y: auto
├── flex, flex-col
├── overflow-anchor: auto (browser default)
│
└── header
└── main.min-h-0.flex-1
    └── div.group/thread.flex.flex-col.min-h-full
        └── div.composer-parent.flex.flex-1.flex-col
            │
            ├── div (MESSAGES AREA) - flex-grow: 1
            │   ├── div.pointer-events-none.h-px.w-px.absolute.top-0 (TOP ANCHOR)
            │   │
            │   ├── div.flex.flex-col.text-sm.pb-25 (MESSAGE LIST)
            │   │   ├── padding-bottom: 100px
            │   │   ├── article[data-message-author-role="user"]
            │   │   └── article[data-message-author-role="assistant"]
            │   │
            │   └── div.pointer-events-none.h-px.w-px.absolute.bottom-0 (BOTTOM ANCHOR)
            │
            └── div.sticky.bottom-0 (COMPOSER)
                ├── position: sticky
                └── bottom: 0
```

### Key CSS Properties

| Element            | Property                      | Value             | Purpose                                |
| ------------------ | ----------------------------- | ----------------- | -------------------------------------- |
| Scroll container   | `overflow-y`                  | `auto`            | Enable scrolling                       |
| Scroll container   | `overflow-anchor`             | `auto`            | Browser CSS scroll anchoring (default) |
| Scroll container   | `scroll-snap-type`            | `none`            | NOT using CSS scroll-snap              |
| Message list       | `padding-bottom`              | `100px` (`pb-25`) | Space at bottom of messages            |
| Composer           | `position`                    | `sticky`          | Stays at viewport bottom               |
| Composer           | `bottom`                      | `0`               | Anchored to bottom                     |
| Messages container | `-mb-(--composer-overlap-px)` | `-28px`           | Overlaps with composer                 |
| 1px anchors        | `pointer-events-none`         | -                 | Invisible anchor points                |

### JavaScript Scroll Behavior

**Critical Finding**: ChatGPT does NOT use JavaScript scroll APIs!

- **0 `scrollTo()` calls** detected during streaming
- **0 `scrollIntoView()` calls** detected during streaming
- **0 `scrollTop` setter calls** detected during streaming

Instead, ChatGPT relies on:

1. **Browser's native CSS scroll anchoring** (`overflow-anchor: auto`)
2. **Flexbox layout** with `flex-grow: 1` on messages area
3. **Sticky positioning** for the composer

### Scroll Anchoring Behavior

The browser's native `overflow-anchor: auto` works as follows:

1. Browser picks an "anchor node" - typically the first visible element in the scroll container
2. When content is added (streaming), the browser adjusts `scrollTop` to keep the anchor node in the same viewport position
3. This happens automatically without JavaScript

**During streaming**:

- Content grows at the bottom
- Browser adjusts scroll position to keep visible content stable
- New content appears at the bottom, pushing scroll position down

### User Message Visibility During Streaming

**Finding**: Long user messages DO scroll off the viewport.

Test performed with a ~150 word user message:

| Timing                   | User Message Visibility         |
| ------------------------ | ------------------------------- |
| Just sent                | Fully visible                   |
| During streaming (early) | Partially visible at top        |
| During streaming (late)  | 0% visible (fully scrolled off) |
| After completion         | 0% visible (at scroll bottom)   |

**ChatGPT does NOT try to keep the user message visible.** They prioritize showing the streaming response.

### 1px Anchor Elements

ChatGPT includes two invisible 1px elements:

```html
<div class="pointer-events-none h-px w-px absolute top-0"></div>
<!-- ... message list ... -->
<div class="pointer-events-none h-px w-px absolute bottom-0"></div>
```

These appear to be measurement/anchor points for scroll calculations, but further investigation would be needed to confirm their exact purpose.

### Mutation Analysis

During a single streaming response, observed:

- **675+ DOM mutations** (childList changes)
- **28 scroll events** (fired by browser, not JS)
- Mutations target: `DIV.markdown`, `TD`, `DIV.sr-only`, etc.

### Comparison: ChatGPT vs Our Implementation

| Aspect                 | ChatGPT                                      | Our Implementation                              |
| ---------------------- | -------------------------------------------- | ----------------------------------------------- |
| Scroll method          | CSS `overflow-anchor: auto` (browser native) | JavaScript + spacer                             |
| User message anchoring | None (scrolls off)                           | Bottom at viewport top (16px padding)           |
| Spacer                 | None                                         | Dynamic spacer that shrinks with ResizeObserver |
| Composer               | `position: sticky; bottom: 0`                | Fixed at bottom                                 |
| JS scroll calls        | 0                                            | `scrollTop` manipulation                        |

### Implications for Our Implementation

1. **ChatGPT's approach is simpler** - they rely on browser defaults
2. **Our approach provides better UX** - user can see what they asked
3. **Browser scroll anchoring might be sufficient** for basic needs
4. **The sticky composer pattern** is worth adopting

### Raw Data Collected

```javascript
// Scroll container analysis
{
  overflowY: "auto",
  overflowAnchor: "auto",  // Browser default
  scrollBehavior: "auto",
  display: "flex",
  flexDirection: "column",
  scrollSnapType: "none"  // NOT using scroll-snap
}

// During streaming - scroll progression
// scrollTop increased from 6442 → 7262 over ~2 seconds
// scrollHeight grew from 7352 → 12058
// 28 scroll events fired (browser-triggered, not JS)

// User message tracking
// percentVisible went from 100% → 0% during long response
```

[back to top](#table-of-contents)

---

## Key Accomplishments

- User message BOTTOM anchors at viewport TOP (16px padding) when sending a message
- Spacer div fills remaining viewport for assistant response to stream into
- ResizeObserver shrinks spacer as assistant message grows
- Spacer animates to 0 when streaming completes
- Fixed intermittent spacer creation failures (spacerActualHeight: 0)
- Message ID deduplication prevents duplicate spacer creation on Show block re-renders
- Clean code with all debug logging removed

[back to top](#table-of-contents)

---

## Technical Changes

### Scroll Anchoring Logic

The `scrollToUserMessage` function in `CustomScrollToBottom` calculates the user message's bottom position relative to the scroll container, then scrolls to position that bottom at 16px from the viewport top:

```typescript
// Calculate user message BOTTOM position (document-relative)
let targetBottom = targetElement.offsetHeight
let element: HTMLElement | null = targetElement
while (element && element !== scrollContainer) {
  targetBottom += element.offsetTop
  element = element.offsetParent as HTMLElement | null
}

// Scroll so the BOTTOM of the user message is at SCROLL_TOP_PADDING from viewport top
const newScrollTop = targetBottom - SCROLL_CONSTANTS.SCROLL_TOP_PADDING // 16px
```

### Spacer Management

The spacer div lives outside the `<Show when={optimisticMessage()}>` block to survive the optimistic-to-server message transition. Key tracking variables at component level:

```typescript
const [persistentSpacerHeight, setPersistentSpacerHeight] = createSignal(0)
let persistentSpacerRef: HTMLDivElement | undefined
let initialSpacerHeightRef = 0
let spacerCreatedForMessageId: string | null = null // NEW: prevents duplicate creation
```

### Message ID Deduplication Fix

The critical fix was tracking which message ID has an active spacer:

```typescript
// CRITICAL: Check if we've already created a spacer for THIS message
// This survives Show block re-renders when optimisticMessage signal updates
if (spacerCreatedForMessageId === currentMessageId) {
  hasScrolledInitially = true
  return
}

// Also check if spacer already exists in DOM with height
if (persistentSpacerRef && persistentSpacerRef.offsetHeight > 0) {
  spacerCreatedForMessageId = currentMessageId
  hasScrolledInitially = true
  return
}

// Mark that we're creating spacer for this message
spacerCreatedForMessageId = currentMessageId
```

Reset when streaming completes:

```typescript
// Reset message ID tracker so next message can create a new spacer
spacerCreatedForMessageId = null
```

### Spacer Height Calculation

```typescript
// Deficit = how much more scroll room we need
const deficit = Math.max(0, requiredScrollTop - currentMaxScroll)

// Spacer height = deficit + viewport padding for AI response to stream into
const baseSpacerHeight = containerHeight - SCROLL_CONSTANTS.SCROLL_TOP_PADDING
const spacerHeight = deficit + baseSpacerHeight
```

### ResizeObserver for Spacer Shrinking

```typescript
resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const assistantHeight = entry.contentRect.height
    const newSpacerHeight = Math.max(
      0,
      initialSpacerHeightRef - assistantHeight
    )

    if (persistentSpacerRef) {
      persistentSpacerRef.setAttribute(
        "style",
        `height: ${newSpacerHeight}px; transition: ${trans};`
      )
    }
    setPersistentSpacerHeight(newSpacerHeight)
  }
})
resizeObserver.observe(assistantMessageRef)
```

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/ChatFeed.tsx`](../../src/components/ChatFeed.tsx) - Main scroll anchoring and spacer logic
- Frontend: [`src/components/ChatFeed/constants.ts`](../../src/components/ChatFeed/constants.ts) - SCROLL_TOP_PADDING and other constants

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Spacer Recreation Loop (HMR-related)

**Problem**: During development, the spacer was being recreated multiple times in a loop:

1. "Streaming complete" fires
2. Spacer animates to 0
3. Component re-renders (due to Vite HMR)
4. New spacer is created
5. Repeat

**Solution**: This was initially mistaken for a production bug but was actually caused by Vite HMR re-evaluating modules. The fix was to use **hard refresh (Cmd+Shift+R)** between test runs to rule out HMR issues. In production, this loop doesn't occur.

**Lesson Learned**: Always hard refresh before concluding there's a bug in production code. HMR can cause misleading behavior.

### Challenge 2: Intermittent spacerActualHeight: 0

**Problem**: Console logs showed `spacerActualHeight: 0` intermittently, causing the scroll anchoring to fail because we couldn't scroll far enough (`clamped: true`).

**Debug Process**:

1. Added extensive logging to track ref existence and setAttribute timing
2. Discovered the issue was NOT with the ref or setAttribute
3. Found that `hasScrolledInitially` was scoped to the Show block's render function
4. When `optimisticMessage()` signal updates (e.g., new streaming content), the Show block's render function re-runs with a FRESH `hasScrolledInitially = false`
5. This caused the spacer creation effect to run multiple times for the same message

**Solution**: Track spacer creation by message ID at the component level (outside the Show block scope):

```typescript
let spacerCreatedForMessageId: string | null = null // At component level
```

### Challenge 3: Verifying Scroll Position Visually

**Problem**: Screenshots taken after response completion showed the entire user message visible, making it seem like the anchoring wasn't working.

**Debug Process**:

1. Added `getBoundingClientRect()` logging to see actual element positions
2. Discovered `elementBottomInContainer: 15.953125` - the math was correct!
3. The user message bottom WAS at ~16px from container top
4. Screenshots taken during streaming confirmed the user message was NOT visible (cut off above viewport)

**Solution**: The implementation was working correctly. The confusion was from taking screenshots after the response completed, when the spacer had animated to 0 and the view had settled.

**Lesson Learned**: For scroll behavior testing, capture screenshots DURING streaming, not after completion.

### Challenge 4: Understanding offsetTop vs getBoundingClientRect

**Problem**: Initial scroll position calculations used `offsetTop` traversal, which is relative to `offsetParent` and can be tricky with nested positioned containers.

**Debug Process**:

1. Added `getBoundingClientRect()` logging which gives viewport-relative coordinates
2. Confirmed the calculations were correct
3. The math: `targetBottom - SCROLL_TOP_PADDING` correctly positions element bottom at 16px from viewport top

**Solution**: The original `offsetTop` traversal was working correctly. Added comments explaining the math for future maintainers.

### Challenge 5: setAttribute vs Signal-Based Updates

**Problem**: SolidJS signal updates are asynchronous, which doesn't work for scroll calculations that need the DOM updated immediately.

**Solution**: Use `setAttribute("style", ...)` for synchronous DOM updates:

```typescript
persistentSpacerRef.setAttribute(
  "style",
  `height: ${spacerHeight}px; transition: ${transition};`
)
// Force synchronous layout reflow
void persistentSpacerRef.offsetHeight
```

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                                | Rationale                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| Spacer lives outside `<Show>` block                     | Survives optimistic-to-server message transition                   |
| Use `setAttribute` instead of signals for spacer height | Synchronous DOM updates needed for scroll calculations             |
| Track spacer by message ID at component level           | Prevents duplicate creation on Show block re-renders               |
| 16px padding (SCROLL_TOP_PADDING)                       | Small buffer prevents user message from being completely invisible |
| ResizeObserver for spacer shrinking                     | More reliable than polling or effect-based approaches              |
| 300ms CSS transition on spacer                          | Smooth animation, matches reduced-motion preference                |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Visual Test - Initial Scroll**: Send message, verify user message is NOT visible (cut off above viewport)
- **Visual Test - Scroll Up**: After anchoring, scroll up 1-2 ticks, verify user message appears immediately
- **Console Log Verification**: Check `elementBottomInContainer` is ~16px
- **Spacer Creation**: Verify `spacerActualHeight` matches `initialSpacerHeight` in logs
- **Spacer Shrinking**: Verify ResizeObserver logs show decreasing `newSpacerHeight` as response grows
- **Streaming Complete**: Verify spacer animates to 0 when streaming completes

### Iteration Cycles

| Iteration | Focus                                  | Changes                                             | Result                               |
| --------- | -------------------------------------- | --------------------------------------------------- | ------------------------------------ |
| 1         | Initial implementation                 | Spacer + scroll anchoring                           | User message showing (not cut off)   |
| 2         | Debug scroll position                  | Added extensive logging                             | Discovered measurements were correct |
| 3         | Debug HMR issues                       | Tried module-level variables                        | Still seeing loops (HMR artifact)    |
| 4         | Hard refresh testing                   | Cmd+Shift+R between tests                           | Confirmed HMR was the issue          |
| 5         | Fix intermittent spacerActualHeight: 0 | Added message ID deduplication                      | Fixed duplicate spacer creation      |
| 6         | Final verification                     | Element position logging with getBoundingClientRect | Confirmed correct behavior           |
| 7         | Cleanup                                | Removed all debug console.log statements            | Clean production code                |

### Testing Methodology for Chrome-Based Testing

**Important Guidelines** (added to CLAUDE.md):

1. **Use Console Logs**: Due to the slowness of the Claude agent, rely on console logs rather than visual inspection for precise debugging
2. **Hard Refresh (Cmd+Shift+R)**: Always hard refresh between test runs to rule out HMR issues. This is more reliable than regular refresh.
3. **Timestamp Module Versions**: Vite adds `?t=TIMESTAMP` to module URLs. If you see multiple timestamps in logs, HMR is causing multiple code versions to run simultaneously.
4. **Screenshot Timing**: Capture screenshots DURING streaming, not after completion, for scroll behavior testing

### Reverse Engineering Methodology (ChatGPT Investigation)

The ChatGPT scroll architecture was reverse-engineered using Chrome MCP browser automation:

1. **DOM Analysis**: Used `document.querySelectorAll('*')` to find scrollable elements and analyze their CSS properties
2. **CSS Property Inspection**: Checked `overflow-anchor`, `scroll-snap-type`, `position`, `overflow-y` via `getComputedStyle()`
3. **Scroll Event Tracking**: Added event listener on document with `{ capture: true }` to catch all scroll events
4. **Mutation Observer**: Tracked DOM changes during streaming to understand content insertion patterns
5. **API Interception**: Attempted to intercept `scrollTo()`, `scrollIntoView()`, and `scrollTop` setter (found 0 calls)
6. **Position Tracking**: Used `getBoundingClientRect()` to track user message visibility as response streamed
7. **Long Message Test**: Sent paragraph-sized user message to observe how ChatGPT handles user message visibility

**Key insight**: By intercepting scroll APIs and finding 0 calls, we confirmed ChatGPT relies on browser-native CSS scroll anchoring rather than JavaScript manipulation.

[back to top](#table-of-contents)

---

## Next Steps

1. **Monitor Production**: Watch for any scroll jitter or unexpected behavior in production
2. **Mobile Testing**: Verify scroll anchoring works correctly on iOS Safari (historically finicky with scroll APIs)
3. **Accessibility**: Consider adding skip links or keyboard shortcuts to jump between messages
4. **Performance**: Monitor ResizeObserver callback frequency for very long responses

### Potential Improvements Based on ChatGPT Research

5. **Consider Sticky Composer**: ChatGPT uses `position: sticky; bottom: 0` for their composer, which is simpler than fixed positioning and works naturally with scroll
6. **Evaluate Browser Scroll Anchoring**: Could simplify our implementation by relying more on `overflow-anchor: auto` instead of JavaScript
7. **A/B Test User Message Visibility**: Our approach keeps user message visible (better context), ChatGPT lets it scroll off (more response space). Could test which users prefer.
8. **Add 1px Anchor Elements**: ChatGPT has invisible anchor elements - investigate if these improve scroll anchoring reliability

[back to top](#table-of-contents)
