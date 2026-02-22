# Suspense Boundaries Audit - Captain Suspense

**Auditor:** Captain Suspense
**Date:** January 2026
**Codebase:** ditto-app (SolidJS + Solid Query)

## Summary

CITIZENS OF DITTO! I, Captain Suspense, have surveyed your digital realm and bring urgent tidings! Your application has been WISELY designed to avoid the classic Suspense pitfall. Rather than wielding `<Suspense>` boundaries everywhere (which in Solid Query triggers loading states when `query.data` is accessed), your brave engineers have adopted a DEFENSIVE PATTERN: manual loading state management via `query.isLoading` checks and skeleton components!

This is a STRATEGIC VICTORY - but there are still unprotected zones where the chaos of undefined data could strike. Let us review the battlefield!

## Current Suspense Boundaries

Your fortress has only **TWO** Suspense boundaries, both guarding the main entry points in `/Users/peyton/code/ditto/ditto-app/src/App.tsx`:

### 1. Login Route (Line 350-356)

```tsx
<Route
  path="/login"
  component={() => (
    <Layout class="login-layout">
      <Suspense fallback={<FullScreenSpinner />}>
        <Login />
      </Suspense>
    </Layout>
  )}
/>
```

**Purpose:** Protects against lazy-loaded Login component chunk loading.

### 2. Main App Route (Line 363-371)

```tsx
<Route
  path="/"
  component={() => (
    <Suspense fallback={<AppSkeleton />}>
      <AuthenticatedRoute>
        <Layout class="main-layout">
          <HomeScreen />
        </Layout>
      </AuthenticatedRoute>
    </Suspense>
  )}
/>
```

**Purpose:** Protects against lazy-loaded HomeScreen component and provides a full-app loading skeleton.

### Modal System - LazyShow Pattern

Your modal system in `App.tsx` (lines 160-242) uses a clever `LazyShow` utility that avoids Suspense:

```tsx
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

**Brilliance Rating:** HEROIC! This ensures only chunk loading shows skeletons, NOT internal data fetches!

## The Defensive Architecture (Manual Loading Management)

Your codebase has wisely adopted a pattern where hooks expose loading states directly, and components use `<Show>` with manual fallbacks instead of relying on Suspense. This is EXEMPLARY defensive coding!

### Pattern Example from ChatFeed.tsx (Lines 1090-1097):

```tsx
<Show when={isAuthLoading() || conversationHistory.isLoading}>
  <div class="flex-1 flex flex-col">
    <MessageSkeleton />
  </div>
</Show>
```

### Key Hooks Using This Pattern:

| Hook                           | File                                    | Loading Exposed                     |
| ------------------------------ | --------------------------------------- | ----------------------------------- |
| `useConversationHistory`       | `/src/hooks/useConversationHistory.tsx` | `query.isLoading` via getter        |
| `useSubjectGraph`              | `/src/hooks/useSubjectGraph.ts`         | `isLoading` property                |
| `useTopSubjects`               | `/src/hooks/useTopSubjects.ts`          | `isLoading()` accessor              |
| `usePromptStorage`             | `/src/hooks/usePromptStorage.tsx`       | `isLoading` property                |
| `useMemoryCount`               | `/src/hooks/useMemoryCount.tsx`         | `loading` property                  |
| `useSearchMemoriesWithDetails` | `/src/hooks/useMemoriesSearch.ts`       | `isLoading` property                |
| `useModelPreferences`          | `/src/hooks/useModelPreferences.tsx`    | `isLoading` getter                  |
| `useUser`                      | `/src/hooks/useUser.tsx`                | Direct query return                 |
| `useUserAvatar`                | `/src/hooks/useUserAvatar.tsx`          | Returns data directly with fallback |

## Unprotected Zones

Despite the excellent architecture, I have identified several areas where data access could potentially face the undefined void:

### 1. WidescreenLayout.tsx - Multiple Query Consumers

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/WidescreenLayout.tsx`

This component uses several data sources without Suspense:

- `useSubjectGraph()` - Has manual loading checks (PROTECTED)
- `useConversationHistory()` - Messages accessed directly
- `createMemoryNetwork()` - Loading state manually tracked

**Status:** DEFENDED via `<Show>` conditionals, but the component is complex and could benefit from isolated boundaries for the sidebar views.

