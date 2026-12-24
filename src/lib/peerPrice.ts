import { z } from "zod"

/**
 * Prices in the agent economy (DITTO-2182, DITTO-2183). Every amount is an
 * integer number of credits, and 1,000,000,000 credits are one dollar. The
 * backend sends each price with its own dollar text and label, so the app
 * shows those as sent; the helpers below are for amounts the person is still
 * typing, before the backend has priced them.
 */

export const CREDITS_PER_USD = 1_000_000_000

/** The price object the backend sends wherever a fee appears. */
export const PeerPriceSchema = z.object({
  fee_credits: z.number().int().nonnegative(),
  /** Dollars with micro precision, e.g. "$0.000001". */
  fee_usd: z.string(),
  /** "1,000,000 credits (≈ $0.001)", or "Free" when the fee is 0. */
  fee_label: z.string(),
})
export type PeerPrice = z.infer<typeof PeerPriceSchema>

/** A whole number of credits with grouping: 1000000 → "1,000,000". */
export function formatCredits(credits: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
    credits
  )
}

/**
 * Credits as dollars, keeping micro-dollar precision so small fees stay
 * visible: 1,000,000 → "$0.001", 1,000 → "$0.000001", 2,500,000,000 →
 * "$2.50". A non-zero amount under a micro-dollar reads "<$0.000001".
 */
export function formatCreditsUSD(credits: number): string {
  if (credits === 0) return "$0.00"
  const usd = Math.abs(credits) / CREDITS_PER_USD
  const sign = credits < 0 ? "-" : ""
  if (usd < 0.000001) return `${sign}<$0.000001`
  const text = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(usd)
  return `${sign}${text}`
}

/**
 * Parse a fee the person typed in credits. Accepts digits with optional
 * grouping commas, spaces or underscores; refuses anything that is not a
 * whole, non-negative number of credits or is above `max` (a `max` of 0
 * means the backend sent no limit, which it then enforces itself).
 */
export function parseCreditsInput(
  text: string,
  max: number
): { ok: true; credits: number } | { ok: false; reason: "invalid" | "max" } {
  const value = text.trim()
  // A misplaced decimal comma must never silently multiply a fee.
  if (!/^(?:\d+|\d{1,3}(?:[, _]\d{3})+)$/.test(value))
    return { ok: false, reason: "invalid" }
  const cleaned = value.replace(/[, _]/g, "")
  const credits = Number(cleaned)
  // Past the safe-integer range is over any limit there is, and with no limit
  // it is simply not a number of credits this page can send.
  if (!Number.isSafeInteger(credits))
    return { ok: false, reason: max > 0 ? "max" : "invalid" }
  if (max > 0 && credits > max) return { ok: false, reason: "max" }
  return { ok: true, credits }
}
