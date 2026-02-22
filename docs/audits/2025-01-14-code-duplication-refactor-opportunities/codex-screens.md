# Codex's Code Duplication Report - Screens

**Auditor**: Codex
**Specialty**: Code Quality - Duplication Detection
**Date**: 2025-01-14
**Scope**: src/screens/ (Note: This codebase uses src/components/ for page-level components instead of src/screens/)

---

## Executive Summary

This SolidJS codebase does not have a dedicated `src/screens/` directory. Instead, page/screen components are found in `src/components/` (HomeScreen, Login) and modal overlays (MemoriesDashboardOverlay, PersonalityAssessmentOverlay, Settings). The codebase shows **good abstraction patterns** with a shared Modal component, VersionTemplate for release notes, and a reusable LazyModal wrapper. However, there are **moderate opportunities** for consolidation in skeleton animations, loading state patterns, and error state UI.

**Status**: Issues Found

---

## Findings

### High (Easy Wins)

#### 1. Skeleton Animation Pattern Duplication

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/MemoriesSkeleton.tsx:12`
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/PersonalitySkeleton.tsx:13`
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/skeletons/SettingsSkeleton.tsx:46`
- `/Users/peyton/code/ditto/ditto-app/src/App.tsx:97-136`

**Duplicated Code**:

```tsx
// Pattern repeated 30+ times across skeleton files:
<div class="h-10 flex-1 bg-muted/60 rounded-lg animate-[pulse_2s_ease-in-out_infinite]" />
<div class="h-8 w-24 shrink-0 bg-muted/60 rounded-full animate-[pulse_2s_ease-in-out_infinite]" />
<div class="h-4 w-32 bg-muted/60 rounded animate-[pulse_2s_ease-in-out_infinite]" />
```

**Refactor Suggestion**: Create a `SkeletonBox` primitive component:

```tsx
// src/components/ui/SkeletonBox.tsx
interface SkeletonBoxProps {
  class?: string
  variant?: "rounded" | "pill" | "circle"
}

export function SkeletonBox(props: SkeletonBoxProps) {
  return (
    <div
      class={cn(
        "bg-muted/60 animate-[pulse_2s_ease-in-out_infinite]",
        props.variant === "pill" && "rounded-full",
        props.variant === "circle" && "rounded-full",
        props.variant === "rounded" && "rounded-lg",
        props.class
      )}
    />
  )
}
```

**Effort**: Low - Repetitive string replacement, no logic changes

---

#### 2. AppSkeleton and MessageSkeleton Chat Bubble Duplication

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/AppSkeleton.tsx:73-86`
- `/Users/peyton/code/ditto/ditto-app/src/components/skeletons/MessageSkeleton.tsx:10-38`

**Duplicated Code**:

```tsx
// Both files have identical message bubble skeleton structure:
<div class="flex flex-col gap-4 ...">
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
```

**Refactor Suggestion**: Have `AppSkeleton` import and use `MessageSkeleton` instead of duplicating:

```tsx
// In AppSkeleton.tsx, replace ChatFeedSkeleton with:
import MessageSkeleton from "./MessageSkeleton"

const ChatFeedSkeleton: Component = () => (
  <main class="flex-1 min-h-0 overflow-hidden">
    <MessageSkeleton />
  </main>
)
```

**Effort**: Low - Simple import and composition

---

#### 3. LazyShow Pattern Duplicated in App.tsx (Already Partially Addressed)

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/App.tsx:146-158` (LazyShow definition)
- `/Users/peyton/code/ditto/ditto-app/src/App.tsx:163-215` (used 5 times)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/LazyModal.tsx` (similar pattern exists)

**Observation**: The `LazyShow` helper in App.tsx and `LazyModal` component share similar lazy-loading logic but aren't consolidated. However, `LazyModal` wraps in a Modal while `LazyShow` is more generic.

**Duplicated Pattern**:

```tsx
// App.tsx uses this pattern 5 times:
<LazyShow
  load={() => import("@/components/modals/SomeComponent")}
  fallback={<SomeSkeletonModal />}
>
  {(Component) => <Component />}
</LazyShow>
```

