import { type Accessor } from "solid-js"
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
    if (q.isLoading || q.isPending) return false
    return q.data?.features?.[key] === true
  }
}
