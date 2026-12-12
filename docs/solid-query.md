# Solid 2 & Solid Query v6 Reference

## Solid Query

### Solid 2 contracts

Canonical guidance: [.agents/skills/solidjs-patterns/SKILL.md](.agents/skills/solidjs-patterns/SKILL.md),
especially [the Ditto conventions](.agents/skills/solidjs-patterns/rules/ditto.md).
The app uses Solid 2.0 RC and TanStack Solid Query v6 RC, not Solid 1 resources.

- **Optional data:** use `queryData(query)` from `@/lib/queryData` wherever
  missing data is normal. It returns undefined on initial pending/error and
  retains stale data on refetch errors. Show explicit error UI when needed.
  Fix hidden accessors in their defining hook, not at every consumer.
- **Required data:** raw `.data` reads belong under intentional local `Loading`
  and `Errored` boundaries. A cold enabled query suspends until it loads;
  optional chaining and `??` do not prevent that. A disabled query with an
  empty cache reads as `undefined` rather than suspending, because the
  solid-query patch stops its data node waiting on a promise that never
  settles (DITTO-1789); it still reports `isPending`. `isPending`,
  `isSuccess`, `status`, and `error` are safe status reads. `isFetching`,
  `isLoading`, `isRefetching`, and `isFetchingNextPage` are safe only because
  `patches/@tanstack%2Fsolid-query@6.0.0-rc.5.patch` stops them suspending on
  never-resolved queries; they are still not no-data guards. `untrack` is not an opt-out from Solid 2 async reads.
- **Boundary ownership:** keep route/panel boundaries in `ChatFeed` and
  `LazyShow`, with focused chrome, composer, and scroll containers outside
  unrelated loading regions. `FullApp.tsx` has an outer `Loading`, but it must
  not be the only boundary for independent surfaces. Synchronous wireframe
  skeletons should match the surface layout. `Loading` retains settled content
  on refetch; do not hide it behind manual background-loading branches.
- **Gate lifetime:** a `Show`/`Switch` can still remove a shell independently of
  `Loading`. Retain the last authoritative gate answer for the same uid/access
  scope during a reset; clear it on identity/access changes. Adopt authoritative
  empty results rather than retaining old data indefinitely.
