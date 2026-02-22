# Browser Scroll Primitives Analysis

**Auditor**: Flow (Browser Scroll Primitives Specialist)
**Date**: 2026-01-20
**Focus**: Native browser mechanisms for smooth upward motion WITHOUT JavaScript scroll commands

---

## Executive Summary

After deep research into browser scroll primitives, I've identified several native mechanisms that could theoretically achieve smooth "giving way" motion during streaming. However, the current implementation already uses `overflow-anchor: auto`, and the issue isn't the choice of primitive - it's **how content growth interacts with the scroll anchor selection algorithm**.

The key insight: **Browser scroll anchoring is designed to PREVENT motion, not create it.** To achieve visible upward flow, we need to work WITH the browser's anchoring, not against it.

---

## 1. CSS `overflow-anchor` Property Deep Dive

### How It Works

The `overflow-anchor` property controls the browser's **scroll anchoring** behavior - an algorithm that adjusts scroll position to compensate for DOM changes and prevent content "jumping."

```css
.scroll-container {
  overflow-anchor: auto; /* Default - browser selects anchor automatically */
}

.dynamic-content {
  overflow-anchor: none; /* Exclude from anchor selection */
}

.anchor-element {
  overflow-anchor: auto; /* Force as potential anchor */
  height: 1px; /* Must have non-zero size */
}
```

### Anchor Selection Algorithm

The browser walks the DOM within a scrollable area to identify an anchor node, preferring:

1. **Focused elements** (DOM anchor of focused area)
2. **Find-in-page matches** (active search result)
3. **Deep, visible elements** near the viewport's top edge

An element is **excluded** from anchor selection if:

- `display: none`
- `position: fixed`
- `position: absolute` with ancestor containing block outside scroller
- `overflow-anchor: none`

### Content Growth Scenarios

| Content Location  | Effect on Scroll Position                        |
| ----------------- | ------------------------------------------------ |
| **Above anchor**  | No adjustment (anchor stays in place)            |
| **Below anchor**  | Anchor shifts down, scroll adjusts by `y1 - y0`  |
| **Inside anchor** | Position preserved if anchor itself doesn't move |

**Critical insight**: When content grows BELOW the anchor point, the browser compensates by adjusting `scrollTop` to keep the anchor at the same viewport position. This is the **opposite** of what we want for streaming - we want the user to see new content flow upward.

### Suppression Triggers (SANACLAP)

Scroll anchoring is suppressed when these properties change on anchor or ancestors:

- Position: `top`, `left`, `right`, `bottom`
- Spacing: `margin`, `padding`
- Sizing: `width`, `height`, `min-*`, `max-*`
- Layout: `position`, `transform`

This means JavaScript animations or dynamic sizing can accidentally disable anchoring.

### Browser Support

| Browser    | Support           |
| ---------- | ----------------- |
| Chrome     | 2017+             |
| Firefox    | 2019+             |
| Edge       | 2020+             |
| **Safari** | **NOT SUPPORTED** |

---

## 2. The "Pin to Bottom" Pattern

### Technique from CSS-Tricks

The most common CSS-only approach exploits scroll anchoring by:

1. Disabling anchoring on ALL content
2. Enabling anchoring on a sentinel element at the very bottom
3. Browser keeps the sentinel visible, creating auto-scroll effect

```html
<div class="scroller">
  <div class="content">
    <!-- Dynamic messages here -->
  </div>
  <div class="anchor"></div>
</div>
```

```css
.scroller * {
  overflow-anchor: none;
}

.anchor {
  overflow-anchor: auto;
  height: 1px;
}
```

**Problem**: This only works when the user is ALREADY scrolled to the bottom. If the user scrolls up, they lose the anchor and new content doesn't pull them down.

**Limitation**: Requires the page to be scrolled at least once initially. Force with:

```javascript
document.scrollingElement.scroll(0, 1)
```

---

## 3. Flexbox Growth Mechanics with Scroll

### The `flex-direction: column-reverse` Pattern

This is the most powerful CSS-only technique for chat interfaces:

```css
.chat-container {
  display: flex;
  flex-direction: column-reverse;
  overflow-y: auto;
  height: 100vh;
}
```

**How it works**: By reversing the column direction, the browser visually starts from the bottom. The "main start" becomes the bottom of the container, so:

- New content appears at the bottom naturally
- Scroll position naturally "sticks" to bottom
- No JavaScript needed for basic auto-scroll

### Critical: The `min-height: 0` Trick

