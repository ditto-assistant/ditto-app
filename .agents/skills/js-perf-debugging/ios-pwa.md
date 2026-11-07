# iOS PWA & Platform-Specific Issues

## iOS Safe Area Styling

### Problem

iOS controls safe area colors from document level, not component level.

### Solution

```css
html,
body {
  background: var(--your-gradient);
  min-height: calc(100% + env(safe-area-inset-top));
  background-attachment: fixed;
}
```

### Meta Tag Alignment

Update `theme-color` to match gradient's base color:

```html
<meta name="theme-color" content="#1a1a2e" />
```

## Camera/Media Stream Stability

### iOS PWA Black Screen

**Problem**: Race condition checking device enumeration without waiting.

**Fix**: Use `facingMode` constraint directly:

```typescript
// BAD - relies on device enumeration
const devices = await navigator.mediaDevices.enumerateDevices()
const camera = devices.find((d) => d.label.includes("front"))

// GOOD - let browser handle selection
const stream = await navigator.mediaDevices.getUserMedia({
  video: { facingMode: "user" }, // or 'environment' for back
})
```

### Pinch-to-Zoom Implementation

```typescript
let initialDistance = 0
let zoomLevel = 1

const handleTouchStart = (e: TouchEvent) => {
  if (e.touches.length === 2) {
    initialDistance = getDistance(e.touches[0], e.touches[1])
  }
}

const handleTouchMove = (e: TouchEvent) => {
  if (e.touches.length === 2 && initialDistance > 0) {
    const currentDistance = getDistance(e.touches[0], e.touches[1])
    zoomLevel = Math.min(Math.max(currentDistance / initialDistance, 1), 3)
    element.style.transform = `scale(${zoomLevel})`
  }
}

const getDistance = (t1: Touch, t2: Touch) => {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY)
}
```

### Front Camera Mirror + Zoom

Combine transforms:

```typescript
element.style.transform = `scaleX(-1) scale(${zoomLevel})`
```

## iOS Keyboard Handling

### Detecting Keyboard

```typescript
onSettled(() => {
  if (!isIOS || !window.visualViewport) return

  let initialHeight = window.visualViewport.height

  const handleKeyboard = () => {
    const vv = window.visualViewport
    if (!vv) return

    const keyboardHeight = initialHeight - vv.height
    const isKeyboardOpen = keyboardHeight > 150

    document.documentElement.style.setProperty(
      "--ios-keyboard-height",
      isKeyboardOpen ? `${keyboardHeight}px` : "0px"
    )

    document.body.classList.toggle("ios-keyboard-open", isKeyboardOpen)
  }

  window.visualViewport.addEventListener("resize", handleKeyboard)

  return () => {
    window.visualViewport?.removeEventListener("resize", handleKeyboard)
    document.body.classList.remove("ios-keyboard-open")
    document.documentElement.style.removeProperty("--ios-keyboard-height")
  }
})
```

## PWA Viewport Height Fix

### Problem

Android PWA `100dvh` doesn't update correctly after app refresh/update.

### Solution

```typescript
onSettled(() => {
  const updateHeight = () => {
    const vh = window.innerHeight * 0.01
    document.documentElement.style.setProperty("--vh", `${vh}px`)
  }

  updateHeight()

  // Recalculate after browser chrome settles
  const settleTimer = setTimeout(updateHeight, 500)

  window.addEventListener("resize", updateHeight)
  window.addEventListener("orientationchange", updateHeight)

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", updateHeight)
  }

  return () => {
    clearTimeout(settleTimer)
    window.removeEventListener("resize", updateHeight)
    window.removeEventListener("orientationchange", updateHeight)
    window.visualViewport?.removeEventListener("resize", updateHeight)
  }
})
```

### Using the CSS Variable

```css
.full-height {
  height: calc(var(--vh, 1vh) * 100);
}
```

## Platform Detection

```typescript
export function getPlatformInfo() {
  const ua = navigator.userAgent
  const isIOS = /iPad|iPhone|iPod/.test(ua)
  const isAndroid = /Android/.test(ua)
  const isPWA =
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true

  return { isIOS, isAndroid, isPWA }
}

// Apply platform classes for CSS targeting
export function applyPlatformClasses() {
  const { isIOS, isAndroid, isPWA } = getPlatformInfo()

  if (isIOS) document.body.classList.add("ios")
  if (isAndroid) document.body.classList.add("android")
  if (isPWA) document.body.classList.add("pwa")
}
```

## Common iOS PWA Issues

| Issue                   | Cause                         | Fix                         |
| ----------------------- | ----------------------------- | --------------------------- |
| Safe area wrong color   | Background on wrong element   | Set on html/body            |
| Black camera screen     | Device enumeration race       | Use facingMode directly     |
| Keyboard pushes content | No viewport compensation      | Use visualViewport API      |
| Wrong viewport height   | 100vh includes browser chrome | Use custom --vh variable    |
| Scroll bounce           | iOS overscroll                | `overscroll-behavior: none` |

## Testing Checklist

- [ ] Test on actual iOS device (simulator misses some issues)
- [ ] Test PWA installed vs browser
- [ ] Test keyboard open/close transitions
- [ ] Test orientation changes
- [ ] Verify safe area colors match design
- [ ] Test camera in both PWA and browser modes
