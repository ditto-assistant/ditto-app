# Flux Analysis: SolidJS Scroll Patterns

**Agent**: Flux (SolidJS Reactivity Expert)
**Date**: 2026-01-22
**Scope**: SolidJS-specific considerations for scroll management

---

## Executive Summary

The Ditto codebase demonstrates **mature SolidJS patterns** for scroll management. The scroll architecture correctly leverages SolidJS primitives (`createEffect`, `createSignal`, `on()`) while avoiding common anti-patterns. However, there are specific areas where SolidJS reactivity interacts with scroll behavior that warrant attention.

---

## SolidJS Primitives Used for Scroll

### 1. Signals for Scroll State

**File**: `/src/components/CustomScrollToBottom.tsx`

```typescript
const [showScrollToBottom, setShowScrollToBottom] = createSignal(false)
```

**Assessment**: Correct usage. A simple boolean signal for button visibility is appropriate - no need for `createStore` since this is a primitive value that's replaced entirely, not partially updated.

### 2. Effects for Scroll Actions

**File**: `/src/components/ChatFeed.tsx`

The codebase uses `on()` for explicit dependency tracking in scroll-related effects:

```typescript
// Scroll preservation for pagination
createEffect(
  on(
    () => conversationHistory.isFetchingNextPage,
    (isFetching, wasFetching) => {
      if (!isFetching && wasFetching && scrollPreservationData) {
        // Restore scroll position
      }
    }
  )
)

// Slide-up scroll on new streaming message
createEffect(
  on(
    () => streamingAssistant()?.pendingMessageId,
    (pendingId, prevPendingId) => {
      if (pendingId && !prevPendingId) {
        // Scroll user message out of view
      }
    }
  )
)
```

**Assessment**: Excellent pattern. Using `on()` provides:

- Access to previous values (critical for detecting transitions)
- Explicit dependency tracking (prevents unintended re-runs)
- Clean separation of concerns

### 3. Plain Variable Refs vs Signals

**File**: `/src/components/ChatFeed.tsx`

```typescript
let scrollPreservationData: {
  scrollHeight: number
  scrollTop: number
} | null = null
```

**Assessment**: This is a **deliberate choice**, not an anti-pattern. The data is only read synchronously within the same effect cycle (captured before fetch, restored after). It doesn't need to be reactive because:

1. It's set synchronously before `fetchNextPage()`
2. It's read in the same effect's `on()` callback
3. No async gap where a closure might capture stale values

However, per the skills documentation (anti-patterns.md, Anti-Pattern 11), this pattern **can fail** if the variable were read in a `setTimeout` or across async boundaries. The current implementation avoids this pitfall.

---

## DOM Ref Patterns

### Direct Refs (Correct)

**File**: `/src/components/CustomScrollToBottom.tsx`

```typescript
let scrollContainerRef!: HTMLDivElement
let scrollButtonRef!: HTMLButtonElement

return (
  <div ref={scrollContainerRef} ...>
```

**Assessment**: Correct SolidJS pattern. Using `!` assertion with `ref={}` is the idiomatic way to create mutable refs for DOM elements.

### Query Selector Usage (Concern)

**File**: `/src/components/ChatFeed.tsx`

```typescript
const scrollContainer = document.querySelector(
  ".messages-scroll-view"
) as HTMLElement
```

**Assessment**: While functional, this bypasses SolidJS's ref system. The component relies on the CSS class existing in a child component (`CustomScrollToBottom`). This creates an **implicit coupling** that could break if the class name changes.

**Recommendation**: Consider passing a ref callback or using context to share the scroll container reference between components.

---

## Effect Cleanup Patterns

### Window Event Listeners

**File**: `/src/components/CustomScrollToBottom.tsx`

```typescript
createEffect(() => {
  // ... keyboard handling setup ...
  window.addEventListener("resize", handleResize)
  return () => {
    window.removeEventListener("resize", handleResize)
  }
})
```

**Assessment**: Correct pattern with proper cleanup via return value.

**Alternative**: Could also use `onCleanup()` explicitly:

```typescript
createEffect(() => {
  window.addEventListener("resize", handleResize)
  onCleanup(() => window.removeEventListener("resize", handleResize))
})
```

Both patterns are valid in SolidJS.

---

## Potential Anti-Patterns Detected

### 1. Scroll Handler Without Throttling

**File**: `/src/components/CustomScrollToBottom.tsx`

```typescript
const handleScroll = () => {
  if (!scrollContainerRef) return
  const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef
  const distanceFromBottom = scrollHeight - scrollTop - clientHeight
  const isAtBottom =
    distanceFromBottom < SCROLL_CONSTANTS.DISTANCE_FROM_BOTTOM_TOLERANCE
  const hasOverflow = scrollHeight > clientHeight
  setShowScrollToBottom(hasOverflow && !isAtBottom)
}
```

**Concern**: The scroll handler updates a signal on every scroll event. While SolidJS batches signal updates efficiently, high-frequency scroll events could still cause unnecessary work.

**Recommendation**: Consider using `requestAnimationFrame` throttling or `createDeferred` for the signal:

```typescript
// Option 1: RAF throttling
let rafId: number | null = null
const handleScroll = () => {
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = null
    // ... scroll logic
  })
}

// Option 2: createDeferred (if jank is observed)
const [rawShowButton, setRawShowButton] = createSignal(false)
const showScrollToBottom = createDeferred(rawShowButton, { timeoutMs: 100 })
```

