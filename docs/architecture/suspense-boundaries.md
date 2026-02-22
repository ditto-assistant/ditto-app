# SolidJS Suspense Boundary Architecture

**Author**: Peyton-Spencer\
**Date**: 2026-01-12\
**Status**: Living document - update as architecture evolves

---

## Table of Contents

- [Overview](#overview)
- [Current State (Problem)](#current-state-problem)
- [Target State (Solution)](#target-state-solution)
- [Suspense Fundamentals](#suspense-fundamentals)
- [Boundary Placement Strategy](#boundary-placement-strategy)
- [Common Pitfalls](#common-pitfalls)
- [Migration Guide](#migration-guide)
- [Testing Suspense Behavior](#testing-suspense-behavior)
- [Related Documentation](#related-documentation)

---

## Overview

This document describes the architecture for SolidJS Suspense boundaries in the HeyDitto frontend. The goal is to **isolate asynchronous operations** so that loading states are localized and don't cascade through the entire component tree.

**Key Principle**: Every async operation should have its own Suspense boundary as close as possible to where the data is needed.

[back to top](#table-of-contents)

---

## Current State (Problem)

### Single Root Suspense Boundary

Currently, the app has **one Suspense boundary** wrapping the entire authenticated content:

```tsx
// App.tsx (simplified)
<Suspense fallback={<AppSkeleton />}>
  <AuthenticatedRoute>
    <Layout>
      <HomeScreen /> {/* Contains ChatFeed, SendMessage, Sidebar, etc. */}
    </Layout>
  </AuthenticatedRoute>
</Suspense>
```

### Observed Issues

1. **Cascading Suspense**: Any `createResource` or query that suspends bubbles up to the root Suspense, replacing the entire app with `<AppSkeleton />`

2. **Component Remounting**: When Suspense resolves, everything inside remounts. This causes:
   - Firebase re-initialization (module-level code re-executing)
   - Scroll position loss
   - Local state reset
   - Effect cleanup/re-runs

3. **Slow Initial Load**: All data must load before any UI appears, instead of showing partial UI progressively

4. **Pagination Scroll Jump**: When fetching older messages, Suspense triggers and remounts ChatFeed, losing scroll position

### Evidence

From debugging sessions (2026-01-12):

- Firebase `initializeApp` logged 3-4 times per page load
- ChatFeed remounted 4 times during single pagination operation
- Queries "lower in the tree" causing full app suspend

[back to top](#table-of-contents)

---

## Target State (Solution)

### Granular Suspense Boundaries

Each major feature area should have its own Suspense boundary:

```tsx
// Target architecture (conceptual)
<AuthProvider>
  {" "}
  {/* No Suspense - always renders */}
  <AppShell>
    {" "}
    {/* Static shell - headers, nav, layout */}
    <Suspense fallback={<SidebarSkeleton />}>
      <Sidebar />
    </Suspense>
    <Suspense fallback={<ChatSkeleton />}>
      <ChatFeed />
    </Suspense>
    <SendMessage /> {/* No Suspense - always renders, handles own loading */}
  </AppShell>
</AuthProvider>
```

### Benefits

1. **Isolated Loading**: Sidebar loading doesn't affect chat, chat loading doesn't affect input
2. **No Cascading Remounts**: Each section can suspend/resume independently
3. **Progressive UI**: User sees partial UI immediately, features load in as ready
4. **Preserved State**: Components outside a Suspense boundary keep their state

[back to top](#table-of-contents)

---

## Suspense Fundamentals

### What Triggers Suspense?

In SolidJS, these primitives can trigger Suspense:

| Primitive                       | Triggers Suspense? | How to Prevent                 |
| ------------------------------- | ------------------ | ------------------------------ |
| `createResource()`              | Yes, by default    | Add `initialValue` option      |
| `createResource(() => fetch())` | Yes                | Add `initialValue: undefined`  |
| `lazy(() => import())`          | Yes                | Use `LazyShow` pattern instead |
| `createAsync()`                 | Yes                | Not commonly used              |
| TanStack Query hooks            | No (by default)    | N/A - must explicitly enable   |

### Suspense Bubbling

When a component suspends, SolidJS walks up the component tree looking for the nearest `<Suspense>` boundary. Everything inside that boundary is replaced with the fallback.

```
<App>
  <Suspense fallback={<Skeleton/>}>     ← If inner suspends, THIS renders skeleton
    <Layout>
      <Sidebar>
        <DataList resource={data} />    ← If this suspends...
      </Sidebar>
      <Main>
        <Chat />                        ← ...this also gets replaced!
      </Main>
    </Layout>
  </Suspense>
</App>
```

### No Suspense = Error

If a resource suspends without a Suspense boundary, SolidJS throws an error. This is why a root-level Suspense often exists - as a catch-all safety net.

[back to top](#table-of-contents)

---

## Boundary Placement Strategy

### Rule 1: Sibling Isolation

Components that should load independently need sibling Suspense boundaries:

```tsx
// BAD - Sidebar loading blocks Chat
<Suspense>
  <Sidebar />
  <Chat />
</Suspense>

// GOOD - Independent loading
<>
  <Suspense fallback={<SidebarSkeleton />}>
    <Sidebar />
  </Suspense>
  <Suspense fallback={<ChatSkeleton />}>
    <Chat />
  </Suspense>
</>
```

### Rule 2: Static Shell Outside

Keep static UI (headers, navigation, layout) outside all Suspense boundaries:

```tsx
// GOOD - Shell always visible
<div class="app-layout">
  <Header /> {/* Always visible */}
  <nav>
    {" "}
    {/* Always visible */}
    <NavLinks />
  </nav>
  <main>
    <Suspense fallback={<ContentSkeleton />}>
      <DynamicContent />
    </Suspense>
  </main>
</div>
```

### Rule 3: Pagination Inside Its Own Boundary

Pagination should never trigger parent Suspense:

```tsx
// BAD - Pagination suspends entire chat
<Suspense>
  <ChatFeed>
    <LoadMoreButton onClick={fetchNextPage} />  {/* This suspends up */}
    <Messages />
  </ChatFeed>
</Suspense>

// GOOD - Pagination isolated
<ChatFeed>
  <Suspense fallback={<LoadingSpinner />}>
    <PaginationWrapper>
      <LoadMoreButton />
    </PaginationWrapper>
  </Suspense>
  <Messages />  {/* Never suspends from pagination */}
</ChatFeed>
```

### Rule 4: Use initialValue to Prevent Suspense

When a resource should NOT suspend (e.g., background refresh):

```tsx
// SUSPENDS during initial load
const [data] = createResource(fetchData)

// NEVER SUSPENDS - shows undefined until loaded
const [data] = createResource(fetchData, { initialValue: undefined })

// NEVER SUSPENDS - shows placeholder until loaded
const [data] = createResource(fetchData, { initialValue: [] })
```

### Rule 5: LazyShow for Code Splitting

Don't use `lazy()` with Suspense for modals - use `LazyShow` pattern:

```tsx
// BAD - Suspense catches lazy load
<Suspense>
  <Show when={modalOpen()}>
    <LazyModal />  {/* Suspends parent */}
  </Show>
</Suspense>

// GOOD - LazyShow handles its own loading
<Show when={modalOpen()}>
  <LazyShow
    load={() => import("./Modal")}
    fallback={<ModalSkeleton />}
  >
    {(Modal) => <Modal />}
  </LazyShow>
</Show>
```

[back to top](#table-of-contents)

---

## Common Pitfalls

### Pitfall 1: createResource Without initialValue

```tsx
// PROBLEM: Suspends on mount
const [token] = createResource(() => getAuthToken())

// SOLUTION: Provide initial value
const [token] = createResource(() => getAuthToken(), {
  initialValue: undefined,
})
```

### Pitfall 2: TanStack Query With suspense: true

```tsx
// PROBLEM: Suspends (if enabled globally)
const query = createQuery(() => ({
  queryKey: ["data"],
  queryFn: fetchData,
  suspense: true, // DON'T DO THIS
}))

// SOLUTION: Let component handle loading
const query = createQuery(() => ({
  queryKey: ["data"],
  queryFn: fetchData,
  // No suspense - use query.isLoading instead
}))
```

### Pitfall 3: Nested Suspense Without Fallbacks

```tsx
// PROBLEM: Inner Suspense bubbles to outer
<Suspense fallback={<AppSkeleton />}>
  <Layout>
    <Suspense>  {/* No fallback - still bubbles! */}
      <DataComponent />
    </Suspense>
  </Layout>
</Suspense>

// SOLUTION: Always provide fallback
<Suspense fallback={<AppSkeleton />}>
  <Layout>
    <Suspense fallback={<div>Loading...</div>}>
      <DataComponent />
    </Suspense>
  </Layout>
</Suspense>
```

### Pitfall 4: Async Operations in Effect Cleanup

```tsx
// PROBLEM: Can suspend during cleanup
createEffect(() => {
  const data = resource() // Reads resource - fine
  onCleanup(() => {
    saveData(data) // If this suspends, problems
  })
})

// SOLUTION: Use non-suspending save
createEffect(() => {
  const data = resource()
  onCleanup(() => {
    queueMicrotask(() => saveDataNonBlocking(data))
  })
})
```

[back to top](#table-of-contents)

---

## Migration Guide

### Step 1: Audit Current Suspense

Find all Suspense boundaries:

```bash
grep -r "<Suspense" src/
```

Find all createResource calls:

```bash
grep -r "createResource" src/
```

### Step 2: Add initialValue to Resources

For each `createResource`, determine if it should suspend:

- **Should suspend**: Initial page load where skeleton is appropriate
- **Should NOT suspend**: Background refresh, pagination, non-critical data

### Step 3: Add Granular Boundaries

For each major feature area:

1. Identify what data it needs
2. Wrap in its own Suspense with appropriate skeleton
3. Test that suspending here doesn't affect siblings

### Step 4: Test Isolation

For each boundary, verify:

- [ ] Suspending doesn't affect sibling components
- [ ] Scroll position preserved in siblings
- [ ] Parent state preserved
- [ ] No cascading remounts

[back to top](#table-of-contents)

---

## Testing Suspense Behavior

### Console Logging Pattern

Add mount tracking to detect remounts:

```tsx
// Module-level counter
let mountCount = 0

function MyComponent() {
  const mountId = ++mountCount
  console.log(`[MyComponent] Mount #${mountId}`)

  onCleanup(() => {
    console.log(`[MyComponent] Unmount #${mountId}`)
  })

  // ...
}
```

### Artificial Delay

Test Suspense behavior with artificial delays:

```tsx
const [data] = createResource(async () => {
  await new Promise((r) => setTimeout(r, 2000)) // 2 second delay
  return fetchData()
})
```

### Dev Mode Debugging

Run in dev mode for better error messages:

```bash
bun run start
```

Watch for:

- Multiple `[PERF] Firebase` logs (indicates module re-execution)
- Multiple mount logs for same component
- Unexpected skeleton flashes

[back to top](#table-of-contents)

---

## Related Documentation

- [Skeleton, Suspense & Code Splitting Architecture](../reports/2026-01-11-skeleton-suspense-code-splitting-architecture.md) - LazyShow pattern, modal skeletons
- [Blocking Queries Hot Path Optimization](../reports/2026-01-11-blocking-queries-hot-path-optimization.md) - Fixing createResource Suspense
- [Pagination Scroll Preservation Debugging](../reports/2026-01-12-pagination-scroll-preservation-debugging.md) - Current investigation
- [SolidJS Patterns Skill](../../.claude/skills/solidjs-patterns/README.md) - General SolidJS patterns

### External Resources

- [SolidJS Suspense Documentation](https://www.solidjs.com/docs/latest/api#suspense)
- [TanStack Query Suspense Mode](https://tanstack.com/query/latest/docs/framework/solid/guides/suspense)

[back to top](#table-of-contents)
