# Prism CSS Audit Report

**Audit**: ChatFeed Scroll Anchoring Cleanup
**File**: `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.css`
**Auditor**: Prism (CSS & Dead Style Auditor)
**Date**: 2026-01-18

---

## Executive Summary

ChatFeed.css contains **219 lines** of CSS with several classes that are no longer used by the current ChatFeed.tsx implementation. After the scroll anchoring refactor removed auto-scroll behaviors, some supporting styles became orphaned. Additionally, there's a duplicate keyframe definition and CSS for legacy scroll behavior that should be cleaned up.

---

## Findings

### HIGH: Dead CSS Classes - `loading-indicator` and `loading-spinner` (Lines 173-198)

**Severity**: High
**Impact**: 26 lines of dead code

The `.loading-indicator` (lines 173-188) and `.loading-spinner` (lines 190-198) classes are defined in ChatFeed.css but are **never used** in ChatFeed.tsx.

**Evidence from ChatFeed.tsx**:

- The loading state now uses `<MessageSkeleton />` component (line 913)
- The typing indicator uses `<TypingIndicator />` component (line 1133)
- Neither of these components reference the `.loading-indicator` or `.loading-spinner` classes from ChatFeed.css

**Note**: The `.loading-spinner` class IS used elsewhere (LoadingSpinner.tsx, ImageViewer.css, MemoryNetwork.css), but those files have their own definitions or use `animations.css`. The ChatFeed.css definition is orphaned.

```css
/* DEAD CODE - Lines 173-198 */
.loading-indicator {
  position: sticky;
  top: 0;
  display: flex;
  ...
}

.loading-spinner {
  width: 20px;
  height: 20px;
  ...
}
```

**Recommendation**: Remove lines 173-198 entirely.

---

### MEDIUM: Duplicate `@keyframes spin` Definition (Lines 214-218)

**Severity**: Medium
**Impact**: Redundancy and potential override conflicts

ChatFeed.css imports `../styles/animations.css` (line 2), which already defines `@keyframes spin` (lines 2-10 of animations.css). ChatFeed.css then redefines the same keyframe.

```css
/* ChatFeed.css line 214-218 - DUPLICATE */
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* animations.css lines 2-10 - ORIGINAL */
@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
```

The ChatFeed.css version uses a shorthand (no `from` definition), but the result is identical since `rotate(0deg)` is the default. However, this creates unnecessary duplication.

**Recommendation**: Remove the `@keyframes spin` definition from ChatFeed.css (lines 214-218).

---

### MEDIUM: Orphaned Scrollbar Styles for Non-Scrolling Container (Lines 31-42)

**Severity**: Medium
**Impact**: Misleading/dead code

The `.chat-feed-container` has `overflow-y: hidden` (line 10), yet there are scrollbar customization rules for `.chat-feed-container::-webkit-scrollbar*` (lines 31-42).

```css
.chat-feed-container {
  ...
  overflow-y: hidden;  /* Container doesn't scroll */
  ...
}

/* These rules never apply because container doesn't scroll */
.chat-feed-container::-webkit-scrollbar {
  width: 6px;
}
.chat-feed-container::-webkit-scrollbar-track {
  background: transparent;
}
.chat-feed-container::-webkit-scrollbar-thumb {
  background-color: var(--scrollbar-thumb-color);
  border-radius: 6px;
}
```

The actual scrolling container is `.messages-scroll-view` (inside `CustomScrollToBottom`), which has its own scrollbar styles at lines 150-164.

**Recommendation**: Remove lines 31-42 (scrollbar styles for `.chat-feed-container`).

---

### LOW: Vestigial Comment About "Different Approach" (Line 148)

**Severity**: Low
**Impact**: Confusing documentation

Line 148 contains a cryptic comment:

```css
/* We're using a different approach to fix iOS avatar clicking issues */
```

This comment doesn't explain what the "different approach" is or reference where to find it. It appears to be leftover from a previous refactor.

**Recommendation**: Either expand the comment to be useful or remove it.

---

### INFO: CSS Classes Verified as USED

The following classes are actively used and should be **preserved**:

| Class                                                         | Used In                                                               | Line in CSS |
| ------------------------------------------------------------- | --------------------------------------------------------------------- | ----------- |
| `.chat-feed-container`                                        | ChatFeed.tsx:907                                                      | 4           |
| `.messages-container`                                         | ChatFeed.tsx:926                                                      | 44          |
| `.messages-scroll-view`                                       | ChatFeed.tsx:927, scroll-preservation.ts, ios.css                     | 139         |
| `.custom-scroll-view`                                         | ChatFeed.tsx:635 (fallback)                                           | 140         |
| `.follow-button`                                              | ChatFeed.tsx:649                                                      | 60          |
| `.follow-button.streaming-interrupted`                        | ChatFeed.tsx:651                                                      | 120         |
| `.message-pair`                                               | ChatFeed.tsx:975, 1088, 1131, MemoryNetwork.css, WidescreenLayout.css | 166         |
| `.empty-chat-message`                                         | ChatFeed.tsx:918                                                      | 200         |
| `@keyframes pulse-attention`                                  | Used by `.streaming-interrupted`                                      | 126         |
| `.widescreen-chat-content .messages-container`                | DesktopLayout.tsx:499 applies parent class                            | 55          |
| `.widescreen-chat-content .messages-container .follow-button` | Same context                                                          | 104         |

---

### INFO: Potential Dead JavaScript Reference

While reviewing ChatFeed.tsx, I noticed a cleanup function references `handleImageLoad` (line 384) which is **never defined**:

```typescript
// Line 384 in ChatFeed.tsx - references undefined function
img.removeEventListener("load", handleImageLoad)
```

This appears to be leftover from removed auto-scroll-on-image-load functionality. The cleanup will silently no-op since the listener was never added, but this is dead code.

**Recommendation**: Remove the `handleImageLoad` removeEventListener call from the cleanup function.

---

## Summary of Recommended Removals

| Lines   | Description                                        | Savings  |
| ------- | -------------------------------------------------- | -------- |
| 31-42   | Scrollbar styles for non-scrolling container       | 12 lines |
| 148     | Orphaned comment                                   | 1 line   |
| 173-198 | Unused `.loading-indicator` and `.loading-spinner` | 26 lines |
| 214-218 | Duplicate `@keyframes spin`                        | 5 lines  |

**Total**: 44 lines of dead CSS to remove (20% of file)

---

## Conclusion

ChatFeed.css has accumulated some cruft during the scroll anchoring refactor. The `.loading-indicator` and `.loading-spinner` classes are the most significant dead code, likely remnants from before the switch to dedicated skeleton and typing indicator components. The duplicate keyframe and orphaned scrollbar styles add unnecessary bloat.

The good news? The core scroll-related styles (`.follow-button`, `.messages-scroll-view`, `.message-pair`, etc.) are all actively used and properly integrated.

---

_Signed with ruthless efficiency,_
**Prism**

_"If it's not rendering, it's not staying."_
