import { useQuery } from "@tanstack/solid-query"
import { type Accessor, createEffect, createSignal } from "solid-js"
import {
  type BillingResources,
  getBillingResources,
} from "@/api/billingResources"
import { useAuth } from "@/hooks/useAuth"
import { hasErrorStatus } from "@/types/errors"

export function useResourceBilling(
  companyId: Accessor<string | undefined> = () => undefined
) {
  const { user } = useAuth()
  const query = useQuery(() => ({
    queryKey: ["billingResources", user()?.uid, companyId() ?? "personal"],
    queryFn: () => getBillingResources(companyId()),
    enabled: !!user()?.uid,
    retry: false,
    staleTime: 15_000,
  }))
  const [snapshot, setSnapshot] = createSignal<BillingResources>()
  let identity = ""
  createEffect(() => {
    const next = `${user()?.uid ?? ""}:${companyId() ?? "personal"}`
    if (next !== identity) {
      identity = next
      setSnapshot(undefined)
    }
  })
  createEffect(() => {
    if (hasErrorStatus(query.error, 401) || hasErrorStatus(query.error, 403))
      setSnapshot(undefined)
    else if (query.isSuccess && query.data) setSnapshot(query.data)
  })
  return { query, snapshot }
}
