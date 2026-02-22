# ChatGPT-Style Scroll Anchoring & Android Input Fix

**Author**: Peyton-Spencer\
**Date**: 2026-01-18\
**Topics Covered**: Scroll behavior, UX improvements, Android PWA, SolidJS patterns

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

Implemented ChatGPT-style scroll anchoring for the chat interface and fixed Android textarea scrolling. When a user sends a message, their message now anchors at the top of the viewport while the AI response streams below naturally. This required implementing a dynamic spacer system that shrinks as the AI response grows. Additionally, removed all automatic scroll-to-bottom behavior - users now have full manual control via the scroll-to-bottom button only.

[back to top](#table-of-contents)

---

## Key Accomplishments

- **ChatGPT-style scroll anchoring**: User's message anchors at viewport top when sent, AI streams below
- **Dynamic spacer system**: Temporary bottom spacer creates scroll room, shrinks proportionally as AI response grows
- **Removed all auto-scroll behavior**: No more scroll hijacking - user has full manual control
- **Android textarea fix**: Added touch-action and webkit-overflow-scrolling for internal textarea scrolling on Android
- **Proper SolidJS patterns**: Used `createEffect` inside `<Show>` callback for proper reactive scope management

[back to top](#table-of-contents)

---

## Technical Changes

### Scroll Anchoring System

The core innovation is a dynamic spacer that enables scroll-to-top behavior:

1. **Initial calculation**: When optimistic message mounts, calculate `spacerHeight = viewportHeight - userMessageHeight - padding`
2. **ResizeObserver tracking**: Watch assistant message div as content streams in
3. **Proportional shrinking**: `spacerHeight = max(0, initialSpacer - assistantHeight)`
4. **Natural restoration**: When assistant fills the space, spacer hits 0, normal scrolling resumes

```typescript
// ResizeObserver tracks assistant message height
resizeObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const assistantHeight = entry.contentRect.height
    const newSpacerHeight = Math.max(0, initialSpacerHeight - assistantHeight)
    setSpacerHeight(newSpacerHeight)
  }
})
```

### Auto-Scroll Removal

Removed all automatic scroll-to-bottom behaviors:

- Image load auto-scroll
- Keyboard appear auto-scroll
- Stream completion auto-scroll
- Messages visible auto-scroll
- RAF-based bottom pinning loop
- Aggressive follow-up scroll checks

The only remaining scroll actions:

1. Initial page load (scrolls to bottom once)
2. User clicks follow button (manual)
3. New message anchor (scrolls user message to top)

### Android Textarea Fix

Added touch scrolling support for Android PWA:

```css
body.platform-android textarea {
  touch-action: pan-y;
  -webkit-overflow-scrolling: touch;
  overflow-y: auto;
  overscroll-behavior-y: contain;
}
```

Also updated the base Textarea component with inline touch scrolling styles.

[back to top](#table-of-contents)

---

## Code References

### Frontend Files Modified

- [`src/components/ChatFeed.tsx`](../../src/components/ChatFeed.tsx) - Core scroll logic, spacer system, auto-scroll removal
- [`src/components/ChatFeed/types.ts`](../../src/components/ChatFeed/types.ts) - Added `ScrollToUserMessageFunction` type
- [`src/components/ChatFeed/constants.ts`](../../src/components/ChatFeed/constants.ts) - Added `SCROLL_TOP_PADDING` constant
- [`src/components/ui/textarea.tsx`](../../src/components/ui/textarea.tsx) - Added touch scrolling styles
- [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Simplified overflow logic (always `overflow-y-auto`)
- [`src/styles/global.css`](../../src/styles/global.css) - Added Android-specific textarea CSS

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Scroll-to-Top Without Empty Space

**Problem**: Couldn't scroll user message to top of viewport because there was no empty space below it - the scroll container had nothing to scroll into.

**Solution**: Implemented a dynamic spacer div below the assistant message. The spacer starts at `viewportHeight - userMessageHeight` and shrinks proportionally as the AI response streams in. When the response is tall enough, the spacer becomes 0.

### Challenge 2: SolidJS Computations Outside Reactive Context

**Problem**: Using `requestAnimationFrame` inside a ref callback triggered "computations created outside a `createRoot`" warnings.

**Solution**: Moved the RAF logic into a `createEffect` inside the `<Show>` callback. When using the callback form of `<Show>` (`{(item) => ...}`), SolidJS creates a reactive scope, so effects inside are properly tracked and disposed.

### Challenge 3: Closure Capture of Signal Values

**Problem**: Using a plain ref for anchor mode state meant values were captured at scheduling time, not execution time.

**Solution**: Used `createSignal` for `isUserMessageAnchored` - signals are read at execution time, ensuring the effect always sees the current value.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                          | Rationale                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| Remove all auto-scroll            | User requested full manual control; auto-scroll was fighting with the new anchoring behavior |
| Use ResizeObserver                | Most reliable way to track element size changes during streaming                             |
| Spacer div vs padding             | Div is more explicit and easier to debug; can be inspected in DevTools                       |
| Keep initial load scroll          | Starting at bottom of conversation is expected behavior for chat apps                        |
| `!important` only for Android PWA | Needed to override inherited touch-action; scoped to specific platform class                 |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Iteration Cycles

| Iteration | Focus                 | Changes                                                | Result                                       |
| --------- | --------------------- | ------------------------------------------------------ | -------------------------------------------- |
| 1         | Initial scroll-to-top | Added `scrollToUserMessage` function and anchor signal | Scroll didn't work - no space to scroll into |
| 2         | Dynamic spacer        | Added spacer div with ResizeObserver                   | Scroll anchoring works correctly             |
| 3         | Warning fixes         | Moved RAF to createEffect inside Show                  | Warnings resolved                            |
| 4         | Auto-scroll removal   | Stripped all auto-scroll logic                         | User has full manual control                 |

### Manual Testing Performed

- Send message - user message anchors at viewport top ✅
- AI streams - content grows, spacer shrinks proportionally ✅
- Scroll during stream - follow button appears, no scroll hijacking ✅
- Click follow button - scrolls to bottom correctly ✅
- Android Chrome - textarea internal scrolling works ✅
- Lint check - all files pass ✅

[back to top](#table-of-contents)

---

## Next Steps

1. **Monitor user feedback** - Ensure the new scroll behavior feels natural in production
2. **Consider scroll position persistence** - May want to remember scroll position when navigating away/back
3. **Accessibility review** - Ensure screen reader users can still follow the conversation flow
4. **Performance profiling** - ResizeObserver is efficient but worth monitoring on lower-end devices
5. **iOS PWA testing** - Verify the changes don't affect iOS behavior negatively

[back to top](#table-of-contents)
