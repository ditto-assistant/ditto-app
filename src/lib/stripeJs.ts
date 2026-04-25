import { loadStripe, Stripe } from "@stripe/stripe-js"

/**
 * Lazily load Stripe.js with the publishable key from VITE_STRIPE_PUBLISHABLE_KEY.
 *
 * Returns the same Stripe instance on subsequent calls (loadStripe is itself
 * memoised, but we cache the resolved promise locally so consumers can
 * `await getStripe()` without re-reading the env var).
 *
 * Throws when `VITE_STRIPE_PUBLISHABLE_KEY` is missing — surface that as a
 * user-friendly error in the UI rather than crashing the page.
 */
let stripePromise: Promise<Stripe | null> | null = null

export function getStripe(): Promise<Stripe | null> {
  if (stripePromise) return stripePromise
  const key = import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY
  if (!key) {
    return Promise.reject(
      new Error(
        "Missing VITE_STRIPE_PUBLISHABLE_KEY. Set it in .env.local to enable billing."
      )
    )
  }
  stripePromise = loadStripe(key)
  return stripePromise
}

/** Format a USD cents value as "$X.XX". */
export function formatCentsAsUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100)
}

/** Convert a USD-string ("12.34") into integer cents. */
export function parseUsdToCents(input: string): number | null {
  const trimmed = input.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return null
  return Math.round(num * 100)
}
