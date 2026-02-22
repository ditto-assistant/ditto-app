# Architect Report: Ditto Scroll Implementation Deep-Dive

**Auditor**: Architect
**Date**: 2026-01-20
**Focus**: Structural analysis of current scroll implementation

---

## 1. Component Hierarchy Diagram

```
MobileLayout / DesktopLayout
    |
    +-- TopBar (shrink-0)
    |
    +-- <main> (flex-1, min-h-0, overflow-hidden)  <-- HEIGHT CONSTRAINT
            |
            +-- ChatFeed (chat-feed-container)
                    |  - flex: 1
                    |  - height: 100%
                    |  - max-height: 100%
                    |  - overflow-y: hidden  <-- SCROLL DISABLED HERE
                    |
                    +-- CustomScrollToBottom (messages-container)
                            |  - flex-direction: column
                            |  - height: 100%
                            |  - overflow-y: auto  <-- SCROLL ENABLED HERE
                            |
                            +-- Inner scroll div (messages-scroll-view)
                                    |  - height: 100%
                                    |  - overflow-y: auto  <-- ALSO SCROLL HERE
                                    |  - overflow-anchor: auto  <-- BROWSER ANCHORING
                                    |
                                    +-- LoadMoreButton
                                    +-- ServerMessages (For loop)
                                    +-- OptimisticMessagePair (Show block)
                                    +-- StreamingIndicator
                                    +-- SendMessage (sticky bottom-0)
```

---

## 2. Where is Scroll Applied?

### Scroll Containers (overflow: auto/scroll)

| File                           | Selector                | Property           | Purpose                |
| ------------------------------ | ----------------------- | ------------------ | ---------------------- |
| `ChatFeed.css:36`              | `.messages-container`   | `overflow-y: auto` | Outer container        |
| `ChatFeed.css:110`             | `.messages-scroll-view` | `overflow-y: auto` | Inner scroll view      |
| `CustomScrollToBottom.tsx:157` | Inline style            | `overflow-y: auto` | Duplicate on inner div |

**STRUCTURAL CONCERN**: We have **nested scrolling containers**. The `.messages-container` has `overflow-y: auto`, AND the inner `messages-scroll-view` div ALSO has `overflow-y: auto`. This creates potential scroll confusion.

### Overflow Hidden (Scroll Blockers)

| File                      | Selector                   | Property                                 |
| ------------------------- | -------------------------- | ---------------------------------------- |
| `ChatFeed.css:10-11`      | `.chat-feed-container`     | `overflow-y: hidden; overflow-x: hidden` |
| `MobileLayout.tsx:21`     | `<main>`                   | `overflow-hidden` (Tailwind)             |
| `WidescreenLayout.css:63` | `.widescreen-chat-content` | `overflow: hidden`                       |

These are intentionally blocking scroll at parent levels to constrain height.

---

## 3. Flex Direction Analysis

**Current**: `flex-direction: column` (normal, NOT `column-reverse`)

From `ChatFeed.css:32-33`:

```css
.messages-container {
  display: flex;
  flex-direction: column;
  ...
}
```

This means:

- Content flows **top to bottom** in DOM order
- New messages are **appended to the end**
- To see new content, we must scroll **down**

**ChatGPT uses `column-reverse`** which inverts this:

- Content flows **bottom to top** visually
- New messages appear **at the visual bottom** (DOM top)
- Scroll position "0" is actually the **bottom**
- Growing content pushes things **upward**, not requiring JS scroll

---

## 4. JavaScript Scroll Interventions

### Every `scrollTo` / `scrollTop` Assignment

| Location                         | Trigger                        | Description                                                              |
| -------------------------------- | ------------------------------ | ------------------------------------------------------------------------ |
| `CustomScrollToBottom.tsx:85-88` | Button click                   | `scrollTo({ top: scrollHeight, behavior })` - user-initiated, acceptable |
| `CustomScrollToBottom.tsx:95`    | Component mount (createEffect) | `scrollTop = scrollHeight` - initial scroll to bottom                    |
| `scroll-preservation.ts:54`      | Layout change (sidebar toggle) | `scrollTop = scrollHeight` - restore bottom position                     |
| `scroll-preservation.ts:57`      | Layout change                  | `scrollTop = savedScrollTop` - restore mid-scroll position               |

