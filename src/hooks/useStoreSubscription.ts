import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import { getResourceSubscription } from "@/api/resourceSubscriptions"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { queryData } from "@/lib/queryData"
import {
  resolveStoreSubscription,
  type StoreSubscription,
} from "@/lib/storeSubscription"
import { withCachedQueryData } from "@/lib/untrackedQueryData"

/** How old a "no subscription" may be while a newer answer is on its way. */
const RECENT_MS = 5 * 60 * 1000

type Answer = {
  readonly dataUpdatedAt: number
  readonly fetchStatus: string
}
const isOutdated = (query: Answer) =>
  query.fetchStatus !== "idle" && Date.now() - query.dataUpdatedAt > RECENT_MS

/**
 * Whether the signed-in account has a subscription only its store can cancel.
 * Never waits: a dialog that reads this shows at once, on what is known so far.
 */
export function useStoreSubscription(): Accessor<StoreSubscription> {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  // Shares the cache entry of the billing settings.
  const planKey = () =>
    ["resourceSubscription", authUser()?.uid, "personal"] as const
  const observer = useQuery(() => ({
    queryKey: planKey(),
    queryFn: () => getResourceSubscription(),
    retry: false,
    staleTime: 15_000,
    enabled: !!authUser()?.uid,
  }))
  // A plain read would hold the whole dialog back while the plan is refreshed.
  const planQuery = withCachedQueryData(observer, planKey)
  return createMemo(() => {
    // An older answer kept after a failed refresh no longer proves anything.
    const known = resolveStoreSubscription(
      userQuery.isError ? undefined : queryData(userQuery),
      planQuery.isError ? undefined : queryData(planQuery)
    )
    // Neither does an old one from the browser's storage.
    return known.kind === "none" &&
      (isOutdated(userQuery) || isOutdated(planQuery))
      ? { kind: "unsure" }
      : known
  })
}
