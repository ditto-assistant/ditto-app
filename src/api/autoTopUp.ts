import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { shareableAppOrigin } from "@/lib/spaceLink"

export const AutoTopUpSchema = z.object({
  enabled: z.boolean(),
  amountCents: z.number().int().nonnegative(),
  thresholdCents: z.number().int().nonnegative(),
  monthlyBudgetCents: z.number().int().nonnegative(),
  monthlySpentCents: z.number().int().nonnegative(),
  monthlyReservedCents: z.number().int().nonnegative(),
  pending: z.boolean(),
  // An unknown future status reads as unavailable rather than failing the
  // whole card: these are the people who most need to see it and turn it off.
  status: z
    .enum([
      "unavailable",
      "disabled",
      "ready",
      "pending",
      "requires_action",
      "failed",
      "budget_exhausted",
      "payment_hold",
      "refill_migration_required",
    ])
    .catch("unavailable"),
  paymentMethodReady: z.boolean(),
})

export type AutoTopUp = z.infer<typeof AutoTopUpSchema>
export type AutoTopUpPatch = Partial<
  Pick<
    AutoTopUp,
    "enabled" | "amountCents" | "thresholdCents" | "monthlyBudgetCents"
  >
>

export function autoTopUpURL(companyId?: string) {
  return companyId
    ? `/api/v5/companies/${encodeURIComponent(companyId)}/billing/autotopup`
    : (userId: string) =>
        `/api/v5/users/${encodeURIComponent(userId)}/billing/autotopup`
}

export function getAutoTopUp(companyId?: string) {
  return fetchDittoAPIOrThrow(autoTopUpURL(companyId), AutoTopUpSchema)
}

export function updateAutoTopUp(patch: AutoTopUpPatch, companyId?: string) {
  return fetchDittoAPIOrThrow(autoTopUpURL(companyId), AutoTopUpSchema, {
    method: "PATCH",
    body: patch,
  })
}

/** `returnPath` is where Stripe sends the payer back, on this app's origin. */
export function setupAutoTopUp(
  companyId?: string,
  returnPath = "/settings/usage"
) {
  const url = autoTopUpURL(companyId)
  return fetchDittoAPIOrThrow(
    typeof url === "string"
      ? `${url}/setup`
      : (userId) => `${url(userId)}/setup`,
    z.object({ url: HttpsUrlSchema }),
    {
      method: "POST",
      body: { returnUrl: `${shareableAppOrigin()}${returnPath}` },
    }
  )
}

/** Keep cent arithmetic exact and reject blank/exponent/partial inputs. */
export function autoTopUpDollarsToCents(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null
  const [whole, fraction = ""] = value.trim().split(".")
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
  return Number.isSafeInteger(cents) ? cents : null
}

export function validAutoTopUpLimits(
  amountCents: number | null,
  thresholdCents: number | null,
  monthlyBudgetCents: number | null
): boolean {
  return (
    amountCents !== null &&
    amountCents >= 2500 &&
    amountCents <= 100_000 &&
    thresholdCents !== null &&
    thresholdCents >= 0 &&
    thresholdCents <= amountCents &&
    monthlyBudgetCents !== null &&
    monthlyBudgetCents >= amountCents &&
    monthlyBudgetCents <= 1_000_000
  )
}
