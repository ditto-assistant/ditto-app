# Ripple's Suspense Boundary Audit Report

**Auditor**: Ripple
**Specialty**: Suspense & Async Patterns
**Date**: 2026-01-14
**Scope**: Suspense boundaries and async loading patterns

---

## Executive Summary

The codebase shows **excellent awareness of Suspense waterfall issues**, evidenced by the recent commit `f79413ac` that specifically addresses mobile waterfalls. The implementation uses a smart layout-based strategy to prevent desktop-only hooks from blocking mobile rendering. However, there are a few remaining patterns that could cause sequential loading in specific scenarios.

**Status**: Issues Found

---

## Suspense Boundary Inventory

| Location                               | Purpose                     | Potential Issues                          |
| -------------------------------------- | --------------------------- | ----------------------------------------- |
| `src/App.tsx:323`                      | Login route lazy loading    | OK - isolated route                       |
| `src/App.tsx:336`                      | HomeScreen with AppSkeleton | OK - properly wraps authenticated content |
| `src/components/DesktopLayout.tsx:605` | Subjects sidebar view       | OK - conditional render                   |
| `src/components/DesktopLayout.tsx:624` | Graph sidebar view          | OK - conditional render                   |
| `src/components/DesktopLayout.tsx:676` | Chats sidebar view          | OK - conditional render                   |

---

## Findings

### High

#### 1. useModelPreferences creates a waterfall on useUser

**File**: `/Users/peyton/code/ditto/ditto-app/src/hooks/useModelPreferences.tsx`
**Lines**: 42, 93

```typescript
function useModels() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  // Get user profile from API which includes preferences
  const userQuery = useUser() // Query A starts

  // ...

  const preferences = useQuery(() => ({
    queryKey: ["modelPreferences", user()?.uid],
    queryFn: () => {
      /* uses userQuery.data */
    },
    // WATERFALL: Query B waits for Query A to complete
    enabled: !!user() && !userQuery.isLoading,
  }))
}
```

**Impact**: The `modelPreferences` query intentionally waits for `userQuery` to finish loading. This creates a waterfall where:

1. `useUser` fetches user profile data (~100-500ms)
2. Only then does `modelPreferences` compute and cache preferences

**Assessment**: This is a **known intentional pattern** - the preferences query reads from `userQuery.data`, so it must wait. The comment on line 45-46 even documents this decision to avoid race conditions. This is acceptable architecture rather than a bug.

### Medium

#### 2. ThemeProvider depends on useUser without blocking

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/theme-provider.tsx`
**Lines**: 36-49

```typescript
export function ThemeProvider(props: ThemeProviderProps) {
  const userData = useUser()
  // ...
  const theme = createMemo(
    () => userData.data?.preferences?.theme || localTheme()
  )
}
```

**Impact**: Theme flickers from localStorage default to user preference when userData loads. Not a Suspense waterfall per se, but causes visual flash.

**Mitigation**: Already handled with `localTheme()` fallback - acceptable pattern.

#### 3. LayoutSelector prevents mobile waterfall (GOOD PATTERN)

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/LayoutSelector.tsx`
**Lines**: 17-37

```typescript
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

**Assessment**: This is the **fix for the mobile waterfall issue**. Before this pattern, mobile would load and wait for `useSubjectGraph(7)` even though mobile never displays the graph data. Now, `useSubjectGraph` is only called inside `DesktopLayout`, which only renders on widescreen.

### Low

#### 4. SendMessage uses both useUser and createMemoryStats

**File**: `/Users/peyton/code/ditto/ditto-app/src/components/SendMessage.tsx`
**Lines**: 127-128

```typescript
const user = useUser()
const memoryStats = createMemoryStats()
```

**Assessment**: These are **parallel queries** (both start immediately). `createMemoryStats` calls `useTopSubjects()` internally, which has `enabled: !!user()?.uid` - it waits for auth, not for `useUser` to complete. This is correct behavior.

#### 5. Multiple components independently call useUser

**Files**:

- `src/components/HomeScreen.tsx:18`
- `src/components/SendMessage.tsx:127`
- `src/components/theme-provider.tsx:36`
- `src/components/modals/Modal.tsx:83`

**Assessment**: This is **fine** due to React Query's deduplication. All these calls share the same query key `["user", authUser()?.uid]` and will use cached data or share a single in-flight request.

### Info

#### 6. LazyShow and LazyModal avoid internal data fetch waterfalls

**Files**:

- `/Users/peyton/code/ditto/ditto-app/src/lib/LazyShow.tsx`
- `/Users/peyton/code/ditto/ditto-app/src/components/modals/LazyModal.tsx`

```typescript
// LazyModal.tsx line 19
// Uses createResource with suspense:false so that only the chunk load
// triggers the skeleton, NOT internal data fetches from solid-query.
const [mod] = createResource(props.load)
```

**Assessment**: Excellent pattern. The modal skeleton appears during chunk loading, but once loaded, internal `useQuery` calls show their own loading states without re-triggering the skeleton.

#### 7. Query enabled patterns are well-structured

Most queries use simple auth-based enabling:

```typescript
enabled: !!user()?.uid
```

This allows parallel fetching - all queries start as soon as auth completes, not sequentially.

---

## Positive Observations

- The LayoutSelector pattern successfully isolates desktop-only data fetching (`useSubjectGraph`) from mobile
- React Query/Solid Query deduplication prevents redundant requests across multiple `useUser()` calls
- LazyShow and LazyModal correctly separate chunk loading from data fetching skeletons
- Suspense boundaries in DesktopLayout are conditional on sidebar view state, preventing unnecessary loading
- Good cache configuration with `staleTime` and `gcTime` prevents re-fetches
- Most hooks properly use `placeholderData` to avoid blocking UI

---

## Recommendations

1. [ ] **Consider prefetching user data on auth complete** - The `useUser` query could be prefetched in `AuthProvider` immediately after successful auth, eliminating the waterfall for `useModelPreferences`

2. [ ] **Document the intentional waterfall in useModelPreferences** - Add a more explicit comment explaining why this waterfall is acceptable (reading from userQuery.data requires waiting)

3. [ ] **Monitor for future desktop-only hooks** - The LayoutSelector pattern should be the standard for any new desktop-only data fetching

---

## Architecture Diagram

```
                    Auth Complete
                         |
          +--------------+---------------+
          |              |               |
     useUser()    useTopSubjects()  useMemoryCount()
          |              |               |
          v              v               v
   [user profile]  [top subjects]  [memory count]
          |
          v
   useModelPreferences()  <-- intentional waterfall
          |
          v
   [model prefs computed]
```

The waterfall for `useModelPreferences` is intentional because it derives from `useUser().data`.

---

## Suspense Boundary Coverage

| Boundary Type   | Count | Purpose                              |
| --------------- | ----- | ------------------------------------ |
| Route-level     | 2     | Login and HomeScreen lazy loading    |
| Sidebar views   | 3     | DesktopLayout conditional content    |
| Modal skeletons | 5+    | LazyShow-based modal content loading |

All Suspense boundaries are appropriately placed for their use cases.

---

_Report by Ripple - Catching the async waves before they crash_
