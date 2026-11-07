# Scroll & Animation Debugging

## Scroll Position Preservation

### Ditto ChatFeed Exception

For `.messages-scroll-view`, use the dedicated
`../chatfeed-scroll-stability/SKILL.md` workflow. Do not apply a generic
`setTimeout` ratio restore or browser `overflow-anchor`-only fix to ChatFeed.
The chat feed needs stable message-ID row keys, explicit visible-anchor
restoration for mid-history readers, bottom pinning during animated streaming
buffer collapse, simulator mock coverage for adjacent queries, and
`bun run test:simulator-scroll` validation.

### Problem

When container dimensions change (sidebar toggle, layout change), absolute `scrollTop` breaks because content reflows.

### Non-chat example: Scroll Ratio Method

```typescript
const preserveStablePanelRatio = (action: () => void) => {
  const container = document.querySelector(".stable-panel-scroll-view")
  let scrollRatio = 0

  if (container) {
    const maxScroll = container.scrollHeight - container.clientHeight
    scrollRatio = maxScroll > 0 ? container.scrollTop / maxScroll : 0
  }

  action() // Toggle sidebar/layout

  // setTimeout allows browser layout recalculation
  setTimeout(() => {
    const newContainer = document.querySelector(".stable-panel-scroll-view")
    if (newContainer) {
      const newMaxScroll = newContainer.scrollHeight - newContainer.clientHeight
      newContainer.scrollTop = scrollRatio * newMaxScroll
    }
  }, 50)
}
```

### Double RAF Pattern (Alternative)

For simpler layout changes:

```typescript
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    // Layout has fully recalculated
    container.scrollTop = targetPosition
  })
})
```

A fixed timeout is only a diagnostic approximation, not a layout-settled
guarantee. For animated/async layout, observe the actual geometry or transition
completion. Never use this generic example for Ditto ChatFeed.

## Animation Override Debugging

### Multi-Layer Animation Sources

When animations persist despite removing classes, check:

1. **CSS imports** - `tw-animate-css` package auto-applies animations
2. **Data attributes** - `data-closed`, `data-expanded` trigger CSS rules
3. **Component transitions** - Custom CSS in component files
4. **Library styles** - Kobalte, Radix data attributes

### Detection Pattern

```typescript
// If animations happen without explicit animation classes
// Search for tw-animate-css or similar packages
grep -r "tw-animate-css" node_modules/
```

### Override Strategy

Use CSS specificity escalation:

```css
/* Level 1: Class */
.no-animation {
  animation: none;
}

/* Level 2: Target data attributes */
[data-slot="content"][data-closed] {
  animation: none !important;
}

/* Level 3: Inline style (via JS) */
element.style.animation = 'none'
```

### Custom Pulse Animation Issue

**Problem**: Custom `@keyframes pulse` with scale overrides Tailwind's default:

```css
/* BAD - conflicts with Tailwind's opacity-only pulse */
@keyframes pulse {
  50% {
    transform: scale(1.1);
  }
}
```

**Fix**: Use separate keyframe name:

```css
/* GOOD - separate keyframe */
@keyframes scale-pulse {
  50% {
    transform: scale(1.1);
  }
}
```

## Kobalte Component Context Issues

### Problem: Early Return Breaks Context

```typescript
// BAD - TooltipContent can't find context
if (shouldSkip) return <>{props.children}</>

// GOOD - keeps context intact
<TooltipPrimitive open={shouldSkip ? false : undefined}>
  {props.children}
</TooltipPrimitive>
```

**Pattern**: Use controlled props to modify behavior rather than conditionally rendering component tree.

### asChild Prop Caution

`asChild` merges parent props onto child, causing conflicts:

```tsx
// Problem: props merge to wrong element
<Button asChild><Link /></Button>

// Fix: wrap child to isolate
<Button asChild><span><Link /></span></Button>
```

## CSS Grid Animation for Collapsibles

Smooth height animation without JavaScript height calculation:

```tsx
<div
  class={cn(
    "grid transition-all duration-300",
    isExpanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
  )}
>
  <div class="overflow-hidden">{/* Content */}</div>
</div>
```

**Key**: `grid-rows-[1fr]` → `grid-rows-[0fr]` animates smoothly.

## Performance Tips

1. **Avoid layout thrashing** - Batch DOM reads, then batch writes
2. **Use `transform` over `top/left`** - GPU accelerated
3. **Prefer `opacity` animations** - Cheap to composite
4. **Avoid animating `height`** - Use grid-rows trick instead
5. **Test with 3G throttling** - Reveals jank hidden on fast connections

## Debugging Checklist

- [ ] Scroll position preserved after layout changes
- [ ] No animation jank or flicker
- [ ] No conflicting animation sources
- [ ] Context providers not broken by conditionals
- [ ] Collapsibles animate smoothly