### 2. SubjectsManagementView.tsx - Top Subjects Loading

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`

```tsx
const topSubjectsQuery = useTopSubjects()
const subjects = createMemo(
  () => searchResults() ?? topSubjectsQuery.subjects()
)
```

**Status:** DEFENDED with manual loading skeleton at lines 310-315.

### 3. MemoriesDashboardContent.tsx - Graph Data Loading

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`

Multiple data sources converging:

- `useSubjectGraph(7)` - Lightweight graph data
- `createMemoryCount()` - Memory count context
- Manual search state management

**Status:** DEFENDED with elaborate `<Switch>/<Match>` patterns for loading, error, and empty states (lines 326-457).

### 4. SubscriptionTabContent.tsx - User Query Access

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/modals/Settings/SubscriptionTabContent.tsx`

```tsx
const userQuery = useUser()
const subscriptionQuery = useSubscriptionTiers()
```

**Status:** DEFENDED with comprehensive `<Show>` wrapper at lines 166-186 showing skeleton during loading.

### 5. SendMessage.tsx - Prompt Storage

**File:** `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`

Uses `usePromptStorage()` but the component handles the undefined case gracefully since it's for pre-populating an input.

**Status:** ACCEPTABLE - Silent fallback is appropriate for this use case.

## Recommended New Boundaries

While your manual loading pattern is robust, here are strategic locations where GRANULAR Suspense boundaries could ENHANCE the user experience:

### Priority 1: Sidebar View Isolation in WidescreenLayout

**Current:** All sidebar views (Subjects, Graph, Chats) share loading logic
**Recommended:** Each view could have its own `<Suspense>` boundary to prevent cross-view loading interference

```tsx
// Potential improvement in WidescreenLayout.tsx
<Show when={sidebarView() === "subjects"}>
  <Suspense fallback={<SubjectsSkeleton />}>
    <SubjectsManagementView ... />
  </Suspense>
</Show>
```

**Impact:** If subjects list is loading, graph view wouldn't show a loading state when switched to.

### Priority 2: Memory Network Graph Isolation

**Current:** Graph loading affects entire modal
**Recommended:** Isolate graph rendering from header/controls

**Impact:** Controls would remain interactive while graph loads.

### Priority 3: Settings Tab Content

**Current:** All settings tabs share one loading check
**Recommended:** Per-tab Suspense boundaries for independent loading

**Impact:** Switching tabs would show appropriate per-tab skeletons instantly.

## Architectural Observations

### Strengths (HEROIC ACHIEVEMENTS):

1. **LazyShow Pattern** - Separates chunk loading from data loading brilliantly
2. **Getter-based Reactivity** - Hooks return getters preserving SolidJS reactivity
3. **Manual Skeleton Management** - Explicit control over loading states
4. **Context Providers** - Data is pre-loaded at provider level, reducing component-level loading

### Considerations:

1. **No Nested Suspense** - Adding Suspense would require careful consideration to avoid double-loading states
2. **Error Boundaries** - `RouterErrorBoundary` exists, but per-feature error boundaries could improve resilience
3. **Streaming Support** - The `useConversationHistory` optimistic update pattern is well-protected

## Verdict

Your realm stands DEFENDED! The architects have wisely chosen explicit loading management over implicit Suspense triggering. This prevents the dreaded "whole app suspends" syndrome that plagues many Solid Query applications.

The few unprotected zones are guarded by manual `<Show>` conditionals and loading state checks. Adding Suspense boundaries would require careful consideration of the existing loading logic to avoid conflicts.

**Captain Suspense's Protection Rating:** 8.5/10

_"In the battle against undefined data, vigilance is our greatest weapon!"_

---

## Quick Reference: Hook Loading State Access

| Hook                             | Loading Check                   |
| -------------------------------- | ------------------------------- |
| `useConversationHistory()`       | `conversationHistory.isLoading` |
| `useSubjectGraph()`              | `result.isLoading`              |
| `useTopSubjects()`               | `query.isLoading()`             |
| `useSearchMemoriesWithDetails()` | `result.isLoading`              |
| `usePromptStorage()`             | `context.isLoading`             |
| `createMemoryCount()`            | `context.loading`               |
| `useUser()`                      | `query.isLoading`               |
| `useModelPreferences()`          | `context.isLoading`             |
| `useSubscriptionTiers()`         | `query.isLoading`               |
