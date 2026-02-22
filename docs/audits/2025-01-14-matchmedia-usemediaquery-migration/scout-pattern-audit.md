# Scout Pattern Audit Report: matchMedia -> useMediaQuery Migration

**Audit Date**: 2025-01-14
**Auditor**: Scout
**Focus**: Identifying `window.matchMedia` calls that should migrate to the `useMediaQuery` hook

---

## Executive Summary

Found **6 instances** of `window.matchMedia` usage across **4 files** in the source code. Of these:

- **2 Critical** - In reactive contexts that need migration
- **2 Low Priority** - One-time checks during initialization
- **2 Info** - The hook implementation itself and test file

---

## Background

The codebase has a `useMediaQuery` hook at `src/hooks/useMediaQuery.tsx` that provides reactive media query handling using Solid's `from` utility. Direct `window.matchMedia()` calls are problematic because:

1. They read the value once and don't update when media query state changes
2. Using them in `createMemo` or effects won't re-run when screen size/theme changes
3. The app won't respond to OS theme changes, screen resizing, etc.

---

## Findings by Severity

### Critical (Should Migrate)

#### 1. `src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx:353`

**Location**: Inside a `createEffect`

```typescript
// Minimize overlays on mobile (widescreen is handled by initial state)
createEffect(() => {
  const isSmall = window.matchMedia("(max-width: 768px)").matches
  if (isSmall) {
    setShowLegend(false)
    setShowNeuralActivity(false)
  }
})
```

**Issue**: This is inside a `createEffect`, which is a reactive context. However, the effect only runs once on mount since `matchMedia` is called directly and doesn't establish any reactive dependencies. If the user resizes from desktop to mobile, this won't trigger and the overlays won't collapse.

**Recommendation**: Use `useMediaQuery("(max-width: 768px)")` and react to its changes:

```typescript
const isSmall = useMediaQuery("(max-width: 768px)")

createEffect(() => {
  if (isSmall()) {
    setShowLegend(false)
    setShowNeuralActivity(false)
  }
})
```

**Priority**: HIGH - This affects user experience during responsive transitions

---

#### 2. `src/hooks/useMemoryNetwork.tsx:148`

**Location**: Inside an async function (`showMemoryNetwork`)

```typescript
const showMemoryNetwork = async (message: Memory) => {
  try {
    // Check if we're in widescreen mode using matchMedia (same as useMediaQuery)
    // This avoids scrollbar width inconsistencies with window.innerWidth
    const isWidescreen = window.matchMedia("(min-width: 1280px)").matches

    // Set loading and set root memory immediately
    context.setLoading(true)
    context.setCurrentRootMemory(message)

    // Only open modal if not in widescreen mode (widescreen shows sidebar instead)
    if (!isWidescreen) {
      openModal()
    }
    // ...
  }
}
```

**Issue**: This is called when a user clicks to show a memory network. While the check happens at click-time (so it gets the current value), if the user resizes their window while the modal is open, the modal behavior won't adapt. More importantly, this is a pattern that could be improved with proper reactive state.

**Note**: The comment says "same as useMediaQuery" but it's actually NOT the same - `useMediaQuery` is reactive, this is a one-shot check.

**Recommendation**: Consider using a reactive approach where widescreen state is tracked globally, or at minimum update the comment to be accurate. Since this is a click handler, the immediate check is acceptable but could be improved.

**Priority**: MEDIUM - Works for click-time checks but misleading comment and non-reactive pattern

---

### Low Priority (Acceptable Use)

#### 3. `src/lib/platform.ts:20-21`

**Location**: Initialization function `isPWAMode()`

```typescript
function isPWAMode(): boolean {
  return (
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      ("standalone" in window.navigator &&
        (window.navigator as { standalone?: boolean }).standalone)) ??
    false
  )
}
```

**Context**: This function is called once during platform detection and the result is cached in `cachedPlatformInfo`. PWA mode doesn't change during a session - you can't switch from browser to PWA without reloading the page.

**Assessment**: This is an acceptable use case. PWA detection is a one-time initialization check, and the value is correctly cached. Making this reactive would add unnecessary overhead for a value that fundamentally cannot change.

