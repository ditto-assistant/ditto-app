# Tide - Scroll Behavior & Auto-scroll Audit Report

**Auditor**: Tide (Scroll Behavior Auditor)
**Date**: 2026-01-18
**Scope**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`
**Focus**: Dead code, unused variables, and auto-scroll artifacts after ChatGPT-style scroll anchoring implementation

---

## Executive Summary

After implementing ChatGPT-style scroll anchoring and removing auto-scroll behavior, significant cleanup opportunities remain in `ChatFeed.tsx`. The report identifies **1 High**, **5 Medium**, and **3 Low** severity findings totaling approximately 20-30 lines of dead/unused code.

The most critical issue is a reference to an undefined function (`handleImageLoad`) that would throw a runtime error if executed. Several underscore-prefixed variables suggest they were intentionally marked as unused but never cleaned up.

---

## Findings

### HIGH - Runtime Error: Undefined Function Reference

**Location**: `ChatFeed.tsx:384`

```typescript
const images = currentScrollContainer.querySelectorAll("img")
images.forEach((img) => {
  img.removeEventListener("load", handleImageLoad) // ERROR: handleImageLoad is never defined
})
```

**Issue**: The cleanup function references `handleImageLoad` which is never defined anywhere in the codebase. If this cleanup code runs, it will throw a `ReferenceError: handleImageLoad is not defined`.

**Evidence**: Grep search for `handleImageLoad` definition returned no matches.

**Recommendation**: Remove the entire `images.forEach` block since image load event listeners are no longer being added (the comment on line 366-367 confirms this: "Note: Removed auto-scroll on image load - user controls scrolling manually").

---

### MEDIUM - Unused Signal Getter: `_isUserMessageAnchored`

**Location**: `ChatFeed.tsx:76`

```typescript
// Setter used by cleanup effects, getter no longer needed since auto-scroll removed
const [_isUserMessageAnchored, setIsUserMessageAnchored] = createSignal(false)
```

**Issue**: The comment explicitly states the getter is "no longer needed" and it's prefixed with underscore. The getter is never called anywhere in the codebase (verified via grep for `_isUserMessageAnchored()`).

**Recommendation**: Replace with `[, setIsUserMessageAnchored]` to destructure only the setter, or consider whether the signal is needed at all since it's only used as a cleanup mechanism.

---

### MEDIUM - Unused Ref Variables with Double Underscores

**Location**: `ChatFeed.tsx:79-80`

```typescript
// Ref variables - some no longer used since auto-scroll removed
let __userScrollingImageRef = false
let __userScrollingKeyboardRef = false
```

**Issue**: These double-underscore prefixed variables are:

1. Set in `clearAllScrollFlags()` (line 194-195)
2. Set in scroll tracking (lines 350-354, 406-410)
3. Checked in `handleResize()` (line 423)

However, the image-related tracking is vestigial - images are "still tracked for \_userScrollingImageRef state, but no auto-scroll" (line 371). Since auto-scroll was removed, tracking this state serves no purpose.

The keyboard-related variable `__userScrollingKeyboardRef` IS still checked in `handleResize()` to short-circuit keyboard handling, so it has marginal utility but could be simplified.

**Recommendation**:

- Remove `__userScrollingImageRef` entirely - it's never used for any behavior
- Evaluate whether `__userScrollingKeyboardRef` is still needed - it prevents resize handling during user scroll but the resize handler no longer auto-scrolls anyway

---

### MEDIUM - Unused Persistent Manual Scroll Ref

**Location**: `ChatFeed.tsx:83-84`

```typescript
// Persistent flag that prevents ALL auto-scroll during entire stream duration once user scrolls away
let _persistentManualScrollDuringStreamRef = false
```

**Issue**: This flag is:

1. Reset in `clearAllScrollFlags()` (line 196)
2. Reset when streaming ends (line 594)
3. Set in scroll handler when user scrolls away (lines 513, 541)

BUT it is never READ to make any decisions. It was designed to "prevent ALL auto-scroll" but since auto-scroll was removed, it has no effect.

**Recommendation**: Remove this variable and all lines that set it.

---

### MEDIUM - Unused Constants in `constants.ts`

**Location**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed/constants.ts`

The following constants are defined but never used:

| Constant                      | Line | Original Purpose              |
| ----------------------------- | ---- | ----------------------------- |
| `NEAR_BOTTOM_THRESHOLD`       | 8    | Auto-scroll during streaming  |
| `AT_BOTTOM_THRESHOLD`         | 9    | Strict bottom detection       |
| `VERY_FAR_FROM_BOTTOM`        | 10   | Scroll interrupt detection    |
| `SCROLL_TO_TOP_THRESHOLD`     | 11   | Top detection for auto-scroll |
| `VERY_SIGNIFICANT_SCROLL_UP`  | 17   | Stricter streaming threshold  |
| `MANUAL_SCROLL_CLEAR_TIMEOUT` | 23   | Streaming timeout             |
| `SCROLL_FOLLOW_UP_DELAY`      | 29   | Follow-up scroll checks       |
| `EXTRA_PERSISTENCE_DELAYS`    | 30   | Multiple persistence delays   |
| `KEYBOARD_SCROLL_DELAY`       | 40   | Keyboard appear auto-scroll   |
| `SYNC_SCROLL_DELAY`           | 43   | Sync indicator scroll         |
| `NEW_MESSAGE_SCROLL_DELAY`    | 46   | New message scroll            |
| `FETCH_SCROLL_POSITION_DELAY` | 35   | Fetch scroll restore          |

