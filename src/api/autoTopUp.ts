import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { shareableAppOrigin } from "@/lib/spaceLink"
import { estimateCreditProcessingFeeCents } from "./buyTokens"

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
  // Absent on servers that only support fee-free refills from $25.
  minimumAmountCents: z.number().int().positive().optional(),
  // The fee for amountCents: charged when accepted, a quote when not.
  processingFeeCents: z.number().int().nonnegative().optional(),
  processingFeeAccepted: z.boolean().optional(),
})

export type AutoTopUp = z.infer<typeof AutoTopUpSchema>
export type AutoTopUpPatch = Partial<
  Pick<
    AutoTopUp,
    "enabled" | "amountCents" | "thresholdCents" | "monthlyBudgetCents"
  >
> & {
  /** Send only when the payer was shown the fee for this exact amount. */
  acceptProcessingFee?: true
}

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

const FEE_FREE_MINIMUM_CENTS = 2500
const MAXIMUM_AMOUNT_CENTS = 100_000

export type AutoTopUpTerms = {
  minimumCents: number
  /** Charged on top of each refill. It adds no credits. */
  feeCents: number
  acceptFee: boolean
}

export const FEE_FREE_TERMS: AutoTopUpTerms = {
  minimumCents: FEE_FREE_MINIMUM_CENTS,
  feeCents: 0,
  acceptFee: false,
}

export function autoTopUpSupportsFee(config: AutoTopUp | undefined): boolean {
  return (
    config?.minimumAmountCents !== undefined &&
    config.processingFeeCents !== undefined
  )
}

/**
 * The terms that saving this amount would agree to. Someone whose refills are
 * on without a fee keeps them until they choose a different amount.
 */
export function autoTopUpTerms(
  config: AutoTopUp | undefined,
  amountCents: number | null
): AutoTopUpTerms {
  if (!config || !autoTopUpSupportsFee(config)) return FEE_FREE_TERMS
  if (
    config.enabled &&
    !config.processingFeeAccepted &&
    amountCents === config.amountCents &&
    amountCents >= FEE_FREE_MINIMUM_CENTS
  )
    return FEE_FREE_TERMS
  const minimumCents = config.minimumAmountCents!
  return {
    minimumCents,
    feeCents: !validAutoTopUpAmount(amountCents, minimumCents)
      ? 0
      : amountCents === config.amountCents
        ? config.processingFeeCents!
        : estimateCreditProcessingFeeCents(amountCents / 100),
    acceptFee: true,
  }
}

/** Refills are whole dollars, so the fee is exact. */
export function validAutoTopUpAmount(
  amountCents: number | null,
  minimumCents = FEE_FREE_MINIMUM_CENTS
): amountCents is number {
  return (
    amountCents !== null &&
    amountCents >= minimumCents &&
    amountCents <= MAXIMUM_AMOUNT_CENTS &&
    amountCents % 100 === 0
  )
}

export function validAutoTopUpLimits(
  amountCents: number | null,
  thresholdCents: number | null,
  monthlyBudgetCents: number | null,
  terms: AutoTopUpTerms = FEE_FREE_TERMS
): boolean {
  return (
    validAutoTopUpAmount(amountCents, terms.minimumCents) &&
    thresholdCents !== null &&
    thresholdCents >= 0 &&
    thresholdCents <= amountCents &&
    monthlyBudgetCents !== null &&
    monthlyBudgetCents >= amountCents + terms.feeCents &&
    monthlyBudgetCents <= 1_000_000
  )
}