### Analysis of Each Intervention

1. **Initial Mount Scroll** (`CustomScrollToBottom.tsx:95`)

   ```typescript
   createEffect(() => {
     if (scrollContainerRef) {
       scrollContainerRef.scrollTop = scrollContainerRef.scrollHeight
     }
   })
   ```

   - Runs once on mount
   - Positions view at bottom initially
   - **Acceptable** - one-time setup

2. **Scroll Button Click** (`CustomScrollToBottom.tsx:85-88`)

   ```typescript
   scrollContainerRef.scrollTo({
     top: scrollContainerRef.scrollHeight,
     behavior,
   })
   ```

   - User-initiated action
   - **Acceptable** - explicit user intent

3. **Layout Preservation** (`scroll-preservation.ts`)
   - Only runs during sidebar open/close
   - Uses triple RAF to wait for layout settle
   - **Acceptable** - layout change, not streaming

### What's NOT Here (Critical Observation)

**NO programmatic scroll during streaming.**

The code comment in `OptimisticMessagePair` states:

```typescript
/**
 * Simplified OptimisticMessagePair - ChatGPT-style
 *
 * No longer uses spacer system or scroll anchoring logic.
 * Browser's overflow-anchor: auto handles scroll position preservation.
 * User message scrolls off naturally as LLM response grows.
 */
```

**So we removed the spacer.** The current implementation relies entirely on:

1. CSS `overflow-anchor: auto` for scroll anchoring
2. Normal content growth pushing things up

---

## 5. The `overflow-anchor: auto` Analysis

From `ChatFeed.css:112`:

```css
.messages-scroll-view {
  overflow-anchor: auto; /* Browser handles scroll anchoring during streaming */
}
```

### How `overflow-anchor` Works

Browser scroll anchoring (MDN):

- When content **above** the viewport changes, browser adjusts `scrollTop` to keep anchored element stable
- The anchor is typically the **first fully visible element**
- Works when content is **prepended** (added above)

### The Problem

With `flex-direction: column` (normal):

- New streaming content is **appended below**
- The anchor point is somewhere **above** the new content
- Browser doesn't need to adjust - it's already anchored to something stable
- **Result**: New content appears below viewport, user doesn't see it

**`overflow-anchor` helps when content is PREPENDED, not APPENDED.**

For streaming where we want content to push into view:

- With `column-reverse`: content is prepended at "top" (visual bottom), anchor adjusts, content flows into view
- With `column`: content is appended at bottom, anchor is stable, content stays below viewport

---

## 6. The Sticky SendMessage Pattern

From `ChatFeed.tsx:161-165`:

```jsx
<Show when={props.sendMessage}>
  <div class="sticky bottom-0 z-20 bg-background">{props.sendMessage}</div>
</Show>
```

This places SendMessage **inside** the scroll container with `sticky bottom-0`.

### How Sticky Works Here

- SendMessage sticks to the bottom of the **viewport** (within scroll container)
- Content scrolls **behind** it
- This is good for keeping composer accessible

### But Does It Help Scroll Flow?

**No.** Sticky positioning doesn't affect scroll mechanics. It just keeps the element visible. Content still appends below and needs JS intervention to scroll into view.

---

## 7. The Key Structural Question

> If we removed ALL our JS scroll code during streaming, what would happen?

### Current State (No Streaming JS Scroll)

With no JS scroll during streaming:

1. User sends message
2. User message appends to bottom of content
3. LLM response starts appending below user message
4. `overflow-anchor` anchors to something above (stable)
5. Content grows **below viewport**
6. User sees nothing until they manually scroll
7. "Scroll to bottom" button appears (correct behavior)

