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

/** Whether the signed-in account has a subscription only its store can cancel. */
export function useStoreSubscription(): Accessor<StoreSubscription> {
  const { user: authUser } = useAuth()
  const userQuery = useUser()
  // Shares the cache entry of the billing settings.
  const planQuery = useQuery(() => ({
    queryKey: ["resourceSubscription", authUser()?.uid, "personal"],
    queryFn: () => getResourceSubscription(),
    retry: false,
    staleTime: 15_000,
    enabled: !!authUser()?.uid,
  }))
  return createMemo(() =>
    // An older answer kept after a failed refresh no longer proves anything.
    resolveStoreSubscription(
      userQuery.isError ? undefined : queryData(userQuery),
      planQuery.isError ? undefined : queryData(planQuery)
    )
  )
}
