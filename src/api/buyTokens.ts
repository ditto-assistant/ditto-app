import { isNativePlatform } from "@/lib/platform"
import { shareableAppOrigin } from "@/lib/spaceLink"
import { z } from "zod"
import { HttpsUrlSchema } from "@/api/httpsUrl"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Minimum and maximum one-time token (credit) top-up amounts in whole USD,
 * matching backend minimumTokenCheckoutUSD and maximumCreditTopUpUSD.
 */
export const MIN_TOKEN_TOPUP_USD = 5
export const MAX_TOKEN_TOPUP_USD = 999_999
export const DEFAULT_TOKEN_TOPUP_USD = MIN_TOKEN_TOPUP_USD

export function normalizeTokenTopUpUsd(usd: number): number {
  if (!Number.isFinite(usd) || !Number.isInteger(usd)) {
    throw new Error(
      `Enter a whole-dollar amount of at least $${MIN_TOKEN_TOPUP_USD}.`
    )
  }
  if (usd < MIN_TOKEN_TOPUP_USD) {
    throw new Error(
      `Enter a whole-dollar amount of at least $${MIN_TOKEN_TOPUP_USD}.`
    )
  }
  if (usd > MAX_TOKEN_TOPUP_USD) {
    throw new Error(
      `Enter a whole-dollar amount of at most $${MAX_TOKEN_TOPUP_USD.toLocaleString("en-US")}.`
    )
  }
  return usd
}

export function estimateTokenTopUpTokens(usd: number): number {
  return normalizeTokenTopUpUsd(usd) * 1_000_000_000
}

/**
 * Stripe payment processing fee charged on one-time web credit checkouts
 * (2.9% + $0.30 card fee plus $0.50 Stripe Automatic Tax fee, grossed up so
 * face-value credit purchases match backend CreditCheckoutProcessingFeeCents).
 */
export function estimateCreditProcessingFeeCents(usd: number): number {
  const normalizedUsd = normalizeTokenTopUpUsd(usd)
  const creditCents = normalizedUsd * 100
  const numerator = creditCents + 80
  const totalCents =
    Math.floor(numerator / 971) * 1000 +
    Math.floor(((numerator % 971) * 1000 + 970) / 971)
  return totalCents - creditCents
}

export function estimateCreditCheckoutTotalCents(usd: number): number {
  const normalizedUsd = normalizeTokenTopUpUsd(usd)
  return normalizedUsd * 100 + estimateCreditProcessingFeeCents(normalizedUsd)
}

/** Web funding is quoted by the backend; native products retain RevenueCat. */
export async function startTokenCheckout(
  usd: number = DEFAULT_TOKEN_TOPUP_USD,
  companyId?: string
): Promise<boolean> {
  if (isNativePlatform())
    throw new Error("Use native credit funding on this platform.")
  if (import.meta.env.VITE_SIMULATOR) {
    const { showDemoHandoff } = await import("@/simulator/demoHandoff")
    showDemoHandoff()
    return false
  }
  const normalizedUsd = normalizeTokenTopUpUsd(usd)
  const result = await fetchDittoAPIOrThrow(
    companyId
      ? `/api/v5/companies/${encodeURIComponent(companyId)}/billing/credit-checkout`
      : (userId: string) =>
          `/api/v5/users/${encodeURIComponent(userId)}/billing/credit-checkout`,
    z.object({ url: HttpsUrlSchema }),
    {
      method: "POST",
      body: {
        amountCents: normalizedUsd * 100,
        returnUrl: `${shareableAppOrigin()}/settings/usage?tokenSuccess=true`,
      },
    }
  )
  const checkoutUrl = new URL(result.url)
  if (checkoutUrl.protocol !== "https:")
    throw new Error("The checkout URL is unavailable")
  window.location.assign(checkoutUrl.href)
  return true
}

/** Saving billing details does not opt the customer into automatic payments. */
export function setupCreditFunding(companyId?: string) {
  if (isNativePlatform())
    throw new Error("Use native credit funding on this platform.")
  const url = companyId
    ? `/api/v5/companies/${encodeURIComponent(companyId)}/billing/funding/setup`
    : (userId: string) =>
        `/api/v5/users/${encodeURIComponent(userId)}/billing/funding/setup`
  return fetchDittoAPIOrThrow(url, z.object({ url: HttpsUrlSchema }), {
    method: "POST",
    body: { returnUrl: `${shareableAppOrigin()}/settings/usage` },
  }).then((result) => {
    if (new URL(result.url).protocol !== "https:")
      throw new Error("The funding setup URL is unavailable")
    return result
  })
}
