import { getToken } from "@/api/auth"
import { routes } from "@/firebaseConfig"

/**
 * Minimum one-time token (credit) top-up amount in whole USD.
 */
export const MIN_TOKEN_TOPUP_USD = 5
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
  return usd
}

export function estimateTokenTopUpTokens(usd: number): number {
  switch (normalizeTokenTopUpUsd(usd)) {
    case 10:
      return 11_000_000_000
    case 25:
      return 30_000_000_000
    case 50:
      return 65_000_000_000
    case 75:
      return 100_000_000_000
    case 100:
      return 150_000_000_000
    default:
      return usd * 1_000_000_000
  }
}

/**
 * Starts a Stripe Checkout session for a one-time token (credit) purchase.
 *
 * The legacy `/v1/stripe/checkout-session` endpoint responds with a 303 redirect
 * to Stripe, so we submit a real HTML form (rather than fetch) to let the browser
 * follow the redirect. Authentication is carried in the `authorization` form
 * field, matching the original Stripe checkout forms.
 *
 * Web only — native (Capacitor) builds must hand billing off to the external
 * browser and must not surface in-app Stripe checkout.
 *
 * Resolves true once the browser is leaving for Stripe. Simulator builds never
 * post the form (the demo's CSP blocks it); they open the demo handoff and
 * resolve false so the caller can clear its busy state.
 */
export async function startTokenCheckout(
  usd: number = DEFAULT_TOKEN_TOPUP_USD
): Promise<boolean> {
  const normalizedUsd = normalizeTokenTopUpUsd(usd)
  if (import.meta.env.VITE_SIMULATOR) {
    const { showDemoHandoff } = await import("@/simulator/demoHandoff")
    showDemoHandoff()
    return false
  }
  const result = await getToken()
  if (result.err || !result.ok) {
    throw result.err ?? new Error("You must be signed in to buy credits")
  }
  const { token, userID, email } = result.ok

  const baseURL = `${window.location.origin}${window.location.pathname}`
  const fields: Record<string, string> = {
    authorization: `Bearer ${token}`,
    user_id: userID,
    product_type: "ditto_tokens",
    usd: String(normalizedUsd),
    success_url: `${baseURL}?tokenSuccess=true`,
    cancel_url: baseURL,
  }
  if (email) fields.email = email

  const form = document.createElement("form")
  form.method = "POST"
  form.action = routes.checkoutSession
  form.style.display = "none"

  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement("input")
    input.type = "hidden"
    input.name = name
    input.value = value
    form.appendChild(input)
  }

  document.body.appendChild(form)
  form.submit()
  return true
}
