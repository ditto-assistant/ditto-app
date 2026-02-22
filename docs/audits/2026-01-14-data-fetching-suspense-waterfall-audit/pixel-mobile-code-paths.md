# Pixel's Mobile Code Paths Audit Report

**Auditor**: Pixel
**Specialty**: Mobile & Responsive Optimization
**Date**: 2026-01-14
**Scope**: Code that runs on mobile but shouldn't

---

## Executive Summary

The codebase shows **good responsive architecture** with proper separation of mobile and desktop layouts via `LayoutSelector`. The recent fix that moved `useSubjectGraph` into `DesktopLayout` demonstrates the correct pattern for desktop-only hooks. However, there are still a few areas where mobile devices execute code unnecessarily, though the impact is minimal.

**Status**: Minor Issues - Mostly Well-Architected

---

## Responsive Pattern Inventory

| Component                      | Pattern                                                                                          | Issue                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `LayoutSelector.tsx:18`        | `useMediaQuery("(min-width: 1280px)")` with `<Show>` to render `DesktopLayout` or `MobileLayout` | GOOD - Desktop-only hooks inside DesktopLayout            |
| `TopBar.tsx:23`                | `useMediaQuery("(min-width: 1280px)")` for chevron indicator                                     | Minor - Query runs on mobile just to show/hide UI element |
| `AppSkeleton.tsx:12`           | `useMediaQuery("(min-width: 1280px)")` for skeleton variant                                      | GOOD - Only controls UI                                   |
| `DesktopLayout.tsx:78`         | `useSubjectGraph(7)` called inside DesktopLayout                                                 | GOOD - Only runs on desktop                               |
| `MemoriesNetworkGraph.tsx:193` | `getPlatformInfo().isMobile` for physics tuning                                                  | GOOD - Platform info is cached                            |
| `MemoriesNetworkGraph.tsx:353` | `window.matchMedia("(max-width: 768px)")`                                                        | Minor - One-time check in effect                          |
| `useMemoryNetwork.tsx:148`     | `window.matchMedia("(min-width: 1280px)")`                                                       | GOOD - Runtime check, not reactive hook                   |
| `ChatFeed.tsx:824`             | `getPlatformInfo()`                                                                              | GOOD - Cached singleton                                   |
| `SendMessage.tsx:100`          | `getPlatformInfo()`                                                                              | GOOD - Cached singleton                                   |

---

## Findings

### Low Priority Issues

