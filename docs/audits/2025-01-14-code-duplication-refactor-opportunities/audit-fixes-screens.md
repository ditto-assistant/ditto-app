# Audit Fixes Plan - Screens/Skeletons Code Duplication

**Source Audit**: `/Users/peyton/code/ditto/ditto-app/docs/audits/2025-01-14-code-duplication-refactor-opportunities/codex-screens.md`
**Generated**: 2025-01-14
**Estimated Total Effort**: 2-3 hours
**Recommended Workers**: 2

---

## Summary Table

| Finding                                 | Priority | Files Affected | LOC to Refactor | Effort |
| --------------------------------------- | -------- | -------------- | --------------- | ------ |
| Skeleton Animation Pattern              | High     | 5              | 79 occurrences  | Low    |
| AppSkeleton/MessageSkeleton Duplication | High     | 2              | 30 lines        | Low    |
| LazyShow Export                         | High     | 1              | 15 lines        | Low    |
| Loading Spinner Inconsistency           | Medium   | 13+            | 15 lines        | Medium |
| Error State UI Pattern                  | Medium   | 2              | 40 lines        | Medium |

---

## Work Package 1: Skeleton Primitives & Consolidation

**Assigned Worker**: Worker 1
**Estimated Time**: 1 hour
**Scope**: Create SkeletonBox primitive, consolidate message skeletons, export LazyShow

### Fix 1.1: Create SkeletonBox Primitive Component

**Location**: Create new file `/Users/peyton/code/ditto/ditto-app/src/components/ui/SkeletonBox.tsx`

**Current Pattern** (repeated 79 times across 5 files):

```tsx
<div class="h-10 w-24 bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite]" />
```

**Fix**: Create reusable primitive component:

```tsx
import { cn } from "@/lib/utils"
import type { Component, JSX } from "solid-js"

export interface SkeletonBoxProps {
  class?: string
  variant?: "rounded" | "pill" | "circle"
  style?: JSX.CSSProperties
}

const SkeletonBox: Component<SkeletonBoxProps> = (props) => {
  return (
    <div
      class={cn(
        "bg-muted/60 animate-[pulse_2s_ease-in-out_infinite]",
        props.variant === "pill" && "rounded-full",
        props.variant === "circle" && "rounded-full aspect-square",
        (!props.variant || props.variant === "rounded") && "rounded-lg",
        props.class
      )}
      style={props.style}
    />
  )
}

export default SkeletonBox
```

**Verification**:

1. Import in one skeleton file and verify animation matches
2. Run `bun run build` to ensure no type errors
3. Visually inspect in browser that skeleton appearance is identical

---

### Fix 1.2: Refactor Skeleton Files to Use SkeletonBox

**Files to Update**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/MemoriesSkeleton.tsx` (18 instances)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/PersonalitySkeleton.tsx` (25 instances)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/SettingsSkeleton.tsx` (18 instances)
- `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/AppSkeleton.tsx` (6 instances)
- `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (14 instances in skeleton modals)

**Transformation Pattern**:

Before:

```tsx
<div class="h-10 w-24 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
```

After:

```tsx
<SkeletonBox class="h-10 w-24" variant="pill" />
```

Before:

```tsx
<div class="h-4 w-32 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
```

After:

```tsx
<SkeletonBox class="h-4 w-32 rounded" />
```

**Note**: For elements with `rounded` (not `rounded-lg` or `rounded-full`), pass `rounded` as part of the class prop since `SkeletonBox` defaults to `rounded-lg`.

**Verification**:

1. For each file, run `bun lint` after changes
2. Visual diff in browser - skeletons should look identical
3. Run `bun run build` to verify no regressions

---

### Fix 1.3: Consolidate AppSkeleton to Use MessageSkeleton

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/AppSkeleton.tsx` (lines 68-89)
- `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/MessageSkeleton.tsx`

**Current State**: Both files have nearly identical chat bubble skeleton code.

**AppSkeleton.tsx ChatFeedSkeleton** (lines 68-89):

```tsx
const ChatFeedSkeleton: Component = () => {
  return (
    <main class="flex-1 min-h-0 overflow-hidden p-4">
      <div class="flex flex-col gap-4 max-w-3xl mx-auto">
        <div class="flex justify-end">
          <div class="h-12 w-48 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-start">
          <div class="h-24 w-64 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-end">
          <div class="h-10 w-36 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
        <div class="flex justify-start">
          <div class="h-16 w-56 rounded-2xl bg-muted/40 animate-pulse" />
        </div>
      </div>
    </main>
  )
}
```

**Fix**: Replace ChatFeedSkeleton with MessageSkeleton import:

```tsx
// Add import at top of AppSkeleton.tsx
import MessageSkeleton from "./MessageSkeleton"

