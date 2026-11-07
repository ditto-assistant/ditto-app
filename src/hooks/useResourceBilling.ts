import { queryData } from "@/lib/queryData"
import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal, deep } from "solid-js"
import {
  type BillingResources,
  getBillingResources,
} from "@/api/billingResources"
import { useAuth } from "@/hooks/useAuth"

export function useResourceBilling(
  companyId: Accessor<string | undefined> = () => undefined
) {
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: ["billingResources", user()?.uid, companyId() || "personal"],
    queryFn: () => getBillingResources(companyId()),
    enabled: !!user()?.uid,
    retry: false,
    staleTime: 15_000,
  }))
  const [snapshot, setSnapshot] = createSignal<BillingResources>()
  let identity = ""
  createEffect(
    () => `${user()?.uid ?? ""}:${companyId() || "personal"}`,
    (next) => {
      if (next !== identity) {
        identity = next
        setSnapshot(undefined)
      }
    }
  )
  // A failed background refetch keeps the last successful data (TanStack
  // retains it alongside isError), so only an error with nothing to show
  // clears the snapshot. Copy the reconciled store so same-identity refetches
  // notify snapshot consumers and a reset cannot mutate the retained value.
  createEffect(
    () => {
      // `deep` walks a store and throws on undefined, which is every read
      // before the first answer (and every read while signed out).
      const data = queryData(query)
      return { data: data ? deep(data) : undefined, isError: query.isError }
    },
    ({ data, isError }) => {
      if (data) setSnapshot(data)
      else if (isError) setSnapshot(undefined)
    }
  )
  return { query, snapshot }
}
