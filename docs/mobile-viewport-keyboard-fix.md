# Mobile Viewport & Keyboard Fix Report

## Summary

Fixed viewport height and keyboard handling issues that caused scrolling problems and layout shifts on iOS and Android mobile platforms.

---

## Issues Fixed

### 1. ChatFeed Scrolling Broken (iOS & Android)

**Symptom:** ChatFeed could not scroll on mobile devices.

**Root Cause:** The `.chat-feed-container` had `flex: 1` which made it grow to its full content height (38,664px) instead of being constrained to its parent's height (694px). The scroll container wasn't actually overflowing - it was just enormous.

**Fix:**

- Added `height: 100%` and `max-height: 100%` to `.chat-feed-container` in `ChatFeed.css`
- Added `overflow-hidden` class to the wrapper div in `WidescreenLayout.tsx`

```css
/* ChatFeed.css */
.chat-feed-container {
  height: 100%; /* CRITICAL: Must be constrained to parent height */
  max-height: 100%;
}
```

### 2. iOS Keyboard Upshift (Extra Scrollable Space)

**Symptom:** When iOS keyboard opened, the viewport was pushed up, creating extra scrollable space "under" the keyboard.

**Root Cause:** **Double reduction** of viewport height:

1. iOS `100dvh` already contracts when keyboard opens (dynamic viewport unit)
2. Our CSS also subtracted `--ios-keyboard-height` from the height
3. Result: viewport shrunk TWICE

**Fix:** Removed the height subtraction since `dvh` handles it automatically:

```css
/* ios.css - BEFORE (problematic) */
body.ios-keyboard-open .app {
  height: calc(100% - var(--ios-keyboard-height, 0px)); /* REMOVED */
  overscroll-behavior: none;
}

/* ios.css - AFTER (fixed) */
body.ios-keyboard-open .app {
  /* Let 100dvh handle keyboard adjustment naturally */
  overscroll-behavior: none;
}
```

### 3. Platform-Specific Viewport Heights

**Symptom:** Different platforms handle viewport units differently with keyboards.

**Solution:** Implemented platform detection and platform-specific CSS:

```typescript
// platform.ts - Added Android detection and platform classes
export function applyPlatformClasses(): void {
  const { isIOS, isAndroid, isPWA, isMobile } = getPlatformInfo()
  // Adds: platform-ios, platform-android, platform-pwa, platform-mobile
}
```

```css
/* global.css - Platform-specific viewport handling */

/* iOS: Use dvh which adjusts for keyboard */
body.platform-ios .app {
  height: 100dvh;
}

/* Android: Use vh with JS-calculated fallback (dvh is unreliable) */
body.platform-android .app {
  height: 100vh;
  height: calc(var(--vh, 1vh) * 100);
}
```

---

## Key Technical Insights

### iOS Safari Viewport Units

- `100dvh` (dynamic viewport height) = viewport that changes with browser chrome AND keyboard
- `100svh` (small viewport height) = viewport without browser chrome (fixed)
- `100lvh` (large viewport height) = full viewport including browser chrome (fixed)

**Lesson:** Don't manually subtract keyboard height when using `dvh` - it already handles this.

### Android PWA Viewport

- `dvh` is unreliable on Android PWA
- Use JavaScript-calculated `--vh` variable instead
- Update on resize/orientation change via `visualViewport` API

### Platform Detection

```typescript
// Reliable platform detection
const isIOS =
  /iPad|iPhone|iPod/.test(userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
const isAndroid = /android/i.test(userAgent)
```

---

## Files Modified

| File                                  | Changes                                              |
| ------------------------------------- | ---------------------------------------------------- |
| `src/styles/platform/ios.css`         | Removed double height reduction on keyboard open     |
| `src/styles/global.css`               | Added platform-specific viewport height rules        |
| `src/components/ChatFeed.css`         | Added height constraints for scroll container        |
| `src/components/WidescreenLayout.tsx` | Added overflow-hidden to wrapper                     |
| `src/lib/platform.ts`                 | Added isAndroid detection and applyPlatformClasses() |
| `src/App.tsx`                         | Call applyPlatformClasses() on mount                 |

---

## Testing Checklist

### iOS Safari / PWA

- [x] ChatFeed scrolls normally
- [x] Keyboard opens without upshift
- [x] No extra scrollable space under keyboard
- [x] Keyboard dismiss returns to correct state

### Android Chrome / PWA

- [x] ChatFeed scrolls normally
- [x] Keyboard handling works correctly
- [x] No regression from iOS fixes

---

## Date

January 2026
