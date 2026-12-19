import {
  createQuery as createSolidQuery,
  type DefaultError,
  hashKey,
  type QueryClient,
  type QueryKey,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/solid-query";
import { type Accessor, createMemo, untrack } from "solid-js";

/**
 * The console's only way to create a query. Same signature and result as
 * Solid Query's `createQuery`, with one behavioural difference: reading
 * `.data` never suspends.
 *
 * Solid Query's `.data` is a Solid resource. A tracked read of it while the
 * query has no data (a cold key, a key switch, a reset) registers with the
 * nearest `<Suspense>` — and TanStack Router wraps every route in one — so the
 * whole page is swapped for the boundary's fallback and back, detaching the
 * live DOM (scroll, focus, typed input) for a state the page already renders
 * itself. Here `.data` reads the store field behind it (see `readQueryData`),
 * so consumers still re-run exactly when the data changes.
 *
 * `bun run lint` forbids importing `createQuery`/`useQuery` from
 * `@tanstack/solid-query` anywhere else.
 */
export function createQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: UseQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  queryClient?: Accessor<QueryClient>,
): UseQueryResult<TData, TError> {
  const resolved = createMemo(options);
  const key = createMemo(() => hashKey(resolved().queryKey));
  const query = createSolidQuery(
    // Solid Query's overloads split on initialData; this wrapper exposes the
    // undefined-initial-data shape, which every console query uses.
    () => resolved() as never,
    queryClient,
  ) as UseQueryResult<TData, TError>;
  return new Proxy(query, {
    get(target, property, receiver) {
      if (property !== "data") return Reflect.get(target, property, receiver);
      return readQueryData(target, key);
    },
  });
}

/**
 * Reads a Solid Query result's `data` tracked, without the resource.
 *
 * The result is a proxy over a Solid store; the store's own `data` field is
 * reachable through its property descriptor, whose getter is an ordinary
 * tracked store read. That tracks exactly the writes that change the data —
 * including a `setQueryData` landing in the same millisecond as the fetch,
 * which a `dataUpdatedAt` stamp cannot tell apart — and never registers with
 * a `<Suspense>`. Any other shape falls back to tracking the fields that move
 * with the data and reading `data` itself untracked.
 */
export function readQueryData<T>(
  query: { data: T | undefined; status?: string; dataUpdatedAt?: number },
  key?: Accessor<string>,
): T | undefined {
  const descriptor = Reflect.getOwnPropertyDescriptor(query, "data");
  if (descriptor?.get) return descriptor.get.call(query) as T | undefined;
  void query.status;
  void query.dataUpdatedAt;
  void key?.();
  return untrack(() => query.data);
}

export { createQuery as useQuery };