Flex items default to `min-height: content`, which can break scrolling:

```css
/* Required on EVERY flex parent up to the scroll container */
.flex-parent {
  min-height: 0; /* Allow shrinking below content height */
  flex: 1;
  display: flex;
  flex-direction: column;
}

.scroll-container {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
```

Without this, the flex container expands to fit content instead of constraining and scrolling.

### Accessibility Trade-offs

**The DOM order problem**: `column-reverse` creates a disconnect between visual and DOM order:

| Aspect          | Normal Order       | `column-reverse`       |
| --------------- | ------------------ | ---------------------- |
| Visual (bottom) | Latest message     | Latest message         |
| DOM (first)     | Oldest message     | **Latest message**     |
| Screen reader   | Reads oldest first | **Reads latest first** |
| Tab order       | Oldest first       | **Latest first**       |

This can confuse assistive technology users. Future CSS `reading-order` property may solve this.

**Required a11y additions**:

```html
<div
  class="chat-container"
  tabindex="0"
  role="region"
  aria-label="Chat messages"
></div>
```

---

## 4. Can Layout Alone Create Upward Motion?

### The Fundamental Question

> Is there a way to structure a chat feed where the viewport stays "anchored" to a point, new content grows INTO the viewport from below, and the illusion of upward motion happens via CSS layout, not `scrollTop` manipulation?

### Answer: Partially Yes, With Caveats

**Option A: `column-reverse` + reversed DOM**

```html
<div class="chat-container" style="flex-direction: column-reverse">
  <!-- REVERSED: newest first in DOM -->
  <div class="message">Latest message</div>
  <div class="message">Previous message</div>
  <div class="message">Oldest message</div>
</div>
```

- New content appended to DOM appears visually at bottom
- Scroll starts anchored at bottom
- As content grows, older messages "rise up" naturally
- **No JS scroll calls needed for basic flow**

**Problem**: DOM is reversed, breaking accessibility and requiring careful state management.

**Option B: Anchor sentinel pattern**

Place a sentinel at the bottom and anchor to it:

- Works when user is at bottom
- Breaks when user scrolls up (loses anchor)
- Still requires JS to re-anchor after user interaction

**Option C: Content pushing via flex-grow**

```css
.messages {
  flex-grow: 0;
}

.spacer {
  flex-grow: 1; /* Pushes messages up */
}
```

As messages grow, the spacer shrinks, but this doesn't create visible motion - it's instant reflow.

### The Fundamental Limitation

**CSS layout is discrete, not animated.** When flex items resize, the change is instantaneous. The "smooth upward motion" we perceive in ChatGPT likely comes from:

1. Content arriving token-by-token (natural streaming animation)
2. Possibly smooth scroll adjustments via JS
3. The illusion of motion from text appearing

**CSS alone cannot create the smooth "giving way" animation** - that requires either:

- CSS transitions on transforms (not layout)
- JavaScript-driven smooth scroll adjustments
- Content streaming rate creating perceived motion

---

## 5. Reflow vs Repaint Performance

### Why This Matters for Streaming

Every token added during streaming triggers **reflow** (layout recalculation):

| Operation                 | Cost          | Triggers               |
| ------------------------- | ------------- | ---------------------- |
| Text content change       | Reflow        | Height recalculation   |
| `scrollTop` read          | Forced reflow | Layout must be current |
| `scrollTop` write         | Scroll only   | No reflow              |
| `getBoundingClientRect()` | Forced reflow | Layout must be current |
| Transform change          | Repaint only  | GPU compositing        |

### Layout Thrashing

```javascript
// BAD: Forces multiple reflows
for (const token of tokens) {
  element.textContent += token
  console.log(element.offsetHeight) // Forces reflow!
  container.scrollTop = container.scrollHeight // Another read
}

// GOOD: Batch reads and writes
for (const token of tokens) {
  element.textContent += token
}
requestAnimationFrame(() => {
  container.scrollTop = container.scrollHeight
})
```

### The `will-change` Property

```css
.message {
  will-change: transform; /* Hint to browser for GPU compositing */
}
```

Promotes element to its own compositor layer, but overuse increases memory.

---

## 6. Alternative: CSS Transforms for Animation

### Using Transforms Instead of Scroll

Instead of adjusting `scrollTop`, animate via transforms:

```css
.messages-wrapper {
  transform: translateY(0);
  transition: transform 0.1s ease-out;
}
```

```javascript
// Instead of scrollTop
wrapper.style.transform = `translateY(-${newContentHeight}px)`
```

