import { withCachedQueryData } from "@/lib/untrackedQueryData"
import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import {
  type Accessor,
  createEffect,
  createSignal,
  deep,
  snapshot as detach,
} from "solid-js"
import {
  type BillingResources,
  getBillingResources,
} from "@/api/billingResources"
import { useAuth } from "@/hooks/useAuth"

export function useResourceBilling(
  companyId: Accessor<string | undefined> = () => undefined
) {
  const { user } = useAuth()
  // Sidebar and composer read this during navigation. A background refresh
  // must not hold the transcript behind the balance request.
  const key = () =>
    ["billingResources", user()?.uid, companyId() || "personal"] as const
  const observer = useQuery(() => ({
    queryKey: key(),
    queryFn: () => getBillingResources(companyId()),
    enabled: !!user()?.uid,
    retry: false,
    staleTime: 15_000,
    // A plan is often bought in another window (the desktop and mobile apps
    // hand checkout to the browser), so plan gates must recheck on return. The
    // app-wide default is off. `true`, not "always": staleTime then limits
    // this to one request per payer every 15 seconds however often the person
    // switches windows. Reconnect already refetches a stale answer.
    refetchOnWindowFocus: true,
  }))
  const query = withCachedQueryData(observer, key)
  const [snapshot, setSnapshot] = createSignal<BillingResources>()
  let identity = ""
  // Handle identity and data in one effect. On a warm navigation the
  // query can already have a successful result at mount. A separate reset
  // effect could clear that result with no further notification until Retry.
  // A failed background refetch keeps the last successful data (TanStack
  // retains it alongside isError), so only an error with nothing to show
  // clears the snapshot. Copy the reconciled store so same-identity refetches
  // notify snapshot consumers and a reset cannot mutate the retained value.
  createEffect(
    () => {
      // `deep` walks a store and throws on undefined, which is every read
      // before the first answer (and every read while signed out).
      const data = queryData(query)
      return {
        scope: `${user()?.uid ?? ""}:${companyId() || "personal"}`,
        data: data ? detach(deep(data)) : undefined,
        isError: query.isError,
      }
    },
    ({ scope, data, isError }) => {
      if (data) setSnapshot(data)
      else if (scope !== identity || isError) setSnapshot(undefined)
      identity = scope
    }
  )
  return { query, snapshot }
}