**Refactor Suggestion**: Extract `LazyShow` to a shared utility (it's already inline but not exported). The current inline approach works but could be exported for use elsewhere:

```tsx
// src/lib/LazyShow.tsx - export for reuse
export function LazyShow<T extends Component>(props: {
  load: () => Promise<{ default: T }>
  fallback: JSX.Element
  children: (Comp: T) => JSX.Element
}) { ... }
```

**Effort**: Low - Already implemented, just needs export

---

### Medium (Moderate Effort)

#### 4. Loading State Spinner Inconsistency

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx:764` (custom CSS spinner)
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx:794` (custom CSS spinner)
- `/Users/peyton/code/ditto/ditto-app/src/components/ui/loading/LoadingSpinner.tsx` (dedicated component exists)
- Multiple files using `Loader2` from lucide-solid (16+ usages)

**Duplicated Code**:

```tsx
// PersonalityAssessmentOverlay uses inline spinner:
<div class="w-12 h-12 border-4 border-muted border-t-primary rounded-full animate-spin"></div>

// While LoadingSpinner.tsx exists with a more elaborate animation
// And Loader2 is used inconsistently elsewhere:
<Loader2 class="h-4 w-4 animate-spin" />
```

**Refactor Suggestion**: Standardize on one spinner approach. Either:

1. Use `Loader2` from lucide-solid everywhere for consistency
2. Or create a small `Spinner` component that wraps the border-based spinner

```tsx
// src/components/ui/Spinner.tsx
export function Spinner(props: { size?: "sm" | "md" | "lg" }) {
  const sizeMap = { sm: "w-4 h-4", md: "w-8 h-8", lg: "w-12 h-12" }
  return (
    <div
      class={cn(
        sizeMap[props.size || "md"],
        "border-4 border-muted border-t-primary rounded-full animate-spin"
      )}
    />
  )
}
```

**Effort**: Medium - Requires touching multiple files but simple changes

---

#### 5. Error State UI Pattern

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx:805-822`
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx:324-344`

**Duplicated Pattern**:

```tsx
// Both use similar error state structure:
<div class="flex flex-col items-center justify-center ...">
  <div class="w-16 h-16 bg-{color}/20 rounded-full flex items-center justify-center mx-auto">
    <IconComponent class="h-8 w-8 text-{color}" />
  </div>
  <h3 class="text-lg font-semibold">Error Title</h3>
  <p class="text-muted-foreground">{errorMessage}</p>
  <Button onClick={retryHandler}>Try Again</Button>
</div>
```

**Refactor Suggestion**: Create an `ErrorState` component:

```tsx
// src/components/ui/ErrorState.tsx
interface ErrorStateProps {
  icon?: JSX.Element
  title: string
  message: string
  onRetry?: () => void
  retryLabel?: string
}

export function ErrorState(props: ErrorStateProps) {
  return (
    <div class="flex flex-col items-center justify-center text-center p-8">
      <div class="w-16 h-16 bg-destructive/20 rounded-full flex items-center justify-center mx-auto mb-4">
        {props.icon || <AlertCircle class="h-8 w-8 text-destructive" />}
      </div>
      <h3 class="text-lg font-semibold mb-2">{props.title}</h3>
      <p class="text-muted-foreground mb-4">{props.message}</p>
      <Show when={props.onRetry}>
        <Button onClick={props.onRetry} variant="outline">
          {props.retryLabel || "Try Again"}
        </Button>
      </Show>
    </div>
  )
}
```

**Effort**: Medium - Pattern is similar but contexts differ slightly

---

### Low Priority (Minor Duplication)

#### 6. Date Formatting Functions

**Locations**:

- `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx:208-227`

**Observation**: `formatDate` and `formatLastSyncTime` functions are defined inline. These could potentially be extracted to a shared utility if used elsewhere.

```tsx
const formatDate = (dateString: string | null) => {
  if (!dateString) return "Unknown"
  return new Date(dateString).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}
```

**Effort**: Low - But only worth doing if similar patterns exist elsewhere

---

## Positive Patterns Found

### Good Abstractions Already in Place

1. **Modal Component** (`/Users/peyton/code/ditto/ditto-app/src/components/modals/Modal.tsx`)
   - Centralized modal logic with tabs, dragging, resizing
   - Used consistently across Settings, Memories, Personality overlays

2. **VersionTemplate** (`/Users/peyton/code/ditto/ditto-app/src/components/WhatsNew/versions/VersionTemplate.tsx`)
   - Well-structured template for release notes
   - All 30+ version files use `Section` and `VersionSection` consistently

3. **LazyModal** (`/Users/peyton/code/ditto/ditto-app/src/components/modals/LazyModal.tsx`)
   - Exists but appears underutilized compared to inline `LazyShow` in App.tsx

---

## Recommendations

1. [ ] **High Priority**: Create `SkeletonBox` component to reduce skeleton animation duplication
2. [ ] **High Priority**: Refactor `AppSkeleton` to use `MessageSkeleton` component
3. [ ] **Medium Priority**: Export `LazyShow` from App.tsx for reuse or consolidate with `LazyModal`
4. [ ] **Medium Priority**: Standardize spinner usage across the app (pick Loader2 or custom Spinner)
5. [ ] **Medium Priority**: Create `ErrorState` component for consistent error UI
6. [ ] **Low Priority**: Consider extracting date formatting utilities if used in multiple places

---

## Summary Statistics

| Category                   | Count     |
| -------------------------- | --------- |
| Files Analyzed             | 15+       |
| Duplication Patterns Found | 6         |
| High Priority Items        | 3         |
| Medium Priority Items      | 2         |
| Low Priority Items         | 1         |
| Estimated Refactor Effort  | 2-4 hours |

---

_Clean code reads like well-written prose. - Codex_
