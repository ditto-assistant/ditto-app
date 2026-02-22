# Sidebar Animation Removal and Scroll Position Preservation

**Author**: Peyton-Spencer\
**Date**: 2026-01-10\
**Topics Covered**: Widescreen Sidebar, Sheet Component, CSS Animations, tw-animate-css, Kobalte UI, Scroll Position, SolidJS

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Lessons Learned](#lessons-learned)
- [Next Steps](#next-steps)

---

## Executive Summary

This session focused on removing unwanted animations from the sidebar/sheet components and fixing a scroll position reset bug. The user wanted "instant snap" open/close behavior instead of sliding animations.

The investigation revealed multiple layers of animation sources:

1. **tw-animate-css package** - Automatically applies animations to elements with `data-[closed]` attributes
2. **Kobalte Dialog primitive** - Uses data attributes that trigger tw-animate-css
3. **Custom CSS transitions** - Added in WidescreenLayout.css for smooth sidebar resize

Additionally, when toggling the widescreen sidebar, the chat scroll position would reset, causing users to lose their place in the conversation.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Removed all sidebar slide animations - instant snap open/close
- Fixed scroll position reset when toggling widescreen sidebar
- Disabled animations on Sheet component (mobile sidebar) via CSS overrides
- Identified tw-animate-css as source of automatic `data-[closed]` animations
- Added scroll position preservation using ratio-based restoration
- Disabled tooltips on mobile (they linger after taps)

[back to top](#table-of-contents)

---

## Technical Changes

### Widescreen Sidebar - CSS Transition Removal

Removed all `transition` properties from widescreen layout elements in `WidescreenLayout.css`:

**Before:**

```css
.widescreen-sidebar {
  transition:
    width 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    min-width 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    opacity 0.2s ease;
}

.widescreen-layout,
.widescreen-chat-container {
  transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
```

**After:**

```css
.widescreen-sidebar {
  /* No transitions - instant snap open/close */
}

.widescreen-layout,
.widescreen-chat-container {
  /* transition removed for instant snap */
}
```

### Scroll Position Preservation

Modified `toggleCollapse()` in `WidescreenLayout.tsx` to save and restore scroll position:

```typescript
const toggleCollapse = () => {
  // Save scroll position before toggle
  const scrollContainer = document.querySelector(
    ".messages-scroll-view"
  ) as HTMLElement | null
  let scrollRatio = 0
  if (scrollContainer) {
    const maxScroll =
      scrollContainer.scrollHeight - scrollContainer.clientHeight
    scrollRatio = maxScroll > 0 ? scrollContainer.scrollTop / maxScroll : 0
  }

  setIsCollapsed((prev) => !prev)

  // Restore scroll position after layout settles
  // Use setTimeout instead of RAF - layout needs more time to settle after instant snap
  // Also re-query the scroll container in case it was replaced
  setTimeout(() => {
    const container = document.querySelector(
      ".messages-scroll-view"
    ) as HTMLElement | null
    if (container) {
      const newMaxScroll = container.scrollHeight - container.clientHeight
      container.scrollTop = scrollRatio * newMaxScroll
    }
  }, 50)
}
```

**Key insights**:

1. Using scroll ratio (percentage) instead of absolute scrollTop ensures the user sees the same relative position even when the container width changes and text reflows.
2. `requestAnimationFrame` wasn't enough - layout needs ~50ms to settle after instant snap.
3. Re-query the scroll container after toggle in case DOM was replaced.

### Sheet Component Animation Override

Added multiple layers of animation disabling for the Sheet (mobile sidebar):

**1. Global CSS override in `global.css`:**

```css
/* Force disable all sheet/sidebar animations - instant snap open/close */
[data-slot="sheet-overlay"],
[data-slot="sheet-content"],
[data-slot="sheet-overlay"][data-closed],
[data-slot="sheet-content"][data-closed],
[data-slot="sheet-overlay"][data-expanded],
[data-slot="sheet-content"][data-expanded] {
  animation: none !important;
  transition: none !important;
  animation-duration: 0s !important;
  transition-duration: 0s !important;
}
```

**2. Inline styles in `sheet.tsx`:**

```tsx
<SheetPrimitive.Overlay
  style={{ animation: "none", transition: "none" }}
  {...props}
/>

<SheetPrimitive.Content
  style={{ animation: "none", transition: "none" }}
  {...props}
>
```

### Tooltip Mobile Disable

Modified `tooltip.tsx` to use controlled `open` prop on mobile:

```tsx
import { getPlatformInfo } from "@/lib/platform"

function Tooltip(props: { children: JSX.Element }) {
  // Disable tooltips on mobile - they linger after taps and are annoying
  // Use open={false} instead of early return to keep component tree intact
  // (TooltipTrigger/TooltipContent children need Tooltip context)
  const { isMobile } = getPlatformInfo()
  return (
    <TooltipPrimitive openDelay={0} open={isMobile ? false : undefined}>
      {props.children}
    </TooltipPrimitive>
  )
}
```

**Key insight**: Early return (`if (isMobile) return children`) breaks the component tree because `TooltipTrigger` and `TooltipContent` expect to be rendered within a `Tooltip` context. Using `open={false}` keeps the context intact but prevents the tooltip from ever opening on mobile.

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/components/WidescreenLayout.tsx`](../../src/components/WidescreenLayout.tsx) - Added scroll position preservation to toggleCollapse()
- Frontend: [`src/components/WidescreenLayout.css`](../../src/components/WidescreenLayout.css) - Removed all transition properties
- Frontend: [`src/components/ui/sheet.tsx`](../../src/components/ui/sheet.tsx) - Added inline animation: none styles
- Frontend: [`src/components/ui/tooltip.tsx`](../../src/components/ui/tooltip.tsx) - Disabled tooltips on mobile
- Frontend: [`src/styles/global.css`](../../src/styles/global.css) - Added !important CSS overrides for sheet animations
- Frontend: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Wrapped camera button in span to isolate from TooltipTrigger

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Persistent Closing Animation Despite Removing Classes

**Problem**: After removing all animation classes from `sheet.tsx`, the Sheet component still had a closing animation. The opening was instant but closing was animated.

**Investigation**:

- Checked if Kobalte's Dialog primitive had built-in animations (it doesn't directly)
- Discovered `tw-animate-css` package imported in `global.css`
- This package provides CSS that automatically animates elements with `data-[closed]` attributes
- Kobalte sets `data-closed` attribute when Dialog closes, triggering tw-animate-css

**Solution**: Added CSS rules with `!important` to override tw-animate-css, targeting elements by their `data-slot` attributes combined with `data-closed` state.

### Challenge 2: Scroll Position Reset on Sidebar Toggle

**Problem**: When expanding/collapsing the widescreen sidebar, the chat scroll would jump to show different messages, causing users to lose their reading position.

**Root Cause**: When the sidebar width changes, the chat container width changes, causing text reflow. The browser maintains the same `scrollTop` value, but since the content height changed, the visible content shifts.

**Solution**: Save scroll position as a ratio (percentage through the scroll range) before toggle, then restore using the same ratio after DOM updates via `requestAnimationFrame`.

### Challenge 3: Button Event Propagation with TooltipTrigger

**Problem**: Camera button click was triggering form submission despite having `stopPropagation()`. The attachment button worked fine.

**Root Cause**: Kobalte's `TooltipTrigger` with `asChild` prop merges its props (including onClick handlers) onto the child element. This could interfere with the Button's own event handling.

**Solution**: Wrapped the Button in a `<span>` element to isolate it from TooltipTrigger's prop merging:

```tsx
<TooltipTrigger asChild>
  <span>
    <Button onClick={(e) => { e.stopPropagation(); ... }}>
      <Camera />
    </Button>
  </span>
</TooltipTrigger>
```

### Challenge 4: Tooltips Lingering on Mobile

**Problem**: Tooltips would appear and stay visible after tapping buttons on mobile, creating annoying UX.

**Root Cause**: Touch events trigger both hover and click states. Tooltips designed for mouse hover don't work well with touch interaction.

**Initial Solution (Broken)**: Early return to render children without tooltip wrapper on mobile:

```tsx
if (isMobile) return <>{props.children}</>
```

**Why it failed**: `TooltipTrigger` and `TooltipContent` use Kobalte's context system. They call `useTooltipContext()` which throws if not rendered within a `Tooltip` component. The early return removed the context provider.

**Final Solution**: Use Kobalte's controlled `open` prop to keep tooltip always closed on mobile:

```tsx
<TooltipPrimitive openDelay={0} open={isMobile ? false : undefined}>
  {props.children}
</TooltipPrimitive>
```

This keeps the full component tree intact (children have their context) but prevents the tooltip from ever showing on mobile.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                               | Rationale                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| Remove all sidebar animations          | User explicitly wanted "instant snap" - animations felt slow/janky                         |
| Use scroll ratio vs absolute position  | Ratio preservation works correctly even when container resizes and content reflows         |
| Use CSS !important for sheet overrides | tw-animate-css applies styles via data attributes; only way to override is with !important |
| Disable tooltips via `open={false}`    | Early return breaks context; controlled prop keeps tree intact but prevents showing        |
| Wrap button in span for TooltipTrigger | Cleanest solution to prevent prop merging issues with asChild                              |
| Use setTimeout(50) for scroll restore  | RAF wasn't enough - layout needs more time to settle after instant snap                    |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Build Verification**: Production build completed successfully
  - Result: Build passes, 70 entries precached for PWA ✅
- **Browser Testing**: Tested sidebar collapse/expand in Chrome DevTools
  - Result: Instant snap confirmed, scroll position preserved ✅

### Iteration Cycles

| Iteration | Focus                             | Changes                                           | Result                                        |
| --------- | --------------------------------- | ------------------------------------------------- | --------------------------------------------- |
| 1         | Sheet animation - CSS animations  | Added `animate-in`/`animate-out` classes          | Only close animated, open instant             |
| 2         | Sheet animation - CSS transitions | Added `transition-transform` with translate       | Still only close animated                     |
| 3         | Sheet animation - forceMount      | Added `forceMount={true}` to keep content mounted | No change                                     |
| 4         | Sheet animation - remove all      | Removed all animation classes                     | Still animated on close!                      |
| 5         | Investigation                     | Found tw-animate-css as culprit                   | Root cause identified                         |
| 6         | Sheet animation - CSS override    | Added !important rules + inline styles            | Animation disabled                            |
| 7         | Widescreen sidebar                | Removed CSS transitions from WidescreenLayout.css | Instant snap achieved                         |
| 8         | Scroll preservation               | Added ratio-based scroll save/restore with RAF    | Still teleported to top!                      |
| 9         | Scroll preservation fix           | Changed RAF to setTimeout(50), re-query container | Scroll preserved ✅                           |
| 10        | Tooltip early return              | Used `if (isMobile) return children`              | Broke mobile - context error                  |
| 11        | Tooltip controlled state          | Used `open={false}` on mobile                     | Tooltips disabled without breaking context ✅ |

### Testing Coverage

- Files modified: 6 (WidescreenLayout.tsx, WidescreenLayout.css, sheet.tsx, tooltip.tsx, global.css, SendMessage.tsx)
- Manual browser testing performed via Chrome automation
- Gaps identified: Need device testing on iOS/Android for mobile Sheet behavior

[back to top](#table-of-contents)

---

## Lessons Learned

### 1. tw-animate-css Automatic Animations

**Key Insight**: The `tw-animate-css` package (different from `tailwindcss-animate`) provides CSS rules that automatically animate elements based on data attributes like `data-[closed]`. When using Kobalte or similar libraries that set these attributes, you get animations "for free" - but also can't easily disable them.

**Detection**: If you see animations happening without explicit animation classes, check for:

- `tw-animate-css` in your CSS imports
- Data attributes on the element (`data-closed`, `data-expanded`, etc.)
- CSS rules targeting `[data-closed]` or similar selectors

**Override Strategy**: Use `!important` on `animation: none` and `transition: none`, targeting the specific data-slot or data attributes.

### 2. Kobalte asChild Prop Behavior

**Key Insight**: Kobalte's `asChild` prop merges the component's props onto its single child element. This is powerful for composability but can cause issues when the child has its own event handlers.

**Workaround**: Wrap the child in a neutral element like `<span>` to prevent prop merging conflicts.

### 3. Scroll Position Preservation Strategy

**Key Insight**: When a container's dimensions change (e.g., sidebar toggle affecting main content width), using absolute `scrollTop` doesn't preserve visual position because content reflows.

**Best Practice**:

1. Calculate scroll ratio: `scrollTop / (scrollHeight - clientHeight)`
2. Apply state change
3. After layout settles (via `setTimeout(50)`), re-query container and restore: `newScrollTop = ratio * (newScrollHeight - newClientHeight)`
4. Re-query the container in case DOM was replaced during state change

### 4. CSS Specificity Wars with UI Libraries

**Key Insight**: Modern UI animation libraries often use high-specificity selectors or inject styles dynamically. When you need to override:

1. First try: Add your own classes with the opposite styles
2. If that fails: Use inline styles (higher specificity than classes)
3. If that fails: Use `!important` in a stylesheet
4. Nuclear option: Patch the library or remove it

### 5. Kobalte Context and Controlled Components

**Key Insight**: Kobalte components use React/SolidJS context extensively. Children like `TooltipTrigger` and `TooltipContent` expect their parent context to exist. Early returning to skip the parent component breaks this contract.

**Best Practice**: Use controlled props (`open`, `value`, etc.) to modify behavior instead of conditionally rendering the component tree:

```tsx
// BAD - breaks context
if (shouldDisable) return <>{children}</>
return <TooltipPrimitive>{children}</TooltipPrimitive>

// GOOD - keeps context intact
<TooltipPrimitive open={shouldDisable ? false : undefined}>
  {children}
</TooltipPrimitive>
```

### 6. setTimeout vs requestAnimationFrame for Layout Changes

**Key Insight**: `requestAnimationFrame` only waits for the next paint, but layout calculations may not be complete. For instant layout changes (no transitions), a small `setTimeout` delay (~50ms) gives the browser time to:

1. Complete layout recalculation
2. Update scroll container dimensions
3. Settle any cascading style changes

[back to top](#table-of-contents)

---

## Next Steps

1. **Test on physical devices**: Verify Sheet animation is disabled on iOS and Android
2. **Consider removing tw-animate-css**: If not used elsewhere, removing the package would be cleaner than overriding
3. **Flash toggle feature**: Implement camera flash as mentioned in camera report
4. **Monitor for animation regressions**: Any new Kobalte components may inherit tw-animate-css animations

[back to top](#table-of-contents)