// Replace ChatFeedSkeleton component with:
const ChatFeedSkeleton: Component = () => {
  return (
    <main class="flex-1 min-h-0 overflow-hidden">
      <MessageSkeleton />
    </main>
  )
}
```

**Note**: MessageSkeleton already includes `p-4` and `max-w-3xl mx-auto` in its wrapper, so they should not be duplicated.

**Verification**:

1. Run `bun run build`
2. View app skeleton in browser - chat feed area should look identical
3. Test with network throttling to see skeleton in action

---

### Fix 1.4: Export LazyShow as Reusable Utility

**File**: `/Users/peyton/code/ditto/ditto-app/src/App.tsx` (lines 141-158)

**Current State**: `LazyShow` is defined inline in App.tsx and used 6 times.

**Fix**: Extract to `/Users/peyton/code/ditto/ditto-app/src/lib/LazyShow.tsx`

Create new file:

```tsx
import { Component, createResource, JSX, Show } from "solid-js"

/**
 * LazyShow - Load a component lazily with Show for fallback handling.
 * Uses createResource to load the module and Show to display the fallback
 * until the module is loaded.
 *
 * Unlike Suspense, this provides more control over loading states per-component
 * and doesn't propagate loading boundaries up the tree.
 */
export function LazyShow<T extends Component>(props: {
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

**Update App.tsx**:

```tsx
// Replace lines 141-158 with import:
import { LazyShow } from "@/lib/LazyShow"
```

**Verification**:

1. Run `bun run build`
2. Test each modal that uses LazyShow (Settings, Memories, ImageViewer, MemoryNetwork, PersonalityAssessments)
3. Verify skeleton fallbacks display during chunk loading

---

## Work Package 2: Loading & Error State Standardization

**Assigned Worker**: Worker 2
**Estimated Time**: 1-1.5 hours
**Scope**: Standardize spinner usage, create ErrorState component

### Fix 2.1: Create Standardized Spinner Component

**Location**: Create `/Users/peyton/code/ditto/ditto-app/src/components/ui/Spinner.tsx`

**Current Issues**:

- PersonalityAssessmentOverlay uses inline border spinner (lines 764, 794)
- 13 files use `Loader2` from lucide-solid
- LoadingSpinner.tsx has elaborate multi-ring animation

**Fix**: Create simple spinner that matches the inline pattern for consistency:

```tsx
import { cn } from "@/lib/utils"
import type { Component } from "solid-js"

export interface SpinnerProps {
  size?: "xs" | "sm" | "md" | "lg" | "xl"
  class?: string
}

const sizeClasses = {
  xs: "w-3 h-3 border-2",
  sm: "w-4 h-4 border-2",
  md: "w-8 h-8 border-3",
  lg: "w-12 h-12 border-4",
  xl: "w-16 h-16 border-4",
}

const Spinner: Component<SpinnerProps> = (props) => {
  return (
    <div
      class={cn(
        "border-muted border-t-primary rounded-full animate-spin",
        sizeClasses[props.size || "md"],
        props.class
      )}
    />
  )
}

export default Spinner
```

**Verification**:

1. Import in a test location and verify animation
2. Ensure border colors match existing inline spinners

---

### Fix 2.2: Replace Inline Spinners in PersonalityAssessmentOverlay

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`

**Locations to update**:

**Line 764** (syncing indicator):

```tsx
// Before:
<div class="w-12 h-12 border-4 border-muted border-t-primary rounded-full animate-spin"></div>

// After:
<Spinner size="lg" />
```

**Line 794** (loading state):

```tsx
// Before:
<div class="w-16 h-16 border-4 border-muted border-t-primary rounded-full animate-spin"></div>

// After:
<Spinner size="xl" />
```

**Add import at top**:

```tsx
import Spinner from "@/components/ui/Spinner"
```

**Verification**:

1. Open PersonalityAssessments modal
2. Trigger loading/syncing states
3. Verify spinner appearance matches previous implementation

---

### Fix 2.3: Create ErrorState Component

**Location**: Create `/Users/peyton/code/ditto/ditto-app/src/components/ui/ErrorState.tsx`

**Current Pattern** (found in PersonalityAssessmentOverlay lines 805-822 and MemoriesDashboardContent lines 324-344):

```tsx
<div class="flex flex-col items-center justify-center h-64">
  <div class="text-center max-w-md">
    <div class="w-16 h-16 bg-{color}/20 rounded-full flex items-center justify-center mx-auto mb-4">
      <IconComponent class="h-8 w-8 text-{color}" />
    </div>
    <h3 class="text-lg font-semibold">Title</h3>
    <p class="text-muted-foreground mb-4">Message</p>
    <Button onClick={handler}>Try Again</Button>
  </div>
</div>
```

**Fix**: Create reusable ErrorState component:

```tsx
import { AlertCircle } from "lucide-solid"
import { Show } from "solid-js"
import type { Component, JSX } from "solid-js"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface ErrorStateProps {
  icon?: JSX.Element
  iconBgClass?: string
  title: string
  message: string
  onRetry?: () => void
  retryLabel?: string
  class?: string
}

const ErrorState: Component<ErrorStateProps> = (props) => {
  return (
    <div
      class={cn(
        "flex flex-col items-center justify-center text-center p-8",
        props.class
      )}
    >
      <div
        class={cn(
          "w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4",
          props.iconBgClass || "bg-destructive/20"
        )}
      >
        {props.icon || <AlertCircle class="h-8 w-8 text-destructive" />}
      </div>
      <h3 class="text-lg font-semibold text-foreground mb-2">{props.title}</h3>
      <p class="text-muted-foreground mb-4">{props.message}</p>
      <Show when={props.onRetry}>
        <Button onClick={props.onRetry} variant="outline">
          {props.retryLabel || "Try Again"}
        </Button>
      </Show>
    </div>
  )
}

export default ErrorState
```

**Verification**:

1. Run `bun run build`
2. Component should type-check correctly

---

### Fix 2.4: Refactor PersonalityAssessmentOverlay Error State

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`

**Lines 804-824** - Replace with ErrorState component:

```tsx
// Before (lines 804-824):
<Match when={error}>
  <div class="flex flex-col items-center justify-center h-64">
    <div class="text-center max-w-md">
      <div class="w-16 h-16 bg-red-100 dark:bg-red-900/20 rounded-full flex items-center justify-center mx-auto mb-4">
        <AlertCircle class="h-8 w-8 text-red-500" />
      </div>
      <h3 class="text-lg font-semibold text-foreground mb-2">
        Couldn&apos;t load personality insights
      </h3>
      <p class="text-muted-foreground mb-4">{error}</p>
      <Button onClick={handleRefresh} class="bg-primary hover:bg-primary/90">
        <RefreshCw class="h-4 w-4 mr-2" />
        Try Again
      </Button>
    </div>
  </div>
</Match>

// After:
<Match when={error}>
  <ErrorState
    class="h-64"
    icon={<AlertCircle class="h-8 w-8 text-red-500" />}
    iconBgClass="bg-red-100 dark:bg-red-900/20"
    title="Couldn't load personality insights"
    message={error}
    onRetry={handleRefresh}
    retryLabel={
      <>
        <RefreshCw class="h-4 w-4 mr-2" />
        Try Again
      </>
    }
  />
</Match>
```

**Add import**:

```tsx
import ErrorState from "@/components/ui/ErrorState"
```

**Note**: The retry button in ErrorState uses `variant="outline"` by default. If the original styling with `bg-primary` is required, we may need to add a `buttonVariant` prop to ErrorState, or accept a custom button as a child.

**Verification**:

1. Trigger error state in PersonalityAssessments modal
2. Verify visual appearance matches original
3. Verify retry button works

---

### Fix 2.5: Refactor MemoriesDashboardContent Error State

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`

**Lines 322-345** - Replace with ErrorState component:

```tsx
// Before (lines 322-345):
<Match when={subjectGraphResult.error || networkState().error}>
  <div class="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
    <div class="max-w-md space-y-4">
      <div class="w-16 h-16 rounded-full bg-destructive/20 flex items-center justify-center mx-auto neural-glow">
        <Target class="h-8 w-8 text-destructive" />
      </div>
      <h3 class="text-xl font-semibold neural-glow">
        Unable to Load Network
      </h3>
      <p class="text-muted-foreground">
        {subjectGraphResult.error || networkState().error}
      </p>
      <div class="neural-connection" />
      <Button onClick={resetToTopSubjects} variant="outline" class="neural-dashboard-button">
        Try Again
      </Button>
    </div>
  </div>
</Match>

// After:
<Match when={subjectGraphResult.error || networkState().error}>
  <div class="absolute inset-0">
    <ErrorState
      icon={<Target class="h-8 w-8 text-destructive neural-glow" />}
      title="Unable to Load Network"
      message={subjectGraphResult.error || networkState().error || "An error occurred"}
      onRetry={resetToTopSubjects}
    />
  </div>
</Match>
```

**Add import**:

```tsx
import ErrorState from "@/components/ui/ErrorState"
```

**Note**: The `neural-glow` and `neural-connection` decorative classes are unique to this component. We can add the `neural-glow` to the icon, but the `neural-connection` decorator would need to be handled separately if it's critical to preserve.

**Verification**:

1. Trigger error state in Memories modal
2. Verify visual appearance
3. Verify retry functionality

---

## File Change Summary

### New Files to Create

| File                                                                   | Purpose                        |
| ---------------------------------------------------------------------- | ------------------------------ |
| `/Users/peyton/code/ditto/ditto-app/src/components/ui/SkeletonBox.tsx` | Reusable skeleton primitive    |
| `/Users/peyton/code/ditto/ditto-app/src/components/ui/Spinner.tsx`     | Standardized spinner component |
| `/Users/peyton/code/ditto/ditto-app/src/components/ui/ErrorState.tsx`  | Reusable error state UI        |
| `/Users/peyton/code/ditto/ditto-app/src/lib/LazyShow.tsx`              | Exported lazy loading utility  |

### Files to Modify

| File                                                                            | Changes                                              |
| ------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `src/components/modals/skeletons/MemoriesSkeleton.tsx`                          | Replace 18 divs with SkeletonBox                     |
| `src/components/modals/skeletons/PersonalitySkeleton.tsx`                       | Replace 25 divs with SkeletonBox                     |
| `src/components/modals/skeletons/SettingsSkeleton.tsx`                          | Replace 18 divs with SkeletonBox                     |
| `src/components/skeletons/AppSkeleton.tsx`                                      | Replace 6 divs with SkeletonBox, use MessageSkeleton |
| `src/App.tsx`                                                                   | Replace 14 divs with SkeletonBox, import LazyShow    |
| `src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx` | Use Spinner and ErrorState                           |
| `src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`          | Use ErrorState                                       |

---

## Verification Checklist

After all fixes are complete:

1. [ ] Run `bun lint` - no new lint errors
2. [ ] Run `bun run build` - builds successfully
3. [ ] Visual regression test:
   - [ ] AppSkeleton on initial load
   - [ ] Settings modal skeleton
   - [ ] Memories modal skeleton
   - [ ] PersonalityAssessments modal skeleton
   - [ ] ImageViewer modal skeleton
   - [ ] MemoryNetwork modal skeleton
4. [ ] Loading states work:
   - [ ] Spinner appears during loading
   - [ ] Error states display correctly with retry
5. [ ] LazyShow still works for all lazy-loaded modals

---

## Risk Assessment

| Risk                                                    | Mitigation                                                |
| ------------------------------------------------------- | --------------------------------------------------------- |
| Visual regression in skeletons                          | Keep exact same Tailwind classes, just extract bg/animate |
| MessageSkeleton structure differs from ChatFeedSkeleton | Verify padding/margins are equivalent before replacing    |
| Spinner size differences                                | Map existing sizes to new size variants carefully         |
| ErrorState button styling differs                       | May need to accept custom button variant/className        |

---

## Notes for Workers

1. **Worker 1**: Focus on skeleton primitives first. Test each skeleton file individually after refactoring.

2. **Worker 2**: The Spinner and ErrorState components should be created with flexibility in mind. The existing implementations have slight variations that may need accommodation.

3. **Both**: After completing fixes, coordinate to run full visual regression. The skeletons and error states are user-facing during loading, so visual fidelity is important.