### Why This Doesn't "Give Way"

The "giving way" effect requires:

- New content to **push existing content up**
- Viewport to **naturally include new content**
- No JS scroll needed because layout does the work

Our current architecture:

- Appends content at bottom
- Viewport stays anchored above
- Requires JS scroll to show new content

---

## 8. Structural Mismatches Identified

### Mismatch 1: Nested Scroll Containers

```
messages-container (overflow-y: auto)
  |
  +-- messages-scroll-view (overflow-y: auto)
```

Both have `overflow-y: auto`. This is redundant and could cause confusion about which element is actually scrolling.

### Mismatch 2: `flex-direction: column` vs Intended Behavior

We use normal column direction but want ChatGPT-like "content pushes into view" behavior. These are architecturally incompatible without JS intervention.

### Mismatch 3: `overflow-anchor` Misapplication

`overflow-anchor: auto` is designed for prepend scenarios (like infinite scroll loading older messages at top). It doesn't help with append scenarios (streaming new content at bottom).

### Mismatch 4: No Spacer, No Scroll, No Flow

We removed the spacer system but didn't replace it with:

- `column-reverse` layout
- Or any other mechanism to make content flow naturally

Current state: We have neither JS scroll during streaming NOR architectural layout that makes it unnecessary.

---

## 9. Comparison: What ChatGPT Likely Does

Based on observed behavior and common patterns:

```
Scroll Container
  |  flex-direction: column-reverse
  |
  +-- [Content appears here - visual bottom, DOM top]
  +-- [Older content above - visual top, DOM bottom]
```

With `column-reverse`:

- `scrollTop = 0` means "at bottom" (most recent content)
- New content prepended at DOM top (visual bottom)
- Browser's `overflow-anchor` keeps viewport stable at "bottom"
- Content flows **into** view naturally

OR they use a different approach entirely:

- Absolutely positioned bottom-anchored content area
- Transform-based positioning
- Virtual scrolling with explicit position management

---

## 10. Conclusions

### The Core Problem

Our implementation has **removed** the mechanisms that made streaming scroll work (spacer + JS scroll) without **replacing** them with architectural solutions (column-reverse layout).

**Current state**:

- No spacer
- No JS scroll during streaming
- No column-reverse layout
- Result: Content appends invisibly below viewport

### Structural Foundation Issues

1. **Nested scroll containers** - confusing, potentially conflicting
2. **Wrong flex direction** - `column` instead of `column-reverse`
3. **Misapplied overflow-anchor** - designed for prepend, we append
4. **No mechanism** - neither JS nor CSS handles the scroll flow

### What Would Need to Change

To achieve true "giving way" scroll flow:

**Option A: Architectural (column-reverse)**

- Change to `flex-direction: column-reverse`
- Reverse message rendering order
- Adjust all scroll calculations (bottom = 0)
- Let browser anchoring work naturally

**Option B: Mechanical (JS scroll)**

- Restore scrollTo during streaming
- Use RAF loop to smoothly scroll as content grows
- Accept that we're fighting the browser

**Option C: Hybrid (spacer + minimal JS)**

- Restore spacer that reserves space at bottom
- Use ResizeObserver on streaming content
- Minimal scroll adjustments as content fills spacer

---

## Architect's Assessment

The current implementation is in an **incomplete transition state**. It was simplified to rely on browser scroll anchoring, but `overflow-anchor` doesn't work for our use case (appending content).

The comments say "ChatGPT-style" but the architecture doesn't match ChatGPT's approach. True ChatGPT-style would require `column-reverse` layout which fundamentally changes how scroll position and anchoring work.

**We need to either:**

1. Fully commit to the architectural change (column-reverse)
2. Or restore JS scroll mechanisms during streaming

The current middle ground gives us neither natural flow nor programmatic control.

---

_Build on solid foundations, or rebuild the foundation. Half-measures create unstable structures._

-- Architect
