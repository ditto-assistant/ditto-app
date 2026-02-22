# SolidJS Timing-Sensitive State Audit Report

**Date:** 2026-01-12
**Scope:** `/Users/peyton/code/ditto/ditto-app/src`
**Category:** Timing-Sensitive State (Refs, setTimeout, Promises)

---

## Executive Summary

The codebase has **6 critical issues** and **2 medium issues** related to timing-sensitive state management. The main problems involve setTimeout callbacks with imperative state checks and Promise-based microtask delays with closure captures.

**Overall Assessment:** NEEDS ATTENTION (6/10)

---

## Critical Issues

### Issue 1: setTimeout in Async Callback

**File:** `src/hooks/useConversationHistory.tsx`
**Lines:** 222-224
**Severity:** CRITICAL

```typescript
setTimeout(() => {
  query.refetch()
}, 1000)
```

**Problem:** No state tracking for whether refetch is still needed.

**Recommended Fix:**

```typescript
const [shouldRefetch, setShouldRefetch] = createSignal(false)
createEffect(() => {
  if (shouldRefetch()) {
    const timeout = setTimeout(() => {
      query.refetch()
      setShouldRefetch(false)
    }, 1000)
    return () => clearTimeout(timeout)
  }
})
```

---

### Issue 2: setTimeout with Closure Captures

**File:** `src/hooks/useWhatsNew.tsx`
**Lines:** 105-112
**Severity:** CRITICAL

```typescript
createEffect(() => {
  const checkForUpdate = async () => {
    const updateState = getUpdateState()

    if (updateState.justUpdated) {
      setTimeout(async () => {
        // updateState captured at setTimeout time, not execution time
        if (await shouldShowForVersion(updateState.currentVersion)) {
          setCurrentVersion(updateState.currentVersion)
          openWhatsNewModal()
        }
      }, 1500)
    }
  }
  checkForUpdate()
})
```

**Problem:** `updateState` captured in closure at setTimeout scheduling time.

**Recommended Fix:** Use signals to track state that needs to be read at execution time.

---

### Issue 3: setTimeout for State Timing

**File:** `src/hooks/useImageViewerHandler.ts`
**Lines:** 9-18
**Severity:** CRITICAL

```typescript
const handleImageClick = (src: string) => {
  setMediaUrl(src)
  // Small delay to ensure state is set before opening modal
  setTimeout(() => {
    try {
      openImageViewer()
    } catch (error) {
      console.error("Error opening modal:", error)
    }
  }, 10)
}
```

**Problem:** Relying on arbitrary 10ms delay for state propagation.

**Recommended Fix:** Use `createEffect` to respond to state changes:

```typescript
const handleImageClick = (src: string) => {
  setMediaUrl(src)
}

// Effect responds to mediaUrl changes
createEffect(() => {
  if (mediaUrl()) {
    openImageViewer()
  }
})
```

---

### Issue 4: setTimeout(0) Workarounds

**File:** `src/hooks/useCameraAvailability.tsx`
**Lines:** 244-254, 291-293
**Severity:** CRITICAL

```typescript
const checkCameraAvailability = async () => {
  if (!navigator.mediaDevices?.enumerateDevices) {
    // Wrapping in setTimeout to avoid synchronous state update in createEffect
    setTimeout(() => {
      setInfo((prev) => ({ ...prev, hasCamera: false }))
    }, 0)
    return
  }
}

createEffect(() => {
  const timer = setTimeout(() => {
    checkCameraAvailability()
  }, 0)
})
```

**Problem:** Using `setTimeout(0)` as band-aid for timing issues.

**Recommended Fix:** Remove setTimeout workarounds; use proper SolidJS reactivity.

---

### Issue 5: setTimeout for Animation State

**File:** `src/hooks/useConfirmationDialog.tsx`
**Line:** 53
**Severity:** CRITICAL

```typescript
const hideConfirmationDialog = () => {
  setOpen(false)
  // Clear config after dialog animation finishes
  setTimeout(() => setConfig(null), 300)
}
```

**Problem:** Config state captured by setTimeout; rapid calls queue multiple timeouts.

**Recommended Fix:**

```typescript
const [isAnimating, setIsAnimating] = createSignal(false)

const hideConfirmationDialog = () => {
  setOpen(false)
  setIsAnimating(true)
}

createEffect(() => {
  if (isAnimating()) {
    const timer = setTimeout(() => {
      setConfig(null)
      setIsAnimating(false)
    }, 300)
    return () => clearTimeout(timer)
  }
})
```

---

### Issue 6: Promise Microtask with Closure Capture

**File:** `src/hooks/useMemoryNodeViewer.tsx`
**Line:** 146
**Severity:** CRITICAL

