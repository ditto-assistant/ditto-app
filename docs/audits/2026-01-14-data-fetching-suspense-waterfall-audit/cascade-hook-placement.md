# Cascade's Hook Placement Audit Report

**Auditor**: Cascade
**Specialty**: Data Flow & Hook Placement
**Date**: 2026-01-14
**Scope**: Conditional hook usage patterns in SolidJS components

---

## Executive Summary

The recent fix (commit `f79413ac`) successfully addressed the primary hook placement anti-pattern by moving `useSubjectGraph` into `DesktopLayout` exclusively. After thorough analysis, **no remaining critical issues** of the same pattern were found. The codebase demonstrates good practices overall, with proper use of conditional rendering, `enabled` flags in React Query hooks, and appropriate Suspense boundaries.

**Status**: Clear (with minor observations)

---

## Findings

### Critical

No critical issues found.

The fix in commit `f79413ac` addressed the main issue:

- **Before**: `HomeScreen` called `useSubjectGraph(7)` unconditionally, causing mobile to trigger unnecessary data fetches
- **After**: `LayoutSelector` conditionally renders `DesktopLayout` or `MobileLayout`, with `useSubjectGraph` only called inside `DesktopLayout`

**Evidence of fix:**

```tsx
// src/components/LayoutSelector.tsx (lines 16-38)
/**
 * Thin layout selector that renders either MobileLayout or DesktopLayout
 * based on screen width. This ensures desktop-only hooks (like useSubjectGraph)
 * are only called when the desktop layout is actually rendered.
 */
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

```tsx
// src/components/DesktopLayout.tsx (lines 77-78)
// This hook is only called in DesktopLayout, not on mobile
const subjectGraphResult = useSubjectGraph(7)
```

### High

No high-priority issues found.

### Medium

No medium-priority issues found.

### Low

No low-priority issues found.

### Info

**1. `MemoriesDashboardContent` also uses `useSubjectGraph`**

Location: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx` (line 52)

```tsx
// Use subject graph hook with full Memory objects
const subjectGraphResult = useSubjectGraph(7)
```

**Assessment**: This is NOT an issue. The `MemoriesDashboardContent` is loaded lazily via `LazyModal` when the memories modal is opened by user action. The fetch only occurs when the user explicitly opens the memories dashboard, regardless of device type.

**2. `SendMessage` uses `createMemoryStats` on both mobile and desktop**

Location: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx` (line 128)

```tsx
const memoryStats = createMemoryStats()
```

**Assessment**: This is intentional behavior. The `memoryStats` data is used to provide AI context during message prompts (line 491):

```tsx
memoryStats: stringifyTopSubjects(memoryStats.topSubjects),
```

This fetch is required on both mobile and desktop for the AI to have context about the user's memory subjects.

**3. Data fetching hooks properly use `enabled` flags**

All major data-fetching hooks properly use the `enabled` option to prevent unnecessary fetches:

- `useSubjectGraph` (line 59): `enabled: !!user()?.uid`
- `useTopSubjects` uses the same pattern
- `useMemoryCount` (line 58-59): `enabled: !!user()?.uid`
- `useConversationHistory` uses similar conditional enabling

**4. Suspense boundaries are appropriately placed**

The codebase uses Suspense boundaries correctly:

- `App.tsx` wraps route components with `<Suspense>` for code-splitting
- `DesktopLayout` uses `<Suspense>` around sidebar views (lines 605-728)
- `LazyModal` uses `createResource` without Suspense suspension for modals

---

## Positive Observations

- **Good**: The `LayoutSelector` pattern is an excellent solution for preventing mobile from loading desktop-only data
- **Good**: React Query's `enabled` option is consistently used to prevent fetches for unauthenticated users
- **Good**: `LazyModal` uses `createResource` with `suspense: false` to prevent internal data fetches from triggering the skeleton
- **Good**: Data-fetching hooks use `staleTime` and `gcTime` appropriately for caching
- **Good**: Modal data is lazily loaded when modals are opened, not on app initialization

---

## Recommendations

1. [x] The main waterfall issue has been fixed via the `LayoutSelector` pattern
2. [ ] Consider documenting the `LayoutSelector` pattern in a coding guidelines doc as a reference for future developers
3. [ ] If adding new desktop-only features with data fetching, ensure hooks are placed inside `DesktopLayout` rather than shared parent components

---

_Report by Cascade - Following the data flow wherever it leads_
