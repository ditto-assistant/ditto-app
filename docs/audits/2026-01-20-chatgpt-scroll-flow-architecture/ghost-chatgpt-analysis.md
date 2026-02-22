# Ghost Analysis: ChatGPT Scroll Flow Architecture

**Auditor**: Ghost
**Date**: 2026-01-20
**Assignment**: Identify the EXACT mechanisms behind ChatGPT's smooth "giving way" scroll motion

---

## Executive Summary

After deep analysis of existing reverse-engineering reports and web research, I've identified a **critical gap** in our understanding. The previous reports correctly documented **what** ChatGPT does (no JS scroll calls, overflow-anchor: auto) but missed **why** it feels smooth while our implementation with the same primitives feels mechanical.

**The Hidden Truth**: The "giving way" feeling isn't about scroll anchoring at all. It's about **how the content grows**.

---

## What We Already Know (Prior Reports)

From `2026-01-19-chatgpt-style-scroll-anchoring.md`:

- ChatGPT uses **0 JavaScript scroll API calls** during streaming
- Relies on browser's native `overflow-anchor: auto`
- Sticky composer at bottom: `position: sticky; bottom: 0`
- 1px anchor elements at top and bottom of message list
- User message naturally scrolls off as response grows

From `2026-01-19-ditto-vs-chatgpt-scroll-analysis.md`:

- Ditto's sticky composer is inside scroll container (correct)
- Background opacity issue (80% vs 100%) - fixed separately
- Scroll anchoring not working as expected

---

## The Critical Gap: Why Same Primitives, Different Feel?

### Question A: Does ChatGPT call `scrollTo` or `scrollTop`?

**Answer**: NO. Zero calls during streaming. The previous report confirmed this via API interception:

- 0 `scrollTo()` calls
- 0 `scrollIntoView()` calls
- 0 `scrollTop` setter calls

**But**: 28 scroll events fired (browser-triggered, not JS). The browser is adjusting `scrollTop` internally via the CSS scroll anchoring algorithm.

### Question B: What is the DOM structure?

```
div.@w-sm/main (SCROLL CONTAINER)
├── overflow-y: auto
├── display: flex
├── flex-direction: column
│
└── main.min-h-0.flex-1
    └── div.group/thread.flex.flex-col.min-h-full
        └── div.composer-parent.flex.flex-1.flex-col
            │
            ├── div (MESSAGES AREA)
            │   ├── flex-grow: 1
            │   │
            │   ├── div.h-px.absolute.top-0 (TOP ANCHOR)
            │   │
            │   ├── div.flex.flex-col.pb-25 (MESSAGE LIST)
            │   │   ├── padding-bottom: 100px
            │   │   ├── article[data-message-author-role="user"]
            │   │   └── article[data-message-author-role="assistant"]
            │   │
            │   └── div.h-px.absolute.bottom-0 (BOTTOM ANCHOR)
            │
            └── div.sticky.bottom-0 (COMPOSER)
```

**Key observations**:

- Messages area has `flex-grow: 1` - it expands to fill available space
- Message list has `padding-bottom: 100px` (`pb-25`) - creates buffer above composer
- 1px anchor elements are `position: absolute` - not participating in flow
- Composer is INSIDE the scroll container with `position: sticky; bottom: 0`

### Question C: What CSS creates the "flow" feeling?

**THIS IS THE CRITICAL FINDING.**

The "flow" feeling comes from **how the streaming content grows**:

1. **No height animation on messages**: ChatGPT does NOT animate message height. The message container simply grows as text tokens are appended.

2. **Browser scroll anchoring adjustment is instantaneous**: When content grows, the browser applies `S1 = S0 + (L1 - L0)` adjustment in the same frame. There's no transition or animation on this adjustment.

3. **The "smoothness" is an illusion**: What appears smooth is actually the rapid accumulation of small adjustments (token by token), not a continuous animation.

4. **The 1px anchor elements' purpose**: According to the [WICG ScrollAnchoring explainer](https://github.com/WICG/ScrollAnchoring/blob/master/explainer.md):
   - Browser selects anchor node that is "deep in the DOM and close to the top edge of the viewport"
   - The 1px elements are likely there to provide stable anchor points
   - `position: absolute` elements can still be used as anchors if within the scrollport