```typescript
const showMemoryNode = (
  node: Memory,
  deleteCallback?: (node: Memory) => void
) => {
  if (!isModalActuallyOpen && currentNodeData?.id === node.id) {
    context.setNodeData(null)
    // Force a microtask delay to ensure SolidJS processes the null state
    Promise.resolve().then(() => {
      // node and deleteCallback captured at Promise creation time
      context.setNodeData(node)
      if (deleteCallback) {
        context.setOnDelete(() => deleteCallback)
      }
      openModal()
    })
    return
  }
}
```

**Problem:** Parameters captured in closure when `Promise.resolve().then()` is called.

**Recommended Fix:** Use signals for state that must be read at execution time.

---

## Medium Issues

### Issue 7: Scroll Behavior State Capture

**File:** `src/components/ChatFeed.tsx`
**Lines:** 224-231, 287-291
**Severity:** MEDIUM

```typescript
const timeout = setTimeout(() => {
  scrollContainer.scrollTo({
    top: scrollContainer.scrollHeight,
    behavior: effectiveBehavior, // Captured at scheduling time
  })
}, delay)
```

**Problem:** `effectiveBehavior` derived from signal but captured at scheduling time.

---

### Issue 8: Async Refetch with Timeout

**File:** `src/components/SendMessage.tsx`
**Lines:** 159-163
**Severity:** MEDIUM

```typescript
refetch().then(() => {
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent("scrollToBottomAfterStreamComplete"))
  }, 300)
})
```

**Problem:** Timeout inside promise not tracked; no cleanup on unmount.

---

## Good Patterns Found

### Correct: Signals for Timing-Sensitive State

**File:** `ChatFeed.tsx` (line 83)

```typescript
// GOOD - Using createSignal for timing-sensitive state
const [isPaginationBlocked, setIsPaginationBlocked] = createSignal(false)

// Read signal value when needed:
if (isPaginationBlocked() || ...) return
```

### Correct: Signal State in Components

**File:** `SendMessage.tsx` (line 121)

```typescript
// GOOD - Using signals for async state
const [autoScroll, setAutoScroll] = createSignal(false)
const [paymentError, setPaymentError] = createSignal(false)
```

### Correct: Updater Functions

**File:** `useConversationHistory.tsx`

```typescript
// GOOD - Using setOptimisticMessage with updater function
setOptimisticMessage((prev) => {
  return { ...prev, output: updatedOutput }
})
```

---

## Summary Table

| File                       | Issue                             | Severity | Pattern    |
| -------------------------- | --------------------------------- | -------- | ---------- |
| useConversationHistory.tsx | setTimeout without state tracking | CRITICAL | setTimeout |
| useWhatsNew.tsx            | Closure capture in setTimeout     | CRITICAL | setTimeout |
| useImageViewerHandler.ts   | Arbitrary delay for state         | CRITICAL | setTimeout |
| useCameraAvailability.tsx  | setTimeout(0) workarounds         | CRITICAL | setTimeout |
| useConfirmationDialog.tsx  | Animation state capture           | CRITICAL | setTimeout |
| useMemoryNodeViewer.tsx    | Promise closure capture           | CRITICAL | Promise    |
| ChatFeed.tsx               | Scroll behavior capture           | MEDIUM   | setTimeout |
| SendMessage.tsx            | Async refetch timing              | MEDIUM   | Promise    |

---

## Recommendations

### Priority 1 (Fix Immediately)

1. **useImageViewerHandler.ts** - Replace setTimeout with createEffect
2. **useMemoryNodeViewer.tsx** - Replace Promise.then with signals
3. **useWhatsNew.tsx** - Refactor setTimeout with proper signal tracking

### Priority 2 (Fix Soon)

4. **useCameraAvailability.tsx** - Remove setTimeout(0) workarounds
5. **useConfirmationDialog.tsx** - Use signals for animation state
6. **useConversationHistory.tsx** - Add state tracking for refetch

### Priority 3 (Refactor)

7. **ChatFeed.tsx** - Make scroll behavior reactive to accessibility settings
8. **SendMessage.tsx** - Use signals for stream completion state

---

## Testing Strategy

For each fix, test:

1. **Rapid state changes** - Call function multiple times quickly
2. **Slow device simulation** - Increase delays to verify timing-independence
3. **User preference changes** - Toggle settings mid-operation
4. **Navigation** - Ensure timeouts cleaned up on unmount

---

## Conclusion

This audit reveals a systematic issue with setTimeout/Promise patterns that should be replaced with SolidJS reactivity primitives. The codebase already uses signals correctly in many places - these anti-patterns are isolated and can be fixed systematically.

**Key Insight:** Signals are **read** when called. Refs are **captured** when closures are created. Use signals for any state that needs to be read at execution time, not scheduling time.