### 2. Missing `from()` for Scroll Subscriptions

The codebase doesn't use `from()` for scroll-related subscriptions. While not strictly necessary (DOM event handlers work fine), `from()` could provide a cleaner reactive bridge for scroll position:

```typescript
// Potential pattern using from()
function useScrollPosition(containerRef: () => HTMLElement | null) {
  return from((set) => {
    const el = containerRef()
    if (!el) {
      set({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 })
      return () => {}
    }

    const update = () =>
      set({
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      })

    update() // Initial value
    el.addEventListener("scroll", update)
    return () => el.removeEventListener("scroll", update)
  })
}
```

**Assessment**: Current approach is fine. `from()` would only add value if scroll state needed to be composed with other reactive sources.

---

## Column-Reverse vs Normal Flow Inconsistency

**Critical Finding**: The codebase has conflicting comments about scroll direction semantics.

**File**: `/src/lib/scroll-preservation.ts`

```typescript
// With column-reverse: scrollTop near 0 = at visual bottom
wasAtBottom = Math.abs(scrollContainer.scrollTop) < 10
// ...
// With column-reverse: scrollTop = 0 is visual bottom
container.scrollTop = 0
```

**File**: `/src/components/CustomScrollToBottom.tsx`

```typescript
// With normal column flow: scrollTop = 0 is visual top, scrollHeight - clientHeight is max scroll
// ...
// With normal column flow: scrollHeight is visual bottom
```

**File**: `/src/components/ChatFeed.css`

```css
.messages-scroll-view,
.custom-scroll-view {
  flex-direction: column; /* Normal flow: oldest at top, newest at bottom */
}
```

**Assessment**: The CSS shows `flex-direction: column` (normal flow), but `scroll-preservation.ts` has comments assuming `column-reverse`. This suggests a **recent architecture change** where the flow direction was switched, but `scroll-preservation.ts` wasn't updated.

**Impact**: `withScrollPreservation()` may incorrectly determine "at bottom" state:

- Current code: `wasAtBottom = Math.abs(scrollContainer.scrollTop) < 10` (column-reverse logic)
- Should be: `wasAtBottom = scrollContainer.scrollTop + scrollContainer.clientHeight >= scrollContainer.scrollHeight - 10` (normal column logic)

---

## Signal vs Ref Decision Matrix for Scroll

Based on the skills documentation (anti-patterns.md, Anti-Pattern 11), here's when to use each:

| Scenario                                        | Use Signal | Use Plain Ref      |
| ----------------------------------------------- | ---------- | ------------------ |
| Read in `setTimeout`/`setInterval`              | Yes        | No (stale closure) |
| Read across async boundaries                    | Yes        | No (stale closure) |
| Synchronous read in same cycle                  | Either     | Either             |
| Need reactivity/subscription                    | Yes        | No                 |
| Ephemeral state (e.g., scroll position capture) | No         | Yes                |

The current codebase mostly follows this correctly.

---

## Recommendations

### High Priority

1. **Fix scroll-preservation.ts column-reverse comments**: Update to match current normal column flow.

2. **Add throttling to scroll handler**: The `handleScroll` function in `CustomScrollToBottom.tsx` fires on every scroll event. Consider RAF throttling.

### Medium Priority

3. **Consider ref sharing via context**: Replace `document.querySelector(".messages-scroll-view")` with a context-based ref to make the coupling explicit.

4. **Evaluate `createDeferred` for scroll button**: If scroll button flickers during rapid scrolling, `createDeferred` could smooth the UI.

### Low Priority

5. **Document the `on()` pattern**: The scroll effects use `on()` correctly for transition detection. Consider adding inline comments explaining why `on()` is used (previous value access, explicit tracking).

---

## Conclusion

The scroll architecture demonstrates **strong SolidJS patterns**:

- Correct use of `on()` for explicit tracking and previous value access
- Proper cleanup of event listeners
- Appropriate signal usage for UI state

The main area of concern is the **column-reverse/normal flow inconsistency** in `scroll-preservation.ts`, which could cause scroll position restoration bugs. The scroll handler throttling is a performance optimization that may not be necessary but is worth monitoring.

---

## Files Analyzed

| File                                       | Relevance                         |
| ------------------------------------------ | --------------------------------- |
| `/src/components/ChatFeed.tsx`             | Primary scroll logic              |
| `/src/components/CustomScrollToBottom.tsx` | Scroll container and button       |
| `/src/lib/scroll-preservation.ts`          | Layout change scroll preservation |
| `/src/components/ChatFeed/constants.ts`    | Scroll constants                  |
| `/src/components/ChatFeed.css`             | Scroll container styles           |
| `/src/hooks/useMediaQuery.tsx`             | Example of `from()` usage         |

## SolidJS Skills Documentation Referenced

| Document                 | Key Patterns                        |
| ------------------------ | ----------------------------------- |
| `reactivity.md`          | Signal tracking rules               |
| `anti-patterns.md`       | Plain refs vs signals, effect order |
| `explicit-tracking.md`   | `on()` and `untrack()` usage        |
| `external-interop.md`    | `from()` for subscriptions          |
| `performance.md`         | `createDeferred` for debouncing     |
| `advanced-primitives.md` | `onMount`, `onCleanup` lifecycle    |