- **Proxy identity & never storing live proxies in signals:** `.data`
  objects/arrays (and nested items from `queryData()`, `untrackedQueryData()`,
  or `createProjection`) are live store proxies that reconcile in place, even
  across key changes. Compare scope/key or `snapshot()` content, not references.
  **Never store a live query or projection proxy directly into a signal, state,
  selection, draft, or pagination cursor/anchor** — always detach it with
  `snapshot()` (non-tracking) or `deep()` / `deepData()` (tracking snapshot;
  note `deep()` only tracks/unwraps when handed the store proxy itself, not a
  plain wrapper `{ ...proxy }` or `[proxy]`). Feeding a live proxy back into
  the same query's reactive options (`queryKey`, `enabled`, `queryFn` args)
  creates a `dataStore <-> defaultedOptions` feedback cycle in Solid 2 that
  wedges pagination on page 1 and then spins infinitely in
  `settlePendingSource` ↔ `settleFamily` until the tab freezes / OOMs
  (`ReceiptsSection`, PR #4475). Feeding one into another query's options or a
  retained/edit signal couples consumers to the source query's pending state
  and in-place mutations. `dataUpdatedAt` is not exposed on the v6 result.
  Test pagination, retained-data helpers, and cross-query options against a
  real `QueryClientProvider` + `useQuery`, never mocked hooks that return plain
  objects.
- **Cache subscriptions:** direct cache reads remain useful for cache-specific
  semantics, but are not a blanket substitute for `queryData`. Version signals
  bumped by query/mutation-cache subscriptions need `{ ownedWrite: true }`:
  notifications can fire synchronously inside owned computes. A normal signal
  write there throws and can cause a retry loop. This is a narrow internal
  bridge exception, not permission for general writes in computes. A cache
  listener must never throw: read reactive keys through `untrackedSettled`
  (`src/lib/untrackedQueryData.ts`). A pending read throws `NotReadyError`
  even under `untrack`, and a throw inside query-core's notify aborts the
  `Query.fetch` that emitted it before its retryer exists (DITTO-2802).
- **Reactivity:** keep query properties lazy (no result destructuring), use
  function-form keys/URLs for changing inputs, and keep prefetch/live keys in
  sync. Stores use draft setters; lists use stable IDs with
  `For keyed={row => row.id}` (both callback arguments are accessors in this
  mode). Compute runs immediately, so declare its dependencies first.
- **Mutations:** use `useMutation`; `mutate(vars)` returns a promise. For shared
  cache optimism use `optimisticMutate(apply, run)` from `@/lib/optimisticMutate`
  in an event/async handler: write → flush → mutate, with a closure rollback.
  Snapshot proxies and cancel competing fetches before applying. No per-call
  callbacks or old rollback context. Keep per-row pending/error reconciliation
  around the awaited call when mutations overlap; await config `onSuccess`
  invalidation when refreshed data is part of success.

### Stability evidence

Preserve same-scope DOM, drafts, focus, and scroll through pending, settled,
refetch/reset, and authoritative-empty transitions; also test account/access
changes. See [the UI stability contracts](docs/ui-stability-ci.md).
`src/lib/devMainContentGuard.ts` is installed in dev/simulator builds from
`FullApp`'s `onSettled`. A `[REGRESSION] #main-content remounted` message without
an intended route change is a blocker: inspect boundary ownership, gates, and
row keys rather than assuming every removal is caused by loading.

Run `bun run test:simulator-stability:ci` for shell/focus changes and
`bun run test:simulator-scroll:ci` for ChatFeed-adjacent changes. Add simulator
mocks for new queries; backend fallthrough/retries invalidate the evidence.
Automatic CI validation is paused as noted above; do not claim it ran.
Existing query lint remains a conservative detector, not a proof of v6 runtime
safety; retain its key/destructuring checks and verify helper/boundary cases
against the current runtime. Run `bun run test:lint-rules` if detectors change.

### useDittoQuery - Preferred Pattern for Data Fetching

Use `useDittoQuery` from `@/lib/useDittoQuery` for all new data fetching hooks. It's a thin wrapper around `useQuery` that eliminates boilerplate:

**Features:**

- Auto-disabled until user is authenticated (configurable via `requiresAuth: false`)
- Automatic userId in query key for cache isolation
- Built-in Zod validation with type inference from schema
- Uses `fetchWithDittoHeaders` for consistent auth headers

**Basic Usage:**

```typescript
import { useDittoQuery } from "@/lib/useDittoQuery"
import { UserSchema } from "@/api/getUser"

export function useUser() {
  return useDittoQuery({
    queryKey: "user",
    url: (userId) => `/api/v2/users/${userId}`,
    schema: UserSchema,
    staleTime: 10 * 60 * 1000,
  })
}
```

**Public Endpoint (No Auth):**

```typescript
export function useSubscriptionTiers() {
  return useDittoQuery({
    queryKey: "subscriptionTiers",
    url: "/api/v2/subscriptions",
    schema: SubscriptionResponseSchema,
    requiresAuth: false,
  })
}
```

**With Custom Enabled Logic:**

```typescript
export function useMemorySearch(searchTerm: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["memory-search", searchTerm()],
    url: (userId) =>
      `/api/v2/users/${userId}/memories/search?q=${encodeURIComponent(searchTerm())}`,
    schema: MemorySearchResultSchema,
    enabled: () => searchTerm().length >= 3,
    fallback: { results: [], total: 0 },
  })
}
```

**Options Reference:**

| Option                      | Type                                                         | Default  | Description                                          |
| --------------------------- | ------------------------------------------------------------ | -------- | ---------------------------------------------------- |
| `queryKey`                  | `string \| readonly unknown[] \| (() => readonly unknown[])` | required | Cache key (userId auto-appended if auth required)    |
| `url`                       | `string \| (userId) => string`                               | required | API endpoint (relative paths prefixed with BASE_URL) |
| `schema`                    | `ZodSchema`                                                  | required | Response validation schema                           |
| `requiresAuth`              | `boolean`                                                    | `true`   | Whether to require authentication                    |
| `enabled`                   | `boolean \| Accessor<boolean>`                               | auto     | Additional enable condition                          |
| `fallback`                  | `TData`                                                      | -        | Error/204 substitute, not initial data               |
| `staleTime`, `gcTime`, etc. | -                                                            | -        | Standard solid-query options                         |

### Query Hook Decision Tree

Use this to pick the right hook for any data-fetching need:

```
Is the data paginated / infinite scroll?
├── Yes → useInfiniteQuery() from @tanstack/solid-query
│          (see src/hooks/useThreads.tsx for cursor pagination)
└── No → Is data from a Ditto API endpoint?
         ├── Yes → useDittoQuery() — handles auth, Zod validation, userId in key
         │         Optional data → queryData(query) + explicit error UI
         │         Required data → local Loading + Errored boundaries
         └── No  → useQuery() directly from @tanstack/solid-query
                   (e.g., browser APIs, third-party endpoints, custom fetchers)
```

**Mutation (write operations):** use `useMutation()` — never use `useQuery` with POST/PUT.

**Quick reference:**

| Scenario                           | Hook                                                   |
| ---------------------------------- | ------------------------------------------------------ |
| Authenticated GET with Zod schema  | `useDittoQuery({ requiresAuth: true })`                |
| Public GET with Zod schema         | `useDittoQuery({ requiresAuth: false })`               |
| Conditional query (search, filter) | `useDittoQuery({ enabled: () => term().length >= 3 })` |
| Paginated list (load more)         | `useInfiniteQuery()`                                   |
| Custom fetch / browser API         | `useQuery()` directly                                  |
| POST / PUT / DELETE                | `useMutation()`                                        |

**Fallback guidance:** `fallback` resolves fetch/validation failures (or a 204)
as a successful substitute value. It neither seeds the initial cache nor
prevents suspension, and it masks `isError`. Use only when empty-on-error is
intentional (e.g. a badge); omit it on content surfaces that need error UI.
Read optional collection/entity data via `queryData(query) ?? []` or
`queryData(query)?.name`, respectively, whether or not a fallback is configured.