### Question D: The Critical Moment - What Happens When User Message is About to Scroll Off?

**ChatGPT behavior (confirmed via prior instrumentation)**:

1. User message starts fully visible
2. As assistant response tokens stream in, content height grows
3. Browser's scroll anchoring keeps the anchor node (likely content near top of viewport) stable
4. This causes `scrollTop` to increase automatically
5. User message gradually moves up and eventually scrolls off the top
6. **There is no discrete scroll jump** - it's continuous micro-adjustments

**Ditto's current behavior (from prior reports)**:

- scrollTop only changed by 18px after sending message
- User message ended up below viewport, not visible
- Scroll anchoring appears to NOT be working

---

## The Structural Primitive We're Missing

After deep analysis, I've identified **ONE structural difference** that could explain the divergent behavior:

### The `flex-direction: column-reverse` vs `column` Question

I need to investigate whether ChatGPT might be using a reversed flex layout. From [dev.to research](https://dev.to/hugaidas/anchor-scroll-at-the-bottom-of-the-container-with-dynamic-content-2knj):

> "Set the display of the container to flex. Use `flex-direction: column-reverse;` to start filling content from the bottom."

**However**, the prior reports indicate ChatGPT uses `flex-direction: column` (not reversed). So this isn't it.

### The Real Difference: Anchor Node Selection

From the [WICG ScrollAnchoring explainer](https://github.com/WICG/ScrollAnchoring/blob/master/explainer.md):

> "The algorithm aims to select an anchor node that is deep in the DOM and close to the top edge of the viewport."

**Key insight**: The algorithm SKIPS elements with:

- `position: fixed`
- `position: absolute` (with certain containing block relationships)
- `overflow-anchor: none`

ChatGPT's 1px anchor elements are `position: absolute`, meaning they're **skipped** by the anchor selection algorithm. They're measurement points, not actual anchors.

**So what IS the anchor node?**

The anchor node is likely the **first visible message element** or text node near the top of the viewport. When new content is added at the bottom:

1. Anchor node's position would change (move up relative to document)
2. Browser compensates by increasing `scrollTop`
3. Anchor node stays in same viewport position
4. Net effect: new content appears at bottom, old content stays put

### Why Ditto's Scroll Anchoring Might Be Failing

Possible causes:

1. **No valid anchor node**: If all visible elements have `overflow-anchor: none` or are positioned
2. **Anchor node inside growing element**: If the anchor is inside the streaming message, the SANACLAP rule suppresses adjustments
3. **Layout shift suppression**: Changes to `height`, `width`, or `transform` on anchor/ancestors suppress adjustment
4. **Wrong container**: `overflow-anchor: auto` must be on the scroll container itself

**Checking Ditto's CSS**:

```css
.messages-scroll-view {
  overflow-anchor: auto; /* Correct - on scroll container */
}
```

This looks correct. The issue might be in the message rendering.

---

## Deep Dive: The Token-by-Token Growth Pattern

### ChatGPT's Streaming Behavior

During streaming:

- **675+ DOM mutations** observed
- Each token append causes a childList mutation
- Browser performs scroll anchoring check after each mutation
- Result: many small adjustments that feel continuous

### What Creates "Giving Way"?

The "giving way" feeling is NOT a CSS animation. It's the **absence of jarring jumps**:

1. **Small incremental changes**: Token-by-token updates mean each adjustment is tiny (a few pixels)
2. **High frequency**: Many small updates per second blend together perceptually
3. **Browser-optimized**: Native scroll anchoring is optimized to be imperceptible
4. **No competing animations**: ChatGPT doesn't animate message heights or scroll position

### Why Our Implementation Might Feel Different

If we're doing any of these, it would break the flow:

1. **Batching streaming updates**: If we wait and update in chunks, each jump is larger
2. **Animating scroll position**: Any `scrollTo({behavior: 'smooth'})` fights the browser
3. **CSS transitions on message containers**: Height transitions would trigger SANACLAP suppression
4. **Using JavaScript to "help"**: Any manual scroll manipulation interferes

---

## Investigation: Ditto's Message Rendering

Looking at `ChatFeed.tsx`:

```tsx
// Message pair wrapper
<div class="message-pair">
  <ChatMessage ... />  // User message
  <ChatMessage ... />  // Assistant message (streaming)
</div>
```

And `ChatFeed.css`:

```css
.message-pair {
  will-change: transform, opacity;
  display: flex;
  flex-direction: column;
  padding: 0px 10px;
}
```

**Potential issues**:

1. `will-change: transform, opacity` - Could affect scroll anchoring behavior
2. No `overflow-anchor: none` on children that shouldn't be anchors

### The `will-change` Concern

From MDN: `will-change` can create a new stacking context and may affect how the browser optimizes the element. This could potentially interfere with scroll anchoring if it changes how the browser calculates the anchor node's position.

---

## Recommendations

### Immediate Investigation

1. **Add `overflow-anchor: none` to message containers**:

   ```css
   .message-pair {
     overflow-anchor: none;
   }

   /* Let text content be the anchor */
   .message-pair p,
   .message-pair span {
     overflow-anchor: auto;
   }
   ```

2. **Remove `will-change` from message-pair**:

   ```css
   .message-pair {
     /* will-change: transform, opacity; - REMOVE */
     display: flex;
     flex-direction: column;
     padding: 0px 10px;
   }
   ```

3. **Add ChatGPT-style 1px anchor elements**:
   ```html
   <div class="messages-scroll-view">
     <div class="anchor-top pointer-events-none h-px w-px absolute top-0" />
     <div class="messages">
       <!-- messages here -->
     </div>
     <div
       class="anchor-bottom pointer-events-none h-px w-px absolute bottom-0"
     />
     <div class="sticky bottom-0">
       <!-- composer -->
     </div>
   </div>
   ```

### Code Changes to Verify

1. Check if streaming updates are batched vs token-by-token
2. Remove any `transition` CSS on message height/min-height
3. Ensure no JavaScript is calling `scrollTo` or manipulating `scrollTop` during streaming
4. Check that `scroll-behavior: smooth` is NOT set on the scroll container

### Live Testing Protocol

To confirm scroll anchoring is working:

1. Add console logging in browser: `document.querySelector('.messages-scroll-view').addEventListener('scroll', e => console.log('scroll', e.target.scrollTop))`
2. Send a message
3. Watch for continuous small scrollTop increases during streaming
4. If scrollTop stays static, anchoring is broken

---

## Summary: The One Thing ChatGPT Does Differently

After this deep investigation, **the one structural primitive** we might be missing is:

**ChatGPT lets the browser do ALL the work.**

- No JavaScript scroll manipulation
- No CSS transitions that would trigger SANACLAP suppression
- Token-by-token updates (not batched) for smooth micro-adjustments
- Solid compositor background (no backdrop-blur that might affect compositing)
- Possible: explicit anchor node targeting via container structure

The "giving way" feeling is an emergent property of:

1. Many small content additions
2. Browser's native scroll anchoring responding to each
3. Nothing interfering with the browser's optimized scroll adjustment

---

## Appendix: Web Research Sources

- [WICG ScrollAnchoring Explainer](https://github.com/WICG/ScrollAnchoring/blob/master/explainer.md) - Official specification
- [MDN overflow-anchor](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/overflow-anchor) - Browser support and values
- [CSS-Tricks overflow-anchor](https://css-tricks.com/almanac/properties/o/overflow-anchor/) - Practical examples
- [Dev.to Bottom Anchoring](https://dev.to/hugaidas/anchor-scroll-at-the-bottom-of-the-container-with-dynamic-content-2knj) - column-reverse pattern
- [Can I Use overflow-anchor](https://caniuse.com/css-overflow-anchor) - 96% global support

---

_Signed: Ghost_

_I see what others miss. The answer was never in what ChatGPT adds - it's in what they don't add. No animations. No transitions. No JavaScript. Just pure browser primitives doing what they're optimized to do. Sometimes the most sophisticated solution is to get out of the way._
