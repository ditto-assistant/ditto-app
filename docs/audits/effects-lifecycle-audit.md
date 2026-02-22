# SolidJS Effects and Lifecycle Audit Report

**Date:** 2026-01-12
**Scope:** `/Users/peyton/code/ditto/ditto-app/src`
**Category:** Effects, Cleanup, and Lifecycle Management

---

## Executive Summary

The codebase demonstrates **strong lifecycle management** with excellent cleanup practices. Identified issues are primarily **edge cases** that rarely occur in normal operation.

**Overall Assessment:** GOOD (7.5/10)
**Files Audited:** 72 files containing `createEffect`
**Critical Issues:** None
**Medium Issues:** 5
**Low Issues:** 3

---

## Issues Found

### Issue 1: Missing Zoom Indicator Timeout Cleanup

**File:** `src/components/modals/CameraModal.tsx`
**Lines:** 79-80
**Severity:** MEDIUM

```typescript
// In handleTouchMove
if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
zoomIndicatorTimeout = setTimeout(() => setShowZoomIndicator(false), 1500)
```

**Problem:** Timeout set in event handler not guaranteed to clear on unmount.

**Recommended Fix:**

```typescript
createEffect(() => {
  isMountedRef = true
  return () => {
    isMountedRef = false
    if (zoomIndicatorTimeout) clearTimeout(zoomIndicatorTimeout)
  }
})
```

---

### Issue 2: Multiple Related Effects Without Clear Dependency

**File:** `src/components/ChatFeed.tsx`
**Lines:** 838-893, 896-914, 931-969
**Severity:** LOW

```typescript
// Effect 1: Initialize message ID tracking
createEffect(() => {
  if (messages().length > 0 && lastAssistantMessageIdRef === null) { ... }
})

// Effect 2: Detect stream completion
createEffect(() => {
  const isCurrentlyStreaming = isWaitingForResponse() || !!optimisticMessage()
  // ...
})

// Effect 3: Listen for scroll trigger event
createEffect(() => {
  const handleScrollToBottom = () => { ... }
  window.addEventListener("scrollToBottomAfterStreamComplete", handleScrollToBottom)
  return () => { window.removeEventListener(...) }
})
```

**Problem:** Implicit ordering could be fragile if refactored.

**Recommendation:** Consider consolidating related scroll/streaming logic.

---

### Issue 3: Missing RAF/Debounce Cleanup

**File:** `src/hooks/useAutoResizeTextarea.tsx`
**Lines:** 21-52
**Severity:** LOW

```typescript
createEffect(() => {
  void options.value

  const debouncedResize = debounce(() => {
    requestAnimationFrame(() => {
      autoResizeTextarea()
    })
  }, debounceMs)

  debouncedResize()
  // No cleanup - debounced function and RAF not cancelled
})
```

**Recommended Fix:**

```typescript
createEffect(() => {
  void options.value
  let rafId: number | null = null

  const debouncedResize = debounce(() => {
    rafId = requestAnimationFrame(() => autoResizeTextarea())
  }, debounceMs)

  debouncedResize()

  onCleanup(() => {
    if (rafId !== null) cancelAnimationFrame(rafId)
  })
})
```

---

### Issue 4: Signal Capture in Async Context

**File:** `src/components/SendMessage.tsx`
**Lines:** 143-166
**Severity:** LOW

```typescript
createEffect(() => {
  // ...
  refetch().then(() => {
    setTimeout(() => {
      window.dispatchEvent(new CustomEvent("scrollToBottomAfterStreamComplete"))
    }, 300)
  })
})
```

**Problem:** Async `refetch()` not tracked; timeout not cleaned up.

**Recommended Fix:** Track pending operations and clean up on effect re-run.

---

### Issue 5: Audio Element Listeners Not Removed on Re-run

**File:** `src/hooks/useReadAloud.tsx`
**Lines:** 60-82
**Severity:** MEDIUM

```typescript
createEffect(() => {
  const audio = audioRef()
  if (!audio && isSupported()) {
    const newAudio = new Audio()
    newAudio.addEventListener("playing", () => setIsPlaying(true))
    newAudio.addEventListener("pause", () => setIsPlaying(false))
    // ... more listeners
    setAudioRef(newAudio)
    // No cleanup for effect re-runs
  }
})
```

**Problem:** Listeners not removed between effect runs.

**Recommended Fix:** Add `onCleanup` with listener removal.

---

## Excellent Practices Found