#### 1. TopBar `useMediaQuery` Call on Mobile

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/TopBar.tsx:23`
**Impact**: Minimal - creates one matchMedia listener on mobile for chevron display

```tsx
const TopBar: Component = () => {
  const { effectiveTheme } = useTheme()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")  // Called on mobile

  // ... later used only for:
  showChevron={isWidescreen()}  // Show/hide chevron indicator
```

**Assessment**: The `useMediaQuery` hook is lightweight (just sets up one matchMedia listener), but this runs on mobile solely to decide whether to show a chevron indicator. The chevron is never visible on mobile, so this is technically unnecessary but the overhead is negligible.

**Recommendation**: Low priority - could wrap chevron logic in a conditional component but not worth the complexity for such minimal overhead.

---

#### 2. MemoriesNetworkGraph Effect-Time Media Query

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx:352-358`

```tsx
createEffect(() => {
  const isSmall = window.matchMedia("(max-width: 768px)").matches
  if (isSmall) {
    setShowLegend(false)
    setShowNeuralActivity(false)
  }
})
```

**Assessment**: This is a one-time check in an effect to collapse legend/neural activity on mobile. Since this component is modal-based and not rendered on initial load, the overhead is acceptable.

**Recommendation**: No action needed - this is appropriate for modal content.

---

### Positive Observations

#### 1. LayoutSelector Pattern (EXCELLENT)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/LayoutSelector.tsx`

```tsx
export default function LayoutSelector(props: LayoutSelectorProps) {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")

  return (
    <Show
      when={isWidescreen()}
      fallback={<MobileLayout ... />}
    >
      <DesktopLayout ... />
    </Show>
  )
}
```

This is the **correct pattern** for responsive layout switching. The `<Show>` component conditionally renders `DesktopLayout` vs `MobileLayout`, ensuring that:

- Desktop-only hooks (like `useSubjectGraph`) inside `DesktopLayout` never execute on mobile
- Mobile-only code stays in `MobileLayout`

#### 2. useSubjectGraph Placement (EXCELLENT - Recent Fix)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/DesktopLayout.tsx:78`

```tsx
// Graph view state - use subject graph hook with full Memory objects
// This hook is only called in DesktopLayout, not on mobile
const subjectGraphResult = useSubjectGraph(7)
```

The `useSubjectGraph` hook, which fetches top memory subjects for the desktop sidebar, is now correctly placed inside `DesktopLayout`. This prevents the API call from running on mobile where the sidebar is never shown.

#### 3. Cached Platform Detection (EXCELLENT)

**File**: `/Users/peyton/code/ditto/ditto-app/src/lib/platform.ts`

```tsx
let cachedPlatformInfo: PlatformInfo | null = null

export function getPlatformInfo(): PlatformInfo {
  if (!cachedPlatformInfo) {
    cachedPlatformInfo = calculatePlatformInfo()
  }
  return cachedPlatformInfo
}
```

Platform detection is calculated once and cached. Multiple components calling `getPlatformInfo()` share the same cached result, avoiding repeated computations.

#### 4. Mobile-Specific Physics Optimization (GOOD)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesNetworkGraph.tsx:884-903`

```tsx
// Mobile-specific physics optimizations
...(isMobile && {
  stabilization: {
    enabled: true,
    iterations: 200, // Fewer iterations for faster stabilization on mobile
    updateInterval: 50, // Slower updates for better performance on mobile
    onlyDynamicEdges: false,
  },
  // Reduce physics complexity on mobile for better performance
  forceAtlas2Based: {
    gravitationalConstant: -60, // Reduced gravity for more stable layout
    // ...
  },
})
```

The graph visualization appropriately reduces physics complexity on mobile for better performance.

#### 5. MobileLayout is Lightweight (EXCELLENT)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/MobileLayout.tsx`

```tsx
export default function MobileLayout(props: MobileLayoutProps) {
  return (
    <div class="app fixed inset-0 touch-pan-y flex flex-col">
      <div class="shrink-0">{props.topBar}</div>
      <main class="flex-1 min-h-0 overflow-hidden">{props.chatFeed}</main>
      <footer class="shrink-0">{props.sendMessage}</footer>
    </div>
  )
}
```

The mobile layout is a pure presentational component with no hooks or data fetching. All mobile-specific behavior is handled through props passed from parent components.

---

## Architecture Assessment

### Data Fetching on Mobile

| Hook                     | Called On                        | Mobile Needed?       | Status  |
| ------------------------ | -------------------------------- | -------------------- | ------- |
| `useSubjectGraph`        | DesktopLayout only               | No                   | CORRECT |
| `useTopSubjects`         | SendMessage (via useMemoryStats) | Yes - for AI context | CORRECT |
| `useConversationHistory` | ChatFeed                         | Yes                  | CORRECT |
| `useMemoryNetwork`       | Provider (context)               | Yes - for modal      | CORRECT |

### Mobile Waterfall Analysis

The primary mobile load path is:

1. `App.tsx` renders providers
2. `AuthenticatedRoute` ensures auth
3. `HomeScreen` renders `LayoutSelector`
4. `LayoutSelector` checks `isWidescreen` and renders `MobileLayout`
5. `MobileLayout` receives pre-rendered children (TopBar, ChatFeed, SendMessage)

**Result**: No unnecessary desktop data fetching on mobile. The `useSubjectGraph` fix ensures the sidebar graph data is never requested on mobile.

---

## Recommendations

1. **No immediate action required** - The codebase is well-architected for responsive data fetching.

2. **Continue using the LayoutSelector pattern** - When adding new desktop-only features, ensure any associated hooks are placed inside `DesktopLayout`, not in shared components.

3. **Document the pattern** - Consider adding a comment in `LayoutSelector.tsx` explaining why desktop-only hooks must be inside `DesktopLayout`:

   ```tsx
   /**
    * IMPORTANT: Any hooks that fetch desktop-only data (like useSubjectGraph)
    * must be called INSIDE DesktopLayout, not in this component or shared children.
    * This ensures mobile devices never make unnecessary API requests.
    */
   ```

4. **Low priority**: The TopBar `useMediaQuery` call could theoretically be optimized by moving the chevron into a separate component that only renders on desktop, but the overhead is negligible (one matchMedia listener).

---

## Summary

The recent fix to move `useSubjectGraph` into `DesktopLayout` was exactly the right approach. The codebase now follows a clean pattern where:

- **LayoutSelector** handles the responsive split at the layout level
- **DesktopLayout** contains desktop-only hooks (`useSubjectGraph`)
- **MobileLayout** is a pure presentational component
- **Shared components** (ChatFeed, SendMessage, TopBar) don't fetch desktop-only data

This architecture prevents mobile waterfalls effectively. Mobile devices only fetch data they actually need (conversation history, user data, top subjects for AI context).

---

_Report by Pixel - Making mobile smooth, one viewport at a time_
