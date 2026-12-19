import { QueryClient, replaceEqualDeep } from "@tanstack/solid-query";
import { unwrap } from "solid-js/store";

/**
 * Structural sharing for Solid Query results.
 *
 * Solid Query forces `structuralSharing: false` on every observer and, with
 * the default `reconcile: false`, hands components a brand-new object graph on
 * every refetch even when the server answered with identical JSON. Every
 * `<For each={query.data}>` keyed by reference then disposes and recreates all
 * of its rows — typed input, open menus and focus inside them are lost — each
 * time a background refetch lands. Keeping the previous references for equal
 * subtrees (TanStack's normal structural sharing) makes an unchanged response
 * a no-op and a partial change touch only the rows that changed.
 */
export function shareQueryData(previous: unknown, next: unknown): unknown {
  return replaceEqualDeep(unwrap(previous), next);
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      // Returning to the tab must not repaint every list; mutations and
      // explicit invalidation keep data fresh.
      refetchOnWindowFocus: false,
      reconcile: shareQueryData,
      retry: (failureCount, error) =>
        !(error instanceof Error && "status" in error && error.status === 401) && failureCount < 2,
    },
  },
});
