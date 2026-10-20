import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal } from "solid-js"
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
    // Stripe may finish in another browser/PWA window. Billing authority must
    // refresh on return even if the pre-checkout Free snapshot is still fresh.
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  }))
  const [snapshot, setSnapshot] = createSignal<BillingResources>()
  let identity = ""
  createEffect(() => {
    const next = `${user()?.uid ?? ""}:${companyId() || "personal"}`
    if (next !== identity) {
      identity = next
      setSnapshot(undefined)
    }
  })
  // A failed background refetch keeps the last successful data (TanStack
  // retains it alongside isError), so only an error with nothing to show
  // clears the snapshot. Effects never suspend, so reading .data here is safe.
  createEffect(() => {
    const data = query.data
    if (data) setSnapshot(data)
    else if (query.isError) setSnapshot(undefined)
  })
  return { query, snapshot }
}