**Advantages**:

- GPU-accelerated (repaint only, no reflow)
- Can be smoothly animated
- Doesn't interact with scroll anchoring

**Disadvantages**:

- Doesn't integrate with native scroll (no inertia, no overscroll)
- Complicates scroll position tracking
- May break scroll-related accessibility features

---

## 7. Safari Considerations

Safari does not support `overflow-anchor`. Fallback strategies:

1. **Polyfill with JS**: Track scroll position and adjust on content change
2. **Accept the limitation**: Users on Safari experience jumps
3. **Force bottom anchor**: Always keep user at bottom during streaming

Current Ditto implementation may be affected on Safari/iOS.

---

## 8. Recommendations for Ditto

Based on this research, here are mechanisms to explore:

### Option 1: True `column-reverse` Architecture

```css
.messages-scroll-view {
  display: flex;
  flex-direction: column-reverse;
  overflow-y: auto;
}
```

- Requires reversing DOM order of messages
- Natural bottom anchoring without JS
- Accessibility requires careful handling

### Option 2: Anchor Sentinel with Manual Control

```html
<div class="messages">
  <!-- content -->
</div>
<div class="scroll-anchor" style="overflow-anchor: auto; height: 1px;"></div>
```

```css
.messages * {
  overflow-anchor: none;
}
```

When user scrolls up, disable the anchor. Re-enable when they return to bottom.

### Option 3: Minimal JS with CSS Assistance

Keep current architecture but:

1. Use `overflow-anchor: none` on streaming message
2. Use `overflow-anchor: auto` on the message above (anchor point)
3. Let browser handle position preservation
4. Only call `scrollTo` when needed (user manually scrolls to bottom)

### Option 4: Transform-based Animation Layer

For the "smooth giving way" effect specifically:

1. Use CSS transforms for the visual motion
2. Sync transform offset with actual scroll position periodically
3. Hybrid approach: transforms for smoothness, scroll for native features

---

## 9. Key Insight: The ChatGPT Illusion

After this research, I believe ChatGPT's "smooth upward flow" is primarily an **illusion** created by:

1. **Token-by-token arrival**: Content appears gradually, creating perceived motion
2. **Bottom anchoring**: User viewport stays pinned to bottom
3. **Minimal JS intervention**: Only scroll when absolutely necessary
4. **Fast reflow**: Modern browsers reflow text quickly enough that discrete updates appear smooth

The "smoothness" isn't from a special scroll technique - it's from the **streaming rate matching human perception of motion**.

---

## 10. Summary Table

| Mechanism                        | JS Required    | Safari Support | Smooth Motion | Accessibility |
| -------------------------------- | -------------- | -------------- | ------------- | ------------- |
| `overflow-anchor: auto`          | Minimal        | No             | No (discrete) | Good          |
| `flex-direction: column-reverse` | None           | Yes            | No (discrete) | Requires care |
| Anchor sentinel                  | Initial scroll | No             | No            | Good          |
| Transform animation              | Yes            | Yes            | Yes           | Moderate      |
| Manual scroll management         | Yes            | Yes            | Optional      | Good          |

---

## Sources

- [MDN: Overview of scroll anchoring](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Scroll_anchoring/Overview)
- [CSS-Tricks: Pin Scrolling to Bottom](https://css-tricks.com/books/greatest-css-tricks/pin-scrolling-to-bottom/)
- [W3C CSS Scroll Anchoring Spec](https://www.w3.org/TR/css-scroll-anchoring-1/)
- [WICG Scroll Anchoring Explainer](https://github.com/WICG/ScrollAnchoring/blob/master/explainer.md)
- [Kitty Giraudel: CSS-only bottom-anchored scrolling](https://kittygiraudel.com/2024/02/26/css-only-bottom-anchored-scrolling-area/)
- [Medium: Scrollable container with Flexbox](https://medium.com/@stephenbunch/how-to-make-a-scrollable-container-with-dynamic-height-using-flexbox-5914a26ae336)
- [Can I Use: overflow-anchor](https://caniuse.com/css-overflow-anchor)
- [Google: Minimizing browser reflow](https://developers.google.com/speed/docs/insights/browser-reflow)

---

_Signed,_

**Flow** (Browser Scroll Primitives Specialist)

_I flow with the browser, not against it. The smoothest scroll is the one the browser handles natively. But when native isn't enough, we work WITH the rendering pipeline - transforms for animation, layout for structure, and JS only when the browser can't see what we need._
