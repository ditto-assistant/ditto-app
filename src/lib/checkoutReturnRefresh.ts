import type { QueryClient } from "@tanstack/solid-query"
import type { User } from "@/api/getUser"

/** Waits between reads: seven reads over about two minutes. */
export const CHECKOUT_REFRESH_DELAYS_MS = [
  0, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000,
]

/** Other screens' billing state that the same payment can change. */
const BILLING_QUERY_KEYS = [
  "resourceSubscription",
  "paygBilling",
  "autoTopUp",
  "billingResources",
  "billingUsageForecast",
]

/**
 * After a return from Stripe, re-reads the account until the payment shows.
 *
 * Stripe can send the person back moments before the payment settles here.
 * One read on arrival then kept the old balance on screen until a reload,
 * which looks like a failed purchase and invites a second one (DITTO-826).
 *
 * Stops once the balance rises above the first one read, when the account
 * changes, or at the end of the delays: a payment that settled before the
 * first read never shows a rise. Returns the stop function.
 */
export function refreshAfterCheckout(
  queryClient: QueryClient,
  currentUserId: () => string | undefined
): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let userId: string | undefined
  let firstBalance: number | undefined

  const read = async (step: number): Promise<void> => {
    // TLA+ (Init -> fireStepTimer -> refetchResolvesSuccessObserverStops):
    // never refetch or arm a follow-up timer once stopped.
    if (stopped) return
    const uid = currentUserId()
    if (userId && uid !== userId) return
    userId = uid
    if (uid) {
      const queryKey = ["user", uid]
      let refetched = true
      try {
        await queryClient.refetchQueries({ queryKey })
      } catch {
        // TLA+ (Init -> fireStepTimer -> refetchRejects): keep polling on
        // transient refetch rejections instead of aborting the schedule.
        refetched = false
      }
      if (stopped || currentUserId() !== uid) return
      const query = queryClient.getQueryState<User>(queryKey)
      // A failed read leaves the balance cached from before the payment.
      if (refetched && query?.status === "success") {
        // TLA+ (Init -> fireStepTimer -> refetchResolvesError): only invalidate
        // sibling billing queries after the balance read succeeded.
        for (const key of BILLING_QUERY_KEYS) {
          if (stopped || currentUserId() !== uid) return
          void queryClient.invalidateQueries({ queryKey: [key, uid] })
        }
        if (stopped || currentUserId() !== uid) return
        const balance = query.data?.balance
        if (balance !== undefined) {
          if (firstBalance !== undefined && balance > firstBalance) return
          firstBalance ??= balance
        }
      }
    }
    schedule(step + 1)
  }
  const schedule = (step: number): void => {
    if (stopped || step >= CHECKOUT_REFRESH_DELAYS_MS.length) return
    timer = setTimeout(() => void read(step), CHECKOUT_REFRESH_DELAYS_MS[step])
  }
  schedule(0)

  return () => {
    stopped = true
    clearTimeout(timer)
    timer = undefined
  }
}
