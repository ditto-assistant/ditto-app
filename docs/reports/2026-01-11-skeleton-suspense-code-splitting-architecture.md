# Skeleton, Suspense & Code Splitting Architecture

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: SolidJS lazy loading, skeleton components, code splitting, modal registry, instant UI feedback, asynchronous rendering, Suspense boundaries

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Architecture Deep Dive](#architecture-deep-dive)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

This report documents the skeleton loading and code splitting architecture in the Ditto PWA, focusing on achieving instant, snappy modal openings through smart lazy loading patterns. The architecture uses a three-tier approach: synchronous skeleton rendering, async chunk loading via `LazyShow`, and internal data fetching within loaded components.

The key innovation is separating the **chunk loading phase** from the **data fetching phase** - skeletons only display during chunk loading (typically <100ms on fast connections), while loaded components handle their own data fetching states internally. This creates a perception of instant UI response.

[back to top](#table-of-contents)

---

## Key Accomplishments

- **Created detailed SettingsSkeleton** with 4-tab layout matching actual Settings modal structure
- **Established skeleton component patterns** - synchronous rendering with plain Tailwind divs
- **Implemented LazyShow pattern** - custom component for resource-based lazy loading with Show fallbacks
- **Centralized modal registry** in App.tsx for consistent lazy loading across all modals
- **Achieved instant modal opens** - skeleton appears synchronously, chunk loads in background

[back to top](#table-of-contents)

---

## Technical Changes

### LazyShow Component Pattern

The `LazyShow` component combines SolidJS's `createResource` for async module loading with `Show` for fallback handling:

```typescript
function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) {
  const [mod] = createResource(props.load)

  return (
    <Show when={mod()} fallback={props.fallback}>
      {(m) => props.children(m().default)}
    </Show>
  )
}
```

**Key benefits:**

- Skeleton renders synchronously (no waiting for JS chunk)
- Chunk loading happens in parallel with skeleton display
- Once loaded, component renders with its internal data fetching

### Modal Registry Architecture

All heavy modals are registered with lazy loading and skeleton fallbacks:

```typescript
const modalRegistry: ModalRegistry = {
  settings: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/Settings")}
        fallback={<SettingsSkeletonModal />}
      >
        {(Settings) => <Settings />}
      </LazyShow>
    ),
  },
  memories: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay")}
        fallback={
          <Modal id="memories" title="Neural Memory Network" icon={...}>
            <MemoriesSkeleton />
          </Modal>
        }
      >
        {(MemoriesOverlay) => <MemoriesOverlay />}
      </LazyShow>
    ),
  },
  // ... other modals
}
```

### Skeleton Component Design

All skeletons follow consistent design principles:

1. **Synchronous rendering** - Plain Tailwind divs, no async operations
2. **Subtle animation** - 2-second pulse, no aggressive scaling
3. **Accurate structure** - Match actual component layout closely
4. **Muted colors** - `bg-muted/60` for placeholder elements

**SettingsSkeleton example** (4 tabs with icons + Account tab content):

```typescript
export default function SettingsSkeleton() {
  return (
    <div class="flex flex-col h-full">
      {/* Tab bar with actual icons */}
      <div class="flex border-b border-border px-2 pt-2">
        <div class="flex items-center gap-1.5 px-3 py-2 border-b-2 border-primary">
          <Crown size={16} class="opacity-60" />
          <span class="text-sm font-medium opacity-60">Account</span>
        </div>
        {/* ... other tabs */}
      </div>

      {/* Content placeholders */}
      <div class="flex-1 p-4 space-y-6">
        {/* Subscription card, token balance, actions, theme selector */}
      </div>
    </div>
  )
}
```

[back to top](#table-of-contents)

---

## Code References

### Skeleton Components

- Frontend: [`src/components/modals/skeletons/SettingsSkeleton.tsx`](../../src/components/modals/skeletons/SettingsSkeleton.tsx) - Settings modal skeleton with 4-tab layout
- Frontend: [`src/components/modals/skeletons/PersonalitySkeleton.tsx`](../../src/components/modals/skeletons/PersonalitySkeleton.tsx) - Personality assessments skeleton
- Frontend: [`src/components/modals/skeletons/MemoriesSkeleton.tsx`](../../src/components/modals/skeletons/MemoriesSkeleton.tsx) - Memories dashboard skeleton

### Core Architecture

- Frontend: [`src/App.tsx`](../../src/App.tsx) - Modal registry, LazyShow component, skeleton wrappers
- Frontend: [`src/components/skeletons/AppSkeleton.tsx`](../../src/components/skeletons/AppSkeleton.tsx) - Full app skeleton for route transitions

### Modal Components (lazy loaded)

- Frontend: [`src/components/modals/Settings/Settings.tsx`](../../src/components/modals/Settings/Settings.tsx) - Settings with 4 tabs
- Frontend: [`src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx`](../../src/components/modals/MemoriesDashboard/MemoriesDashboardOverlay.tsx) - Memories modal
- Frontend: [`src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`](../../src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx) - Personality modal
- Frontend: [`src/components/modals/MemoryNetwork.tsx`](../../src/components/modals/MemoryNetwork.tsx) - Network visualization modal
- Frontend: [`src/components/modals/ImageViewer.tsx`](../../src/components/modals/ImageViewer.tsx) - Image preview modal

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Skeleton Shows During Data Fetching

**Problem**: Originally, skeletons would show not just during chunk loading but also during internal API calls, making the loading feel longer than necessary.

**Solution**: Restructured to use `LazyShow` pattern where skeleton ONLY shows during chunk loading. Once the component is loaded, it handles its own loading states internally with appropriate UI (spinners, empty states, etc.).

### Challenge 2: Deleted Skeletons That Were Actually Used

**Problem**: During dead code cleanup, MemoriesSkeleton and PersonalitySkeleton were incorrectly identified as unused and deleted, breaking the build.

**Solution**: Restored the needed skeletons. These are used in App.tsx's modal registry as fallbacks. Only SettingsSkeleton was truly dead (was using generic SimpleSkeleton).

### Challenge 3: Settings Using Generic Skeleton

**Problem**: Settings modal was using a generic `SimpleSkeleton` that didn't match its 4-tab structure, making the loading transition jarring.

**Solution**: Created dedicated `SettingsSkeleton` with:

- Accurate 4-tab bar with actual icons (Crown, Settings, MemoryStick, Skull)
- Account tab shown as active with primary color
- Content placeholders matching subscription cards, token balance, action buttons

### Challenge 4: Custom Pulse Animation Causing Scaling

**Problem**: A custom `@keyframes pulse` in `src/styles/animations.css` used `scale(1.1)` which **overrode Tailwind's default pulse** (opacity-only). This could cause skeleton elements to expand by 10% during animation, creating jankiness.

**Solution**: Renamed the custom keyframe to `scale-pulse` to avoid conflicting with Tailwind's default. Now skeletons correctly use Tailwind's opacity-based pulse animation which doesn't cause size changes.

```css
/* Before: Conflicted with Tailwind's pulse */
@keyframes pulse {
  50% {
    transform: scale(1.1);
  }
}

/* After: Separate keyframe for intentional scale effects */
@keyframes scale-pulse {
  50% {
    transform: scale(1.1);
  }
}
```

[back to top](#table-of-contents)

---

## Decisions Made

1. **LazyShow over Suspense** - SolidJS's Suspense can cause layout shifts. LazyShow with createResource + Show provides more predictable behavior.

2. **Skeleton renders full modal wrapper** - The `<Modal>` wrapper renders synchronously with skeleton inside, preventing any delay in modal appearance.

3. **Icons in skeletons** - Using actual Lucide icons (opacity-reduced) in tab bars rather than placeholder rectangles. Creates visual continuity.

4. **2-second pulse animation** - Slower than default to be subtle and non-distracting. Avoids aggressive scaling effects.

5. **Component-specific skeletons** - Each heavy modal gets its own skeleton matching its unique layout (vs. one generic skeleton).

6. **Inline skeleton definitions** - Simple skeletons (ImageViewer, MemoryNetwork) defined inline in App.tsx. Complex ones (Settings, Memories, Personality) get dedicated files.

[back to top](#table-of-contents)

---

## Architecture Deep Dive

### Loading Timeline

```
User clicks modal button
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│  SYNCHRONOUS (instant)                                      │
│  1. Modal state updates                                     │
│  2. Modal wrapper renders                                   │
│  3. Skeleton content renders                                │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│  ASYNC - Chunk Loading (~50-200ms on fast connections)      │
│  - Skeleton visible during this phase                       │
│  - Dynamic import() fetches JS chunk                        │
│  - Vite code splitting keeps chunks small                   │
└─────────────────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────────┐
│  COMPONENT RENDER                                           │
│  - Real component replaces skeleton                         │
│  - Component triggers its own data fetches                  │
│  - Component handles its own loading states                 │
└─────────────────────────────────────────────────────────────┘
```

### Modals by Loading Strategy

| Modal         | Skeleton            | Chunk Size | Notes                              |
| ------------- | ------------------- | ---------- | ---------------------------------- |
| Settings      | SettingsSkeleton    | ~15KB      | 4-tab structure, subscription data |
| Memories      | MemoriesSkeleton    | ~25KB      | Search, filters, memory cards      |
| Personality   | PersonalitySkeleton | ~20KB      | Assessment cards, progress         |
| MemoryNetwork | Inline skeleton     | ~40KB      | vis-network library                |
| ImageViewer   | Inline skeleton     | ~10KB      | Media viewer controls              |
| WhatsNew      | None (light)        | ~5KB       | Simple changelog                   |
| TokenCheckout | None (light)        | ~8KB       | Stripe integration                 |

### Why Not Standard lazy()?

SolidJS's `lazy()` with `<Suspense>` can cause issues:

1. Suspense boundary location affects what gets hidden
2. Parent suspense can hide unrelated content
3. Less control over fallback timing

`LazyShow` provides:

1. Explicit fallback per component
2. No suspense boundary propagation
3. Resource-based loading with fine control

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Visual Testing**: Verified skeleton layouts match actual component structures
- **Network Throttling**: Tested with slow 3G to confirm skeletons display appropriately
- **Cache Scenarios**: Verified behavior on first load vs. cached chunks
- **Typecheck**: All components pass tsgo strict mode

### Iteration Cycles

| Iteration | Focus             | Changes                            | Result             |
| --------- | ----------------- | ---------------------------------- | ------------------ |
| 1         | Generic skeleton  | Used SimpleSkeleton for Settings   | Jarring transition |
| 2         | Specific skeleton | Created SettingsSkeleton with tabs | Smooth transition  |
| 3         | Icon integration  | Added real icons to skeleton tabs  | Visual continuity  |

[back to top](#table-of-contents)

---

## Bundle Analysis (Production Build)

### Actual Chunk Sizes

| Chunk                     | Size  | Gzipped | Notes                     |
| ------------------------- | ----- | ------- | ------------------------- |
| **main**                  | 618KB | 188KB   | Core app bundle           |
| **MemoryNetwork**         | 557KB | 168KB   | vis-network library heavy |
| **HomeScreen**            | 73KB  | 24KB    | Main chat interface       |
| **useWhatsNew**           | 57KB  | 18KB    | Changelog data            |
| **PersonalityAssessment** | 48KB  | 13KB    | Assessment cards          |
| **MemoriesDashboard**     | ~14KB | ~5KB    | Combined chunks           |
| **Login**                 | 13KB  | 4KB     | Auth flow                 |
| **ImageViewer**           | 8KB   | 3KB     | Media viewer              |

**Observation**: MemoryNetwork is the heaviest chunk due to vis-network graph library. Worth considering alternate visualization or further code splitting.

### Prefetching Strategy

The app already implements **prefetching on mount** rather than hover-based prefetching. This was an intentional decision to support mobile devices where hover isn't available.

[back to top](#table-of-contents)

---

## Modal Skeleton Coverage Analysis

### Current Coverage

| Modal            | Has Skeleton           | Lazy Loaded | Data Fetch on Mount  |
| ---------------- | ---------------------- | ----------- | -------------------- |
| Settings         | ✅ SettingsSkeleton    | ✅ Yes      | Light (context)      |
| Memories         | ✅ MemoriesSkeleton    | ✅ Yes      | Medium (search)      |
| Personality      | ✅ PersonalitySkeleton | ✅ Yes      | Medium (assessments) |
| MemoryNetwork    | ✅ Inline skeleton     | ✅ Yes      | Heavy (graph data)   |
| ImageViewer      | ✅ Inline skeleton     | ✅ Yes      | None                 |
| TokenCheckout    | ❌ LoadingSpinner      | ❌ Inline   | Light (balance)      |
| WhatsNew         | ❌ None needed         | ❌ Inline   | None (static)        |
| MemoryNodeViewer | ❌ None needed         | ❌ Inline   | None (context)       |
| ComposeModal     | ❌ None needed         | ❌ Inline   | None                 |

### Recommendation

**TokenModal** is the only modal that could benefit from a dedicated skeleton. Currently shows a generic `LoadingSpinner` while fetching user balance. A proper skeleton would show:

- Current balance card placeholder
- Pricing tier cards as animated placeholders
- Action button placeholders

Priority: Low - the current LoadingSpinner is acceptable.

[back to top](#table-of-contents)

---

## Loading State Consistency

### Animation Patterns

| Type           | Animation                                 | Duration   | Used In           |
| -------------- | ----------------------------------------- | ---------- | ----------------- |
| Skeleton pulse | `animate-[pulse_2s_ease-in-out_infinite]` | 2s         | Modal skeletons   |
| Tailwind pulse | `animate-pulse`                           | Default    | Generic skeletons |
| Spin           | `animate-spin`                            | Infinite   | Lucide icons      |
| Custom spinner | CSS keyframes                             | 0.75-1.25s | LoadingSpinner    |
| Bounce dots    | `animate-bounce`                          | Staggered  | TypingIndicator   |

### Loading State Types

1. **Structural Skeletons** - For layout placeholders (modals, feed)
2. **Action Spinners** - For buttons/async operations
3. **Progress Indicators** - For multi-step processes (SyncIndicator)
4. **Typing Indicators** - For chat assistant responses

### Consistency Notes

- All modal skeletons use consistent 2s pulse animation
- Skeletons use `bg-muted/60` for placeholder elements
- Custom CSS spinner has 4 concentric rings with different speeds
- SolidJS requires getter functions for reactivity (`isLoading()` not `isLoading`)

[back to top](#table-of-contents)

---

## Next Steps

1. ~~**Measure chunk sizes**~~ ✅ Done - See Bundle Analysis section
2. ~~**Preload on hover**~~ N/A - Already using mount-based prefetch for mobile
3. **Loading states consistency pass** - Create separate report documenting all loading states and standardizing patterns
4. **TokenModal skeleton** (optional) - Replace LoadingSpinner with proper skeleton
5. **MemoryNetwork optimization** - Consider lazy loading vis-network or alternative lighter visualization
6. **Service worker caching** - Verify chunks are cached for instant subsequent loads

[back to top](#table-of-contents)
