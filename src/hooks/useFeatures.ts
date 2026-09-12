import { type Accessor, untrack } from "solid-js"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { FeaturesResponseSchema } from "@/api/features"

// useFeatures fetches the caller's resolved feature-flag map. uid-scoped (via
// useDittoQuery) so it re-keys cleanly on logout/login as a different account.
// Short staleTime so an admin toggle / override propagates quickly.
export function useFeatures() {
  return useDittoQuery({
    queryKey: "features",
    url: "/api/v5/features",
    schema: FeaturesResponseSchema,
    fallback: { features: {} as Record<string, boolean> },
    staleTime: 30 * 1000,
  })
}

// useFeature returns a reactive accessor for one flag. FAIL-CLOSED: while the
// (cached) query is loading or unknown it returns false, so a gated surface is
// never flashed to someone who may not have it — it appears once the flag
// resolves on. Guards .data with isLoading||isPending (the documented suspense
// hazard for always-mounted readers like the settings nav).
export function useFeature(key: string): Accessor<boolean> {
  const q = useFeatures()
  return () => {
    // REACTIVITY WITHOUT REGISTRATION. The guards below are correct and still
    // insufficient on their own: a reset clears `data` before Solid Query
    // publishes its pending flag, so for that window both guards pass while
    // `data` is undefined — and solid-query's proxy returns the SUSPENDING
    // `queryResource()` exactly then, rather than the `.latest` form it returns
    // whenever data is present.
    //
    // Registration needs one more condition than the guards suggest, and it is
    // why the window is so narrow: `read()` (solid-js/dist/dev.js:342) gates on
    // `if (Listener && !Listener.user && c)` and then on `if (pr)` — an
    // in-flight promise. So the read registers only while the post-reset
    // refetch is actually running. That is also why the damage looked
    // invisible: `completeLoad` decrements every registered boundary and
    // clears the set the moment the refetch resolves, so the fallback exists
    // for well under a millisecond (measured: flip and un-flip share a
    // timestamp) while `replaceChild` has already destroyed the subtree.
    //
    // `increment` is
    // `if (++counter === 1) setFallback(true)`, so the registration IS the
    // fallback: the app-root boundary swaps content for the skeleton and
    // `insertExpression`'s `replaceChild` destroys the subtree, losing scroll,
    // focus and drafts across the surface.
    //
    // `untrack` sets `Listener = null`, and `read()` gates registration on
    // `if (Listener && !Listener.user && c)`, so the read cannot register.
    // Reactivity is preserved separately by `dataUpdatedAt`, a plain store
    // read that subscribes and never suspends, and which changes on every data
    // change including the reset that zeroes it. Value is identical: this hook
    // has no `select` and no `transform`, so nothing is projected.
    void q.dataUpdatedAt
    if (q.isLoading || q.isPending) return false
    return untrack(() => q.data)?.features?.[key] === true
  }
}
