---
title: Own Suspense or Guard .data Access
impact: CRITICAL
impactDescription: Entire UI replaced by skeleton when any query loads
tags: data-fetching, solid-query, suspense, loading
---

## Own Suspense or Guard .data Access

**Impact: CRITICAL (entire UI replaced by skeleton when any query loads)**

In Solid Query, queries suspend by DEFAULT inside Suspense boundaries. Accessing `query.data` before the query has successful data triggers Suspense — the nearest boundary shows its fallback, potentially replacing your entire UI.

**Incorrect (accessing .data triggers Suspense — whole app shows skeleton):**

```typescript
const showSalesPitch = createMemo(
  () => paymentError() || (user.data?.balance ?? 1_000_000_000) <= 0,
);
// When user query is pending, this accesses user.data -> SUSPENDS -> whole app skeleton!
```

**Correct (guard `.data` with success state when the component does not own the boundary):**

```typescript
const showSalesPitch = createMemo(
  () =>
    paymentError() ||
    (user.isSuccess ? (user.data?.balance ?? 1_000_000_000) <= 0 : false),
);
// Until successful, returns safe default without accessing .data -> NO SUSPENSION
```

**The manual-control pattern:** Guard `.data` with a success branch. Use the pending branch to render "not ready yet" UI without touching `.data`:

```typescript
// For boolean decisions
query.isSuccess ? query.data?.someProperty : defaultValue

// For multi-state rendering
<Switch>
  <Match when={query.isPending}>
    <Show when={query.isLoading} fallback={<WaitingForData />}>
      <Loading />
    </Show>
  </Match>
  <Match when={query.isError}>
    <ErrorDisplay error={query.error} />
  </Match>
  <Match when={query.isSuccess}>
    <Component data={query.data} />
  </Match>
</Switch>

// Equivalent with Show is also valid when each branch is explicit
<Show when={query.isError}>
  <ErrorDisplay error={query.error} />
</Show>
<Show when={query.isLoading}>
  <Loading />
</Show>
<Show when={query.isSuccess}>
  <Component data={query.data} />
</Show>
```

**Ditto-specific note:** `isLoading` alone is not enough and `isLoading ||
isPending` is redundant. Solid Query defines `isLoading` as `isFetching &&
isPending`, so `isPending` already covers every `isLoading` case plus disabled,
re-keyed, persisted-cache, and offline-paused pending states where data is not
available. Use `isLoading` only to show a first-fetch-in-flight spinner inside a
pending branch. A `status === "success"` or `isSuccess` branch is also safe
because Solid Query only exposes successful data there.

**Solid-native pattern: local Suspense + ErrorBoundary**. TanStack Solid Query supports using Solid's `<Suspense>` and `<ErrorBoundary>` directly. Use this when the subtree owns its pending/error states and replacing it with a fallback is desired:

```typescript
const todos = useQuery(() => ({
  queryKey: ["todos"],
  queryFn: fetchTodos,
  throwOnError: true,
}));

return (
  <ErrorBoundary fallback={<ErrorPanel error={todos.error} />}>
    <Suspense fallback={<TodosSkeleton />}>
      <TodosList todos={todos.data} />
    </Suspense>
  </ErrorBoundary>
);
```

Inside an owned local boundary, direct `query.data` reads are intentional: pending state is handled by the nearest `<Suspense>` fallback, and render-thrown errors are handled by the nearest `<ErrorBoundary>`.

Use local boundaries to isolate suspension:

```typescript
<Suspense fallback={<AppSkeleton />}>
  <Layout>
    <ChatFeed />
    <Suspense fallback={<SendMessageSkeleton />}>
      <SendMessage />  {/* Query suspension isolated here */}
    </Suspense>
  </Layout>
</Suspense>
```

Do not put active input, scroll, selection, or unsaved form state inside a boundary whose fallback can replace that subtree, unless that replacement is the desired product behavior and the fallback preserves the layout contract.

References:

- [TanStack Solid Query: useQuery usage with Suspense](https://tanstack.com/query/latest/docs/framework/solid/reference/useQuery#usage-with-suspense)
- [SolidJS Suspense](https://docs.solidjs.com/reference/components/suspense)