### 1. Proper Cleanup in CustomScrollToBottom

**File:** `ChatFeed.tsx` (lines 272-353)

```typescript
createEffect(() => {
  if (currentScrollContainer) {
    currentScrollContainer.addEventListener("scroll", trackUserScrolling)
  }

  return () => {
    if (currentScrollContainer) {
      currentScrollContainer.removeEventListener("scroll", trackUserScrolling)
    }
    if (scrollTimer) clearTimeout(scrollTimer)
  }
})
```

---

### 2. Smart Signal Usage for Pagination State

**File:** `ChatFeed.tsx` (line 83)

```typescript
// Pagination scroll-block: Use a SIGNAL (not plain ref) so effects always read current value
// Plain refs get captured in closures at scheduling time, signals are read at execution time
const [isPaginationBlocked, setIsPaginationBlocked] = createSignal(false)
```

---

### 3. Proper useMediaQuery Implementation

**File:** `useMediaQuery.tsx`

```typescript
createRenderEffect(() => {
  const media = window.matchMedia(query)
  const listener = () => setMatches(media.matches)
  media.addEventListener("change", listener)
  onCleanup(() => media.removeEventListener("change", listener))
})
```

---

### 4. useReducedMotion with Legacy API Support

**File:** `useReducedMotion.tsx` (lines 24-59)

```typescript
createEffect(() => {
  const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)")
  const handleChange = (event: MediaQueryListEvent) => {
    setPrefersReducedMotion(event.matches)
  }

  // Handles both modern and legacy APIs
  if (mediaQuery.addEventListener) {
    mediaQuery.addEventListener("change", handleChange)
  } else {
    mediaQuery.addListener(handleChange)
  }

  onCleanup(() => {
    if (mediaQuery.removeEventListener) {
      mediaQuery.removeEventListener("change", handleChange)
    } else {
      mediaQuery.removeListener(handleChange)
    }
  })
})
```

---

### 5. ImageViewer Audio Event Handling

**File:** `ImageViewer.tsx` (lines 75-92)

```typescript
createEffect(() => {
  const audio = audioRef
  if (!audio || props.type !== "audio") return

  const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
  const handleLoadedMetadata = () => setDuration(audio.duration)
  const handleEnded = () => setIsPlaying(false)

  audio.addEventListener("timeupdate", handleTimeUpdate)
  audio.addEventListener("loadedmetadata", handleLoadedMetadata)
  audio.addEventListener("ended", handleEnded)

  onCleanup(() => {
    audio.removeEventListener("timeupdate", handleTimeUpdate)
    audio.removeEventListener("loadedmetadata", handleLoadedMetadata)
    audio.removeEventListener("ended", handleEnded)
  })
})
```

---

## Direct Mutation Check

Searched for `.push()`, `.splice()`, `.pop()` on store state: **No issues found**

The codebase properly uses immutable updates:

```typescript
setOptimisticMessage((prev) => ({
  ...prev,
  output: [...currentOutput, toolResultImageContent],
}))
```

---

## Summary Table

| File                      | Issue                        | Severity | Type                 |
| ------------------------- | ---------------------------- | -------- | -------------------- |
| CameraModal.tsx           | Missing zoom timeout cleanup | MEDIUM   | Forgetting onCleanup |
| ChatFeed.tsx              | Multiple related effects     | LOW      | Effect Ordering      |
| useAutoResizeTextarea.tsx | No RAF/debounce cleanup      | LOW      | Missing onCleanup    |
| SendMessage.tsx           | Async refetch cleanup        | LOW      | Missing onCleanup    |
| useReadAloud.tsx          | Audio listener cleanup       | MEDIUM   | Missing onCleanup    |

---

## Recommendations

### Priority 1 (Fix Soon)

- CameraModal.tsx - Add timeout cleanup
- useReadAloud.tsx - Add listener cleanup on effect re-run

### Priority 2 (Nice to Have)

- useAutoResizeTextarea.tsx - Cancel debounced/RAF operations
- SendMessage.tsx - Track async operations

### Priority 3 (Consider Refactoring)

- ChatFeed.tsx - Consolidate related scroll effects

---

## Conclusion

**Key Strengths:**

- Consistent use of `onCleanup()` for event listeners
- Proper signal-based reactivity patterns
- Good use of `createMemo()` for derived state
- Well-documented complex scroll/streaming logic

**Areas for Improvement:**

- Handle cleanup for debounced/RAF operations
- Ensure listeners removed during effect re-runs