**Priority**: LOW - Acceptable one-time initialization pattern

---

### Info (No Action Required)

#### 4. `src/hooks/useMediaQuery.tsx:9`

**Location**: The hook implementation itself

```typescript
export function useMediaQuery(query: string): Accessor<boolean | undefined> {
  return from((set) => {
    if (typeof window === "undefined") {
      set(false)
      return () => {}
    }
    const media = window.matchMedia(query)
    set(media.matches)
    const listener = () => set(media.matches)
    media.addEventListener("change", listener)
    return () => media.removeEventListener("change", listener)
  })
}
```

**Assessment**: This IS the proper implementation. It correctly:

- Uses Solid's `from` to create a reactive signal
- Sets up a change listener so updates propagate
- Cleans up the listener on disposal

**Priority**: INFO - This is the reference implementation

---

#### 5. `src/hooks/useMediaQuery.test.tsx:63, 180`

**Location**: Test file

```typescript
Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: vi.fn(() => mockMediaQuery as MediaQueryList),
})
// ...
expect(window.matchMedia).toHaveBeenCalledWith(query)
```

**Assessment**: This is test infrastructure for mocking `matchMedia`. No action needed.

**Priority**: INFO - Test infrastructure

---

#### 6. `index.html:57`

**Location**: Inline script for PWA detection

```html
<script>
  if (
    ("standalone" in window.navigator && window.navigator.standalone) ||
    window.matchMedia("(display-mode: standalone)").matches
  ) {
    document.documentElement.classList.add("pwa-standalone")
  }
</script>
```

**Assessment**: This runs before the app loads to add CSS classes for styling. It's a one-time initialization that happens before any framework code runs. This is the correct pattern for early CSS class setup.

**Priority**: INFO - Pre-framework initialization, acceptable pattern

---

## Summary Table

| File                       | Line   | Severity | Context                           | Should Migrate             |
| -------------------------- | ------ | -------- | --------------------------------- | -------------------------- |
| `MemoriesNetworkGraph.tsx` | 353    | CRITICAL | `createEffect` - reactive context | YES                        |
| `useMemoryNetwork.tsx`     | 148    | CRITICAL | Async function - click handler    | YES (or improve comment)   |
| `platform.ts`              | 20-21  | LOW      | One-time PWA detection            | NO - cached initialization |
| `useMediaQuery.tsx`        | 9      | INFO     | Hook implementation               | NO - this IS the solution  |
| `useMediaQuery.test.tsx`   | 63,180 | INFO     | Test mocking                      | NO - test infrastructure   |
| `index.html`               | 57     | INFO     | Pre-framework init                | NO - early CSS setup       |

---

## Recommended Migration Order

1. **First**: `MemoriesNetworkGraph.tsx` - Direct impact on responsive UX
2. **Second**: `useMemoryNetwork.tsx` - Fix misleading comment, consider reactive pattern

---

## Example Migration Pattern

### Before (Non-reactive)

```typescript
createEffect(() => {
  const isSmall = window.matchMedia("(max-width: 768px)").matches
  if (isSmall) {
    setShowLegend(false)
  }
})
```

### After (Reactive with useMediaQuery)

```typescript
const isSmall = useMediaQuery("(max-width: 768px)")

createEffect(() => {
  if (isSmall()) {
    setShowLegend(false)
  }
})
```

---

## Good Usage Example

The `theme-provider.tsx` file demonstrates correct usage:

```typescript
// Reactive OS dark mode preference - updates when user changes OS theme
const prefersDark = useMediaQuery("(prefers-color-scheme: dark)")

// Resolve "system" to actual light/dark value (reactive to OS changes)
const effectiveTheme = createMemo(() => {
  const currentTheme = theme()
  if (currentTheme === "system") {
    return prefersDark() ? "dark" : "light"
  }
  return currentTheme
})
```

This correctly reacts to OS theme changes and updates the UI accordingly.

---

**Report Generated**: 2025-01-14
**Scout Pattern Auditor**
