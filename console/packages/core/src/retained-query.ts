import { type Accessor, createMemo } from "solid-js";
import { readQueryData } from "./query";

export type RetainableQuery<T> = {
  isPending: boolean;
  isSuccess: boolean;
  isError: boolean;
  error: unknown;
  data: T | undefined;
  /** Changes on every successful fetch or cache write; tracked in place of `data`. */
  dataUpdatedAt?: number;
  refetch: () => unknown;
};

export type RetainedQuery<T> = {
  /** Last successful value for the current scope, including an authoritative empty value. */
  data: Accessor<T | undefined>;
  /** Whether this scope has produced a successful response. Survives same-scope resets. */
  isReady: Accessor<boolean>;
  /** Current observer state. Unlike isReady, this becomes false during a reset. */
  isSuccess: Accessor<boolean>;
  isPending: Accessor<boolean>;
  error: Accessor<unknown | undefined>;
  refetch: () => unknown;
};

const NO_SCOPE = Symbol("no retained query scope");

/** Errors that authoritatively revoke or remove access to a query resource. */
export function isAuthoritativeQueryError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("status" in error)) return false;
  const status = (error as { status?: unknown }).status;
  return status === 401 || status === 403 || status === 404;
}

type Snapshot<T> = { scope: unknown; data: T | undefined; settled: boolean };

/**
 * Retains successful query data across same-scope pending/reset windows.
 *
 * Reads are synchronously masked when `scope()` changes. This property is
 * required for auth and permission-bearing projections: data from one account
 * can never be observed under another account, even for one reactive turn.
 *
 * The snapshot is derived synchronously (a memo, not an effect), so a mount
 * over data that is already cached renders its content on the first pass. An
 * effect would run after the render: every warm navigation would build the
 * loading fallback, then throw it away and mount the content in its place.
 * `data` is read through `readQueryData`, never through the resource behind
 * Solid Query's `.data`, which can suspend the route's boundary.
 */
export function createRetainedQuery<T>(options: {
  query: RetainableQuery<T>;
  scope: Accessor<unknown>;
}): RetainedQuery<T> {
  const snapshot = createMemo<Snapshot<T>>(
    (previous) => {
      const scope = options.scope();
      const query = options.query;
      const sameScope = Object.is(scope, previous.scope);
      if (query.isError && isAuthoritativeQueryError(query.error)) {
        return { scope, data: undefined, settled: false };
      }
      if (query.isSuccess && !query.isPending) {
        const data = readQueryData(query);
        return {
          scope,
          data: data !== undefined ? data : sameScope ? previous.data : undefined,
          settled: true,
        };
      }
      return sameScope ? previous : { scope, data: undefined, settled: false };
    },
    { scope: NO_SCOPE, data: undefined, settled: false },
    {
      equals: (a, b) => Object.is(a.scope, b.scope) && a.data === b.data && a.settled === b.settled,
    },
  );

  const canExposeRetained = () =>
    Object.is(options.scope(), snapshot().scope) &&
    !(options.query.isError && isAuthoritativeQueryError(options.query.error));

  return {
    data: () => (canExposeRetained() ? snapshot().data : undefined),
    isReady: () => canExposeRetained() && snapshot().settled,
    isSuccess: () => options.query.isSuccess,
    isPending: () => options.query.isPending,
    error: () => (options.query.isError ? options.query.error : undefined),
    refetch: () => options.query.refetch(),
  };
}
