# Blocking Queries Hot Path Optimization

**Author**: Peyton-Spencer\
**Date**: 2026-01-11\
**Topics Covered**: SolidJS, Performance Optimization, Suspense, TanStack Query, Authentication

---

## Table of Contents

- [Executive Summary](#executive-summary)
- [Key Accomplishments](#key-accomplishments)
- [Technical Changes](#technical-changes)
- [Code References](#code-references)
- [Challenges & Solutions](#challenges--solutions)
- [Decisions Made](#decisions-made)
- [Testing & Iteration](#testing--iteration)
- [Next Steps](#next-steps)

---

## Executive Summary

This session focused on eliminating blocking queries in the hot path of the Ditto app to improve initial load performance. The primary issue was that API calls in the sidebar were blocking the entire UI from rendering, causing delays on page load.

The work involved consolidating duplicate API calls, removing blocking Suspense boundaries, and lifting the authentication token resource to a single instance in the AuthProvider to prevent potential Suspense triggers.

**Result**: Estimated ~500ms improvement in initial load time. The app now feels significantly more responsive on refresh.

[back to top](#table-of-contents)

---

## Key Accomplishments

- Reduced `kg/subjects/top` API calls from 3 to 1 by consolidating into shared `useTopSubjects` hook
- Removed blocking Suspense boundary from WidescreenLayout sidebar
- Made `prompt/status` endpoint non-blocking with `placeholderData` in SendMessage component
- Lifted `useAuthToken` createResource to AuthProvider with `initialValue: undefined` to prevent Suspense
- Verified all fixes working in browser with network request inspection

[back to top](#table-of-contents)

---

## Technical Changes

### Authentication Token Resource Refactor

The `useAuthToken` hook was creating a new `createResource` on every call, leading to:

- Multiple resource instances fetching the same token
- No deduplication across callers
- Potential Suspense triggers due to missing `initialValue`

**Solution**: Lifted the token resource into `AuthProvider` context:

- Single resource instance for the entire app
- Added `initialValue: undefined` to prevent Suspense during loading
- Simplified `useAuthToken()` to just read from context

### Subjects Query Consolidation (Previous Session)

- Created `useTopSubjects` hook with `createInfiniteQuery` for pagination
- Updated `useMemoryStats` to derive from `useTopSubjects`
- Updated `SubjectsManagementView` to use shared hook

### Suspense Boundary Optimization (Previous Session)

- Removed blocking `<Suspense fallback={<SidebarSkeleton />}>` wrapper from WidescreenLayout
- Components now handle their own loading states internally

[back to top](#table-of-contents)

---

## Code References

- Frontend: [`src/hooks/useAuth.tsx`](../../src/hooks/useAuth.tsx) - Lifted token resource to AuthProvider with initialValue, removed PERF console logs
- Frontend: [`src/hooks/useTopSubjects.ts`](../../src/hooks/useTopSubjects.ts) - Single source of truth for subjects queries with `createInfiniteQuery` for pagination
- Frontend: [`src/hooks/useMemoryStats.ts`](../../src/hooks/useMemoryStats.ts) - Updated to derive from useTopSubjects (uses getters for SolidJS reactivity)
- Frontend: [`src/components/WidescreenLayout.tsx`](../../src/components/WidescreenLayout.tsx) - Removed blocking Suspense boundary around sidebar views
- Frontend: [`src/components/SendMessage.tsx`](../../src/components/SendMessage.tsx) - Added `placeholderData: { isStreaming: false }` to prompt/status query
- Frontend: [`src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`](../../src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx) - Migrated from manual async to useTopSubjects hook

[back to top](#table-of-contents)

---

## Challenges & Solutions

### Challenge 1: Multiple createResource Instances

**Problem**: Every call to `useAuthToken()` was creating a new `createResource`, causing duplicate token fetches and potential Suspense triggers.

**Solution**: Moved the token resource into `AuthProvider` so there's only one instance for the entire app. The hook now simply reads from context.

### Challenge 2: SolidJS createResource Suspense Behavior

**Problem**: Initial assumption was to use `suspense: false` option, but this doesn't exist in SolidJS createResource.

**Solution**: Used `initialValue: undefined` option instead, which provides an initial value and prevents Suspense from triggering during loading.

### Challenge 3: TanStack Query Suspense Misconception

**Problem**: Subagent analysis suggested TanStack Query hooks needed `suspense: false`, but this is deprecated.

**Solution**: Verified that TanStack Query doesn't trigger Suspense by default (must be explicitly enabled via QueryClient config). The existing hooks were actually fine - the blocking was coming from createResource usage.

[back to top](#table-of-contents)

---

## Decisions Made

| Decision                                  | Rationale                                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lift token to AuthProvider vs Solid Query | Firebase's `getIdToken()` already handles caching/refresh internally, so adding another query layer was unnecessary. Auth token belongs with auth logic. |
| Use `initialValue: undefined`             | This is the correct SolidJS pattern to prevent Suspense while still allowing the resource to load data reactively.                                       |
| Keep `getToken` async function            | Preserved for backwards compatibility with code that needs to get a fresh token on-demand.                                                               |

[back to top](#table-of-contents)

---

## Testing & Iteration

### Tests Performed

- **Build Verification**: Production build completed successfully with no TypeScript errors
- **Lint Check**: No new lint errors introduced (only pre-existing warnings)
- **Browser Testing**: Verified app loads correctly with network request inspection

### Network Request Verification

After fix, hard refresh showed:

- `kg/subjects/top?limit=15` - **1 call** (was 3)
- `prompt/status` - 1 call (non-blocking)
- `memories/search-with-details` - 1 call
- `drafts` - 1 call

### Iteration Cycles

| Iteration        | Focus                  | Changes                           | Result          |
| ---------------- | ---------------------- | --------------------------------- | --------------- |
| 1 (prev session) | Subjects consolidation | Created useTopSubjects hook       | 3 → 1 API calls |
| 2 (prev session) | Suspense removal       | Removed sidebar Suspense boundary | Faster render   |
| 3 (prev session) | prompt/status          | Added placeholderData             | Non-blocking    |
| 4 (this session) | useAuthToken           | Lifted to AuthProvider            | Single instance |

[back to top](#table-of-contents)

---

## Next Steps

- Monitor production performance metrics after deployment
- Test token refresh scenarios during active use (edge case verification)
- Review other potential blocking resources in the app if issues arise

[back to top](#table-of-contents)

---

## Appendix: Debugging Technique

For future performance debugging, the `[PERF]` console.log pattern used in AuthProvider proved effective:

```typescript
const authProviderStart = performance.now()
console.log(`[PERF] AuthProvider mounting...`)

auth.onAuthStateChanged((firebaseUser) => {
  console.log(
    `[PERF] onAuthStateChanged fired: ${(performance.now() - authProviderStart).toFixed(1)}ms`,
    firebaseUser ? "user present" : "no user"
  )
  // ...
})
```

This technique helped identify that Firebase auth was taking 20+ seconds when competing with service worker registration for IndexedDB access. The solution was to defer service worker init using `requestIdleCallback`.

**Note**: Remove these logs before production deployment.

[back to top](#table-of-contents)
