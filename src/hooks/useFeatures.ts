import { type Accessor, createEffect, createSignal } from "solid-js"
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
    staleTime: 30 * 1000,
  })
}

const EMPTY_FLAGS: Record<string, boolean> = {}

function sameFlags(a: Record<string, boolean>, b: Record<string, boolean>) {
  if (a === b) return true
  const aKeys = Object.keys(a)
  return (
    aKeys.length === Object.keys(b).length &&
    aKeys.every((key) => a[key] === b[key])
  )
}

// useFeatureFlags returns a suspense-free reactive accessor for the resolved
// flag map. An isPending guard is NOT enough here: Solid Query's `.data` proxy
// routes through a Solid resource, and a render-phase read taken before that
// resource first resolves (i.e. during the mount render, even with cached
// success data) installs a suspense tracker owned by the reading memo. That
// stale tracker re-fires on the NEXT background refetch of the query,
// flashing the nearest <Suspense> boundary — skeleton swap, scroll + focus
// loss — while the query never leaves "success". Mirroring `.data` into a
// signal from createEffect sidesteps the resource read entirely (effect reads
// never register with Suspense), so flag consumers can't suspend a boundary
// at mount or on refetch. FAIL-CLOSED: flags read as absent until the first
// fetch resolves, so a gated surface is never flashed to someone who may not
// have it.
export function useFeatureFlags(): Accessor<Record<string, boolean>> {
  const q = useFeatures()
  const [flags, setFlags] = createSignal(EMPTY_FLAGS)
  createEffect(() => {
    if (q.isPending) {
      setFlags((prev) => (sameFlags(prev, EMPTY_FLAGS) ? prev : EMPTY_FLAGS))
      return
    }
    if (q.isError) return
    const next = q.data?.features ?? EMPTY_FLAGS
    setFlags((prev) => (sameFlags(prev, next) ? prev : next))
  })
  return flags
}

// useFeature returns a reactive accessor for one flag, with the same
// suspense-free + fail-closed behavior as useFeatureFlags.
export function useFeature(key: string): Accessor<boolean> {
  const flags = useFeatureFlags()
  return () => flags()[key] === true
}