**Evidence**: Grep for each constant usage in `/src` returned no matches except their declarations.

**Recommendation**: Remove unused constants or move to a "deprecated" section if they might be needed for reference.

---

### MEDIUM - Dead Code in Image Tracking

**Location**: `ChatFeed.tsx:368-373`

```typescript
const images = currentScrollContainer?.querySelectorAll("img") || []
images.forEach((img) => {
  if (!img.complete) {
    // Images still tracked for _userScrollingImageRef state, but no auto-scroll
  }
})
```

**Issue**: This loop does nothing. It queries all images, iterates through incomplete ones, but the loop body is just a comment. The comment even acknowledges the tracking is vestigial.

**Recommendation**: Remove the entire block.

---

### LOW - Unused Parent State Ref

**Location**: `ChatFeed.tsx:764`

```typescript
let _manualScrollStateRef = false // Track manual scroll state from child component
```

**Issue**: This ref is set by the `onManualScrollStateChange` callback (line 940) but never read anywhere in the parent `ChatFeed` component.

**Recommendation**: Either use this state for something meaningful or remove the ref and keep only the callback for child component coordination.

---

### LOW - Vestigial Streaming Timeout for UI State

**Location**: `ChatFeed.tsx:601-609`

```typescript
// Track streaming mode for UI state (e.g., follow button appearance)
if (streamingTimeoutRef) {
  clearTimeout(streamingTimeoutRef)
}
streamingTimeoutRef = setTimeout(() => {
  streamingTimeoutRef = null
  setIsUserMessageAnchored(false)
  cancelRaf()
}, SCROLL_CONSTANTS.STREAMING_MODE_TIMEOUT)
```

**Issue**: This timeout sets `streamingTimeoutRef` to track streaming mode, but the only places it's checked are:

1. Line 499: `isStreamingMode` detection (used for legacy scroll behavior that could be simplified)
2. Lines 650, 664, 683: Follow button visual styling and aria labels

The streaming mode state could be simplified since it's now only used for cosmetic button styling, not scroll behavior.

**Recommendation**: Consider whether this complexity is needed just for button styling, or if a simpler approach would suffice.

---

### LOW - Redundant RAFs in forceScrollToBottom

**Location**: `ChatFeed.tsx:299-316`

```typescript
if (scrollContainerRef && !userScrollingManualRef) {
  const timeout1 = setTimeout(
    () => scrollToBottom("auto"),
    SCROLL_CONSTANTS.STANDARD_SCROLL_DELAY
  )
  const timeout2 = setTimeout(
    () => scrollToBottom("auto"),
    SCROLL_CONSTANTS.INITIAL_SCROLL_DELAY + 50
  )
  const timeout3 = setTimeout(
    () => scrollToBottom("auto"),
    SCROLL_CONSTANTS.INITIAL_SCROLL_DELAY * 3
  )
  // ...
}
```

**Issue**: Triple redundant scroll calls were likely added to handle race conditions in auto-scroll. With manual-only scrolling, forcing scroll 3 times in quick succession is unnecessary.

**Recommendation**: Simplify to a single `scrollToBottom("auto")` call.

---

## Summary Table

| Severity | Finding                                         | Lines Affected         | Action                  |
| -------- | ----------------------------------------------- | ---------------------- | ----------------------- |
| High     | Undefined `handleImageLoad` reference           | 382-385                | Remove block            |
| Medium   | Unused `_isUserMessageAnchored` getter          | 76                     | Destructure only setter |
| Medium   | Unused `__userScrollingImageRef`                | 79, 194, 350-354, 371  | Remove entirely         |
| Medium   | Unused `_persistentManualScrollDuringStreamRef` | 84, 196, 513, 541, 594 | Remove entirely         |
| Medium   | ~12 unused constants                            | constants.ts           | Remove or deprecate     |
| Medium   | Dead image tracking loop                        | 368-373                | Remove block            |
| Low      | Unused `_manualScrollStateRef`                  | 764, 940               | Remove or use           |
| Low      | Complex streaming timeout for button UI         | 601-609                | Simplify                |
| Low      | Triple redundant scroll calls                   | 299-316                | Simplify to single call |

---

## Estimated Cleanup Impact

- **Lines to remove**: ~25-35 lines of dead code
- **Constants to remove**: 12 unused constants (~20 lines)
- **Risk level**: Low - changes are removing unused code, not modifying behavior
- **Testing needed**: Smoke test scroll behavior, verify no runtime errors

---

## Conclusion

The ChatGPT-style scroll anchoring implementation successfully replaced the old auto-scroll behavior, but cleanup was incomplete. The underscore-prefixed variables and comments like "no longer needed" indicate the developer was aware of the dead code but left it in place.

The highest priority fix is the undefined `handleImageLoad` function reference which could cause runtime errors. The remaining items are cleanup opportunities that improve code maintainability and reduce cognitive overhead.

---

_Signed: Tide_ - Like water finding its path, I trace every flow from source to sink. The currents may have changed, but the old channels remain carved in the rock.
