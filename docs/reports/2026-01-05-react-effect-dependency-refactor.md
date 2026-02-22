# React Effect Dependency Refactor - useExhaustiveDependencies Pattern

**Author**: Peyton-Spencer\
**Date**: 2026-01-05\
**Topics Covered**: React hooks, useEffect dependencies, infinite loop prevention, biome linting, code patterns

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Codebase Analysis: Similar Patterns](#codebase-analysis-similar-patterns)
- [Next Steps](#next-steps)

---

## Executive Summary

Fixed an infinite loop bug in `MemoriesNetworkGraph.tsx` caused by a biome lint auto-fix that expanded effect dependencies to include values that change when the network renders. Implemented a cleaner refactor using the "ref pattern" to read current values without triggering effect re-runs, eliminating the need for lint suppression comments.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Fixed infinite loop in memory graph sidebar rendering
- Refactored effect to use proper React patterns instead of lint suppression
- Identified 5 other locations in codebase with similar patterns that could benefit from refactoring
- Established a reusable pattern for complex effects that need to read current values

[back to top](#table-of-contents)

---

## Technical Changes

### The Problem

The biome lint fix expanded the dependency array for the network building effect from:

```js
;[
  shouldRebuildNetwork,
  handleNodeClick,
  fitAllNodes,
  isMobile,
  onRootNodeClick,
  effectiveTheme,
]
```

To include many data values:

```js
[shouldRebuildNetwork, handleNodeClick, fitAllNodes, isMobile, isReady,
 memories.forEach, memories.length, networkStats.keySubjects, networkStats.totalMemories,
 networkStats.totalSubjects, pairDetails, rootNodeConfig.color, rootNodeConfig.id, ...]
```

Values like `networkStats.*` and `isReady` change when the network finishes rendering, causing:

1. Effect runs -> builds network
2. Network renders -> `isReady` becomes true, `networkStats` updates
3. Effect re-runs (deps changed) -> rebuilds network
4. Repeat -> infinite loop

### The Solution: Ref Pattern

Instead of suppressing the lint, we implemented the proper React pattern:

```tsx
// Ref to hold current data values - updated synchronously on every render
const buildDataRef = useRef({
  memories,
  rootNodeConfig,
  pairDetails,
  networkStats,
  theme,
})
buildDataRef.current = {
  memories,
  rootNodeConfig,
  pairDetails,
  networkStats,
  theme,
}

// Effect reads from ref instead of depending on data values
useEffect(() => {
  if (
    !shouldRebuildNetwork ||
    !containerRef.current ||
    initializationRef.current
  ) {
    return
  }

  const buildNetwork = () => {
    // Read current data from ref
    const { memories, rootNodeConfig, pairDetails, networkStats, theme } =
      buildDataRef.current
    // ... rest of function
  }

  buildNetwork()
}, [shouldRebuildNetwork, handleNodeClick, fitAllNodes, isMobile, isReady])
```

**Why this works:**

- `shouldRebuildNetwork` is already designed to detect when data changes (via hashing)
- Refs update synchronously before effects run, so values are always current
- Dependencies are now exhaustive and semantically correct
- No lint suppression needed

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx`](../../ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx) - Fixed infinite loop with ref pattern

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Infinite Loop from Lint Auto-Fix

**Problem**: Biome's `useExhaustiveDependencies` rule auto-fixed the dependency array to include all used values, but some values (`networkStats`, `isReady`) update as a _result_ of the effect running, causing infinite re-renders.

**Solution**: Implemented the ref pattern where:

1. A ref holds current data values
2. The ref is updated synchronously on every render
3. The effect reads from the ref instead of closing over the values
4. Only the "trigger" (`shouldRebuildNetwork`) and stable callbacks remain in deps

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                | Rationale                                                                                              |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Use ref pattern instead of biome-ignore | Cleaner, follows React best practices, no lint suppression needed                                      |
| Keep `isReady` in deps                  | It's used in ResizeObserver callback and won't cause infinite loop (guarded by `shouldRebuildNetwork`) |
| Remove `effectiveTheme` from deps       | Theme is now read from ref inside buildNetwork                                                         |

[back to top](#table-of-contents)

---

## Codebase Analysis: Similar Patterns

Found **5 other locations** with suppressed exhaustive-deps warnings that could benefit from similar refactoring:

### 1. ChatFeed.tsx - Scroll Management (3 instances)

**Location**: Lines 307, 401, 736

**Pattern**: Effects managing scroll behavior with intentionally omitted ref dependencies.

```tsx
// Line 307-322
}, [
  detectScrollToTop,
  isScrolledToBottom,
  // ... many deps
  // Refs are intentionally omitted to prevent infinite re-renders
])
```

**Assessment**: **Medium priority**. These effects manage complex scroll state with multiple refs. The comment "Refs are intentionally omitted to prevent infinite re-renders" suggests similar issues. Could benefit from a `scrollDataRef` pattern to hold current scroll-related values.

**Refactor approach**:

```tsx
const scrollDataRef = useRef({ isScrolledToBottom /* other scroll state */ })
scrollDataRef.current = { isScrolledToBottom /* ... */ }
```

### 2. CameraModal.tsx - Camera Lifecycle (1 instance)

**Location**: Line 155

**Pattern**: Effect managing camera start/stop with device index changes.

```tsx
// eslint-disable-next-line react-hooks/exhaustive-deps
}, [
  isOpen,
  currentDeviceIndex,
  isLoadingDevices,
  availableDevices[currentDeviceIndex]?.deviceId,
  startCamera,
  stopCameraFeed,
])
// Note: startCamera and stopCameraFeed are stable callbacks, omitted from deps
```

**Assessment**: **Low priority**. The comment indicates callbacks are stable. The suppression might be unnecessary if callbacks are properly memoized with `useCallback`. Worth reviewing but likely not causing issues.

### 3. MemoriesNetworkGraph.tsx - useNetworkInitialization (1 instance)

**Location**: Line 285

**Pattern**: useMemo with intentionally limited deps for hash computation.

```tsx
return useMemo(() => {
  const dataHash = JSON.stringify({
    /* ... */
  })
  if (lastDataRef.current !== dataHash) {
    lastDataRef.current = dataHash
    return true
  }
  return false
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [memories, rootNodeConfig.id, rootNodeConfig.label])
```

**Assessment**: **Low priority**. This is intentional - the hash includes more values than deps because we want to detect changes without depending on all values. This is actually the correct pattern for a "change detector" hook.

### Priority Matrix

| File                     | Location | Priority | Risk                       | Effort |
| ------------------------ | -------- | -------- | -------------------------- | ------ |
| ChatFeed.tsx             | L307     | Medium   | Medium (scroll bugs)       | High   |
| ChatFeed.tsx             | L401     | Medium   | Medium (keyboard handling) | Medium |
| ChatFeed.tsx             | L736     | Medium   | Low (streaming cleanup)    | Medium |
| CameraModal.tsx          | L155     | Low      | Low                        | Low    |
| MemoriesNetworkGraph.tsx | L285     | Low      | None (intentional)         | N/A    |

### Recommended Actions

1. **ChatFeed.tsx**: Consider creating a `useScrollState` custom hook that encapsulates the ref pattern for scroll-related values. This would clean up the main component and make the pattern reusable.

2. **CameraModal.tsx**: Review if `startCamera` and `stopCameraFeed` are truly stable (wrapped in `useCallback` with stable deps). If so, remove the eslint-disable comment.

3. **useNetworkInitialization**: Leave as-is. The pattern is intentional and correct for a change-detection hook.

[back to top](#table-of-contents)

---

## Next Steps

1. **Immediate**: Verify the memory graph fix works in production (user testing)
2. **Short-term**: Audit ChatFeed.tsx scroll effects for potential refactoring
3. **Medium-term**: Consider extracting a `useStableEffectData` utility hook for this pattern
4. **Documentation**: Add pattern to team coding guidelines

### Potential Utility Hook

```tsx
// Utility hook for the ref pattern
function useStableData<T>(data: T): React.MutableRefObject<T> {
  const ref = useRef(data)
  ref.current = data
  return ref
}

// Usage
const dataRef = useStableData({ memories, rootNodeConfig, pairDetails })
useEffect(() => {
  const { memories } = dataRef.current
  // ...
}, [trigger])
```

[back to top](#table-of-contents)
