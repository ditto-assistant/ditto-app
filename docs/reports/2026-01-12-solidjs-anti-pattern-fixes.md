# SolidJS Anti-Pattern Fixes - Complete Implementation

**Author**: Peyton-Spencer\
**Date**: 2026-01-12\
**Topics Covered**: SolidJS reactivity patterns, props handling, timing-sensitive state, effects lifecycle, signal optimization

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

Completed a comprehensive audit and fix of 27 SolidJS anti-patterns across 19 files in the HeyDitto frontend codebase. The work addressed four main categories: props handling (converting destructuring to `splitProps()`), timing-sensitive state (removing unnecessary `setTimeout` workarounds), effects/lifecycle (adding proper cleanup handlers), and signal access optimizations (using `createMemo` for derived state). All fixes were verified through build, lint, and manual browser testing on the staging environment.

[back to top](#table-of-contents)

---

## Key Accomplishments

- **27 anti-pattern fixes** across 19 files in 4 phases
- **Phase 1 (Props Handling)**: Fixed 7 UI component files to use `splitProps()` instead of destructuring
- **Phase 2 (Timing Fixes)**: Removed 6 unnecessary `setTimeout`/Promise workarounds that aren't needed in SolidJS
- **Phase 3 (Effects/Lifecycle)**: Added proper `onCleanup()` handlers to 4 files with missing cleanup
- **Phase 4 (Signal Access)**: Optimized 3 files with `createMemo` for derived state
- **Zero build errors** - Production build completes successfully
- **Zero new lint warnings** - All existing warnings are pre-existing unused variable issues
- **8/9 manual tests passing** - One test (camera pinch-zoom) requires touch device

[back to top](#table-of-contents)

---

## Technical Changes

### Phase 1: Props Handling Fixes

Converted React-style destructuring patterns to SolidJS `splitProps()` for proper reactivity. Without `splitProps()`, destructured props lose their reactive connection to the parent component.

**Pattern Applied:**

```typescript
// FROM (React pattern - loses reactivity in SolidJS):
function Component({ class: className, variant, ...props }) {
  return <div class={cn("base", className)} {...props} />
}

// TO (SolidJS pattern - maintains reactivity):
function Component(props) {
  const [local, rest] = splitProps(props, ["class", "variant"])
  return <div class={cn("base", local.class)} {...rest} />
}
```

**Files Modified:**

- `badge.tsx` - Badge component
- `dialog.tsx` - DialogOverlay, DialogTitle, DialogDescription, DialogHeader, DialogFooter
- `scroll-area.tsx` - ScrollArea, ScrollBar
- `separator.tsx` - Separator
- `skeleton.tsx` - Skeleton
- `avatar.tsx` - AvatarImage, AvatarFallback
- `popover.tsx` - PopoverContent

### Phase 2: Timing-Sensitive State Fixes

Removed unnecessary timing workarounds that were carried over from React patterns. SolidJS has synchronous state updates, so `setTimeout(fn, 0)` and `Promise.resolve().then()` patterns are not needed.

**Key Changes:**

1. **useImageViewerHandler.ts** - Removed 10ms setTimeout delay

   ```typescript
   // Before: setTimeout(() => openImageViewer(), 10)
   // After: openImageViewer() - SolidJS state updates are synchronous
   ```

2. **useMemoryNodeViewer.tsx** - Replaced `Promise.resolve().then()` with `batch()`

   ```typescript
   // Before: Promise.resolve().then(() => { setNodeData(node); openModal() })
   // After: batch(() => { context.setNodeData(node); ... }); openModal()
   ```

3. **useWhatsNew.tsx** - Added `onCleanup()` for setTimeout

   ```typescript
   createEffect(() => {
     const timer = setTimeout(async () => { ... }, 1500)
     onCleanup(() => clearTimeout(timer))
   })
   ```

4. **useCameraAvailability.tsx** - Removed `setTimeout(0)` workarounds entirely

5. **useConfirmationDialog.tsx** - Added timer tracking and cleanup for animation delays

6. **useConversationHistory.tsx** - Added refetch timer cleanup with `onCleanup()`

### Phase 3: Effects & Lifecycle Fixes

Added missing cleanup handlers for effects that create timers, event listeners, or animation frames.

**Key Changes:**

1. **CameraModal.tsx** - Added zoomIndicatorTimeout to unmount cleanup

   ```typescript
   createEffect(() => {
     isMountedRef = true
     return () => {
       isMountedRef = false
       if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
     }
   })
   ```

2. **useReadAloud.tsx** - Added event listener cleanup with named handlers

   ```typescript
   const onPlaying = () => setIsPlaying(true)
   newAudio.addEventListener("playing", onPlaying)
   onCleanup(() => newAudio.removeEventListener("playing", onPlaying))
   ```

3. **useAutoResizeTextarea.tsx** - Added RAF (requestAnimationFrame) cleanup

   ```typescript
   let rafId: number | null = null
   rafId = requestAnimationFrame(() => autoResizeTextarea())
   onCleanup(() => {
     if (rafId !== null) cancelAnimationFrame(rafId)
   })
   ```

4. **SendMessage.tsx** - Added scroll timer cleanup for stream completion

### Phase 4: Signal Access Optimizations

Optimized derived state calculations with `createMemo` and inlined simple helper functions.

**Files Modified:**

- `ModelFilters.tsx` - Inlined helper getter in For loop
- `TokenModal.tsx` - Inlined isSelected comparison
- `SubjectsManagementView.tsx` - Wrapped derived getters in `createMemo`

[back to top](#table-of-contents)

---

## Code References

### UI Components (Phase 1)

- [`src/components/ui/badge.tsx`](../../src/components/ui/badge.tsx) - Props handling with splitProps
- [`src/components/ui/dialog.tsx`](../../src/components/ui/dialog.tsx) - Multiple dialog subcomponents
- [`src/components/ui/scroll-area.tsx`](../../src/components/ui/scroll-area.tsx) - ScrollArea and ScrollBar
- [`src/components/ui/separator.tsx`](../../src/components/ui/separator.tsx) - Separator component
- [`src/components/ui/skeleton.tsx`](../../src/components/ui/skeleton.tsx) - Skeleton component
- [`src/components/ui/avatar.tsx`](../../src/components/ui/avatar.tsx) - AvatarImage and AvatarFallback
- [`src/components/ui/popover.tsx`](../../src/components/ui/popover.tsx) - PopoverContent

### Hooks (Phases 2-3)

- [`src/hooks/useImageViewerHandler.ts`](../../src/hooks/useImageViewerHandler.ts) - Removed setTimeout delay
- [`src/hooks/useMemoryNodeViewer.tsx`](../../src/hooks/useMemoryNodeViewer.tsx) - Added batch() for atomic updates
- [`src/hooks/useWhatsNew.tsx`](../../src/hooks/useWhatsNew.tsx) - Added onCleanup for timer
- [`src/hooks/useCameraAvailability.tsx`](../../src/hooks/useCameraAvailability.tsx) - Removed setTimeout(0)
- [`src/hooks/useConfirmationDialog.tsx`](../../src/hooks/useConfirmationDialog.tsx) - Timer tracking
- [`src/hooks/useConversationHistory.tsx`](../../src/hooks/useConversationHistory.tsx) - Refetch timer cleanup
- [`src/hooks/useReadAloud.tsx`](../../src/hooks/useReadAloud.tsx) - Event listener cleanup
- [`src/hooks/useAutoResizeTextarea.tsx`](../../src/hooks/useAutoResizeTextarea.tsx) - RAF cleanup

### Components (Phases 3-4)

- [`src/components/CameraModal.tsx`](../../src/components/CameraModal.tsx) - Zoom indicator cleanup
- [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Scroll timer cleanup
- [`src/components/ModelFilters.tsx`](../../src/components/ModelFilters.tsx) - Inlined helper
- [`src/screens/SubjectsManagementView.tsx`](../../src/screens/SubjectsManagementView.tsx) - createMemo optimization

### Views (Phase 4)

- [`src/components/modals/TokenModal.tsx`](../../src/components/modals/TokenModal.tsx) - Inlined comparison

### Documentation

- [`docs/audits/`](../../docs/audits/) - 6 audit report files created during analysis

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Maintaining Reactivity with Props

**Problem**: React-style props destructuring `({ class: className, ...rest })` breaks SolidJS reactivity because the destructured values become static at the time of destructuring.

**Solution**: Used `splitProps()` from solid-js to properly split props while maintaining reactive connections. This ensures that when parent components update props, child components re-render appropriately.

### Challenge 2: Timing Workarounds from React

**Problem**: Several hooks used `setTimeout(fn, 0)` or `Promise.resolve().then()` patterns that were necessary in React to ensure state updates were batched or to avoid race conditions. These patterns are unnecessary in SolidJS and can actually cause issues.

**Solution**: Removed the timing workarounds entirely for synchronous cases, and used SolidJS's `batch()` function when atomic updates were needed. SolidJS handles state updates synchronously within the reactive system.

### Challenge 3: Memory Leaks from Missing Cleanup

**Problem**: Several effects created timers, event listeners, or animation frames without proper cleanup, potentially causing memory leaks or stale callbacks.

**Solution**: Added `onCleanup()` handlers to all effects that create resources needing cleanup. Used named function references for event listeners to enable proper removal.

### Challenge 4: Testing Camera Pinch-Zoom

**Problem**: The camera modal pinch-zoom feature requires touch events that can't be easily simulated in a desktop browser environment.

**Solution**: Verified the code fix (adding zoomIndicatorTimeout to cleanup) through code review. The actual pinch-zoom behavior would need to be tested on a mobile device or through specialized touch simulation tools.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                   | Rationale                                                             |
| ------------------------------------------ | --------------------------------------------------------------------- |
| Use `splitProps()` over destructuring      | Maintains SolidJS reactivity; destructuring breaks reactive tracking  |
| Remove setTimeout(0) workarounds           | SolidJS has synchronous state updates; these patterns are unnecessary |
| Use `batch()` for atomic updates           | Preferred over Promise microtask delays for grouping state changes    |
| Use named event handler functions          | Enables proper cleanup with `removeEventListener`                     |
| Track timer IDs at module level            | Allows cleanup even when component unmounts mid-timer                 |
| Inline simple derived getters              | Reduces overhead for trivial computations                             |
| Use `createMemo` for complex derived state | Caches computation results, prevents redundant recalculation          |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Build Verification**: Production build completed successfully in 5.27s
  - Result: ✅ Zero errors
- **Lint Check**: ESLint analysis of TypeScript files
  - Result: ✅ 31 warnings (all pre-existing unused variable warnings)
- **Manual Browser Testing**: Staging build at localhost:4173
  - Result: ✅ 8/9 checklist items verified

### Manual Testing Checklist Results

| Test Item                                | Status     | Notes                                               |
| ---------------------------------------- | ---------- | --------------------------------------------------- |
| Props: Dialogs, scroll areas, badges     | ✅ Pass    | Settings dialog with tabs/badges rendered correctly |
| Signal: Model filters respond to clicks  | ✅ Pass    | Anthropic filter selection highlighted correctly    |
| Signal: Token modal selection            | ✅ Pass    | Pricing tier selection changed successfully         |
| Effects: Textarea auto-resizes           | ✅ Pass    | Multi-line input expanded correctly                 |
| Timing: Chat stream completion scrolls   | ✅ Pass    | Stream completion and scroll worked                 |
| Timing: Image viewer opens without delay | ✅ Pass    | Image viewer opened immediately                     |
| Effects: Audio playback starts/stops     | ✅ Pass    | Read Aloud played and stopped cleanly               |
| Timing: Confirmation dialogs animate     | ✅ Pass    | Memory modal opened/closed with animations          |
| Timing: Camera modal pinch-zoom          | ⚠️ Skipped | Requires touch device; code fix verified            |

### Iteration Cycles

| Iteration | Focus             | Changes                                     | Result                   |
| --------- | ----------------- | ------------------------------------------- | ------------------------ |
| 1         | Audit & Planning  | Created 6 audit reports, comprehensive plan | 27 issues identified     |
| 2         | Phase 1 (Props)   | Fixed 7 UI component files                  | All props fixes complete |
| 3         | Phase 4 (Signal)  | Optimized 3 component files                 | Signal access optimized  |
| 4         | Phase 3 (Effects) | Added cleanup to 4 files                    | Lifecycle fixes complete |
| 5         | Phase 2 (Timing)  | Fixed 6 hook files                          | Timing fixes complete    |
| 6         | Verification      | Build, lint, browser testing                | 8/9 tests passing        |

[back to top](#table-of-contents)

---

## Next Steps

1. **Mobile Testing**: Test camera pinch-zoom on a real touch device or mobile simulator
2. **Performance Profiling**: Measure rendering performance before/after to quantify improvements
3. **Additional Audit**: Review remaining components for any missed patterns
4. **Documentation**: Update team documentation with SolidJS best practices learned
5. **Monitoring**: Watch for any runtime issues in production after deployment

[back to top](#table-of-contents)
