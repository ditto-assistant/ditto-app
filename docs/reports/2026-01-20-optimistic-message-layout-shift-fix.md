# Optimistic Message Layout Shift Fix

**Author**: Peyton-Spencer\
**Date**: 2026-01-20\
**Topics Covered**: Frontend, SolidJS Reactivity, Layout Shift, Optimistic Updates, State Management

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

Fixed a persistent layout shift bug that occurred during the transition from optimistic messages to server messages in the chat interface. The root cause was identified through browser instrumentation: when an optimistic message was cleared and a server message was added, these two reactive updates happened in separate render cycles, causing a brief intermediate state where **neither** message was rendered. This caused the UI to collapse and expand rapidly, creating a jarring visual experience.

The solution involved multiple layers:

1. Height-matching between TypingIndicator and MessageActions components
2. Using `invisible` class instead of `<Show>` for conditional button rendering
3. Implementing a "lingering optimistic" pattern that keeps the optimistic message visible until the server message arrives

[back to top](#table-of-contents)

---

## Key Accomplishments

- Identified root cause of layout shift through console log instrumentation
- Discovered that optimistic message and server messages exist in two separate reactive systems (SolidJS store vs solid-query)
- Fixed height mismatch between TypingIndicator (26px) and MessageActions (32px)
- Eliminated DOM removal/insertion for conditional buttons by using `invisible` class
- Implemented "lingering optimistic" pattern to bridge the gap between reactive system updates
- All heights now consistently 32px throughout the optimistic → server transition

[back to top](#table-of-contents)

---

## Technical Changes

### Component Height Normalization

**TypingIndicator.tsx** - Changed from variable padding-based height to fixed 32px:

```tsx
// Before: Variable height from padding (~26px)
<div class="bg-card rounded-full px-4 py-2.5 flex items-center gap-1">

// After: Fixed 32px height to match button row
<div class="bg-card rounded-full px-4 h-8 flex items-center gap-1">
```

### Button Visibility Pattern

**ReadAloudButton.tsx** - Removed `<Show when={isSupported}>` wrapper that caused buttons to be removed from DOM:

```tsx
// Before: Button removed from DOM when not supported
<Show when={isSupported}>
  <Button>...</Button>
</Show>

// After: Button always renders, uses invisible class when not supported
<Button
  class={cn(
    ...,
    !isSupported() && "invisible",
  )}
  disabled={!isSupported()}
>
```

**MessageActions.tsx** - Added `isOptimistic` prop and switched from `<Show>` to `invisible`:

```tsx
// Before: Buttons removed from DOM
<Show when={!props.hideActions.memories}>
  <Button>...</Button>
</Show>

// After: Buttons always render, invisible when hidden
<Button
  class={cn(
    "h-8 w-8",
    props.hideActions.memories && "invisible",
    props.isOptimistic && "opacity-40 pointer-events-none"
  )}
  disabled={props.hideActions.memories || props.isOptimistic}
>
```

### Unified Gutter Container

**ChatMessage.tsx** - Both optimistic and non-optimistic states now share the same flex container wrapper:

```tsx
{/* Unified flex container for both states */}
<div class={cn(
  "flex items-center gap-1.5 flex-1",
  props.isUser ? "flex-row-reverse" : "flex-row"
)}>
  <div class="text-xs opacity-70 shrink-0">
    {formatChatTimestamp(props.timestamp)}
  </div>

  <Show
    when={props.isOptimistic && !props.isUser}
    fallback={<MessageActions isOptimistic={props.isOptimistic} ... />}
  >
    <TypingIndicator />
  </Show>
</div>
```

### Lingering Optimistic Pattern

**ChatFeed.tsx** - The key fix that prevents the empty intermediate state:

```tsx
// Track lingering optimistic message to prevent layout shift
const [lingeringOptimistic, setLingeringOptimistic] =
  createSignal<OptimisticMemory | null>(null)
const [
  messagesCountWhenOptimisticCleared,
  setMessagesCountWhenOptimisticCleared,
] = createSignal<number | null>(null)

// When optimistic is cleared, keep showing it until server message arrives
createEffect(
  on(optimisticMessage, (current, prev) => {
    if (current && !prev) {
      setLingeringOptimistic(current)
      setMessagesCountWhenOptimisticCleared(null)
    } else if (current) {
      setLingeringOptimistic(current)
    } else if (!current && prev) {
      // Remember count to detect when server message arrives
      setMessagesCountWhenOptimisticCleared(messages().length)
    }
  })
)

// Clear lingering optimistic when server message arrives
createEffect(() => {
  const clearedAtCount = messagesCountWhenOptimisticCleared()
  if (clearedAtCount !== null && messages().length > clearedAtCount) {
    setLingeringOptimistic(null)
    setMessagesCountWhenOptimisticCleared(null)
  }
})

// Use effective optimistic that includes lingering
const effectiveOptimisticMessage = () =>
  optimisticMessage() ?? lingeringOptimistic()
```

### Deferred Optimistic Clearing

**useConversationHistory.tsx** - Added queueMicrotask to help with timing:

```tsx
// Clear optimistic after microtask to let query update propagate first
queueMicrotask(() => {
  setOptimisticStore({ current: null, rollbackData: null })
})
```

[back to top](#table-of-contents)

---

## Code References

- [`src/components/chat-message/TypingIndicator.tsx`](../../src/components/chat-message/TypingIndicator.tsx) - Fixed height to 32px
- [`src/components/ReadAloudButton.tsx`](../../src/components/ReadAloudButton.tsx) - Added disabled prop, removed Show wrapper
- [`src/components/chat-message/MessageActions.tsx`](../../src/components/chat-message/MessageActions.tsx) - Added isOptimistic prop, invisible pattern
- [`src/components/chat-message/ChatMessage.tsx`](../../src/components/chat-message/ChatMessage.tsx) - Unified gutter container structure
- [`src/components/ChatFeed.tsx`](../../src/components/ChatFeed.tsx) - Lingering optimistic pattern
- [`src/hooks/useConversationHistory.tsx`](../../src/hooks/useConversationHistory.tsx) - queueMicrotask for timing

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Identifying the Root Cause

**Problem**: Layout shift was too fast to capture with screenshots. The intermediate state existed for only a single frame.

**Solution**: Added console.log instrumentation with JSON.stringify to track:

- Gutter container heights
- MessageActions heights
- optimisticMessage and messages() state changes

This revealed the key insight - there was a frame where `hasOptimistic: false` but `messagesCount` hadn't increased yet.

### Challenge 2: Two Separate Reactive Systems

**Problem**: `optimisticMessage` is managed by a SolidJS store, while `messages` comes from solid-query. These don't update atomically, even when called sequentially or wrapped in `batch()`.

**Solution**: Tried multiple approaches:

1. `batch()` from SolidJS - didn't help because queryClient.setQueryData uses separate reactivity
2. `queueMicrotask` - helped but didn't fully solve it
3. **Lingering optimistic pattern** - the final solution that works by keeping optimistic visible until server messages count increases

### Challenge 3: Button Width Shifts

**Problem**: Delete and Memories buttons used `<Show>` which removed them from DOM entirely, causing the button row width to shift when hideActions changed.

**Solution**: Replaced `<Show>` with always rendering the button but applying `invisible` class when hidden. This preserves the space while hiding the button visually.

### Challenge 4: Height Mismatch

**Problem**: TypingIndicator was 26px (from py-2.5 padding) but MessageActions buttons were 32px (h-8). When swapping between them, there was a 6px height difference.

**Solution**: Changed TypingIndicator to use explicit `h-8` (32px) height instead of padding-based sizing.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                            | Rationale                                                                                                  |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Use `invisible` instead of `<Show>` for buttons     | Preserves space in layout, prevents width shifts                                                           |
| Implement lingering optimistic at ChatFeed level    | Cleaner than modifying the reactive timing in useConversationHistory                                       |
| Keep optimisticMessage separate from messages array | Better architectural separation; solid-query for server state, SolidJS store for ephemeral streaming state |
| Match all heights to 32px                           | Standard button height, allows seamless component swaps                                                    |
| Add `isOptimistic` prop to MessageActions           | Allows showing disabled/grayed buttons during optimistic phase                                             |

### Alternative Considered: Merge Optimistic into Messages

An alternative approach was discussed: store the optimistic message directly in the messages array (backed by solid-query) with an `isOptimistic: true` flag. This would eliminate the transition entirely since there's no swap.

**Rejected because:**

- Would require many `queryClient.setQueryData` calls during streaming (50-200+ per message)
- solid-query is optimized for server state, not high-frequency local mutations
- Architectural mismatch - using query cache as a real-time local store

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Browser Instrumentation**: Added console.log debugging to track component heights and state transitions in real-time
- **Manual Testing**: Sent multiple test messages to verify layout stability
- **Hard Refresh Testing**: Used Cmd+Shift+R between tests to avoid HMR artifacts

### Iteration Cycles

| Iteration | Focus                | Changes                                                 | Result                                                     |
| --------- | -------------------- | ------------------------------------------------------- | ---------------------------------------------------------- |
| 1         | Height matching      | Fixed TypingIndicator to 32px, unified gutter container | Partial fix - heights matched but transition still shifted |
| 2         | Button visibility    | Replaced `<Show>` with `invisible` class for buttons    | Partial fix - width stable but still seeing shifts         |
| 3         | Reactive timing      | Added `batch()` around updates                          | No improvement - separate reactive systems                 |
| 4         | Deferred clearing    | Used `queueMicrotask` to defer optimistic clearing      | Slight improvement but still showing intermediate state    |
| 5         | Lingering optimistic | Keep optimistic visible until server message arrives    | **Success** - no more layout shift                         |

### Console Log Evidence

Before fix:

```
[ChatFeed] {"hasOptimistic":true,"optimisticId":"784471","messagesCount":5}
[ChatFeed] {"hasOptimistic":false,"messagesCount":5}  // ← Empty intermediate state!
[ChatFeed] {"hasOptimistic":false,"messagesCount":6}
```

After fix: The lingering optimistic pattern ensures the UI shows content during the intermediate state.

[back to top](#table-of-contents)

---

## Next Steps

1. **Monitor for edge cases** - Watch for any scenarios where lingering optimistic doesn't clear properly
2. **Consider adding CSS transitions** - Could add subtle opacity transitions during the swap for even smoother UX
3. **Profile performance** - Ensure the additional signals and effects don't impact render performance
4. **Remove debug logging** - Clean up any remaining console.log statements (already done in this session)
5. **Document the pattern** - Add comments explaining the lingering optimistic pattern for future maintainers

[back to top](#table-of-contents)
