import type { Accessor } from "solid-js"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { useUser } from "@/hooks/useUser"
import { queryData } from "@/lib/queryData"

/**
 * Below this, one workflow draft can cost more than what is left. A trivial
 * one-step draft costs about 154M credits, and a draft that fills the
 * compiler's first output limit (16,384 tokens) about twice that.
 */
export const LOW_DRAFT_CREDITS = 300_000_000

/**
 * The credits the person can still draft with: what remains of their plan plus
 * their own balance, which can be negative. Undefined until both are known,
 * for payers a draft does not charge (older plans), and while a weekly limit is
 * lifted, when nothing runs out.
 */
export function useDraftCredits(): Accessor<number | undefined> {
  const user = useUser()
  const billing = useResourceBilling()
  return () => {
    if (billing.query.isPlaceholderData) return undefined
    const plan = queryData(billing.query)
    const balance = queryData(user)?.balance
    if (
      balance == null ||
      plan?.status !== "active" ||
      plan.payerScope !== "personal" ||
      plan.weeklyLimit?.unlimitedActive
    )
      return undefined
    return balance + (plan.flexibleAllowance?.remaining ?? 0)
  }
}
