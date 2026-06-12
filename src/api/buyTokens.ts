import { getToken } from "@/api/auth"
import { routes } from "@/firebaseConfig"

/**
 * Default one-time token (credit) top-up amount in USD. The Stripe Checkout
 * session enables adjustable quantity, so the user can still bump the amount up
 * on Stripe's page — this is just the starting point.
 */
export const DEFAULT_TOKEN_TOPUP_USD = 10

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
 */
export async function startTokenCheckout(
  usd: number = DEFAULT_TOKEN_TOPUP_USD
): Promise<void> {
  const result = await getToken()
  if (result.err || !result.ok) {
    throw result.err ?? new Error("You must be signed in to buy tokens")
  }
  const { token, userID, email } = result.ok

  const baseURL = `${window.location.origin}${window.location.pathname}`
  const fields: Record<string, string> = {
    authorization: `Bearer ${token}`,
    user_id: userID,
    product_type: "ditto_tokens",
    usd: String(usd),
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
}
