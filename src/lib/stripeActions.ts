import { getToken } from "@/api/auth"
import { routes } from "@/firebaseConfig"
import { isNativePlatform } from "@/lib/platform"

/**
 * Build a hidden form, append inputs, submit, and remove it.
 * Used to POST to Stripe endpoints that respond with 303 redirects.
 */
function submitHiddenForm(
  action: string,
  fields: Record<string, string | undefined>
) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = action
  form.style.display = "none"
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue
    const input = document.createElement("input")
    input.type = "hidden"
    input.name = name
    input.value = value
    form.appendChild(input)
  }
  document.body.appendChild(form)
  form.submit()
  // Cleanup in a microtask; navigation is in-flight already.
  setTimeout(() => form.remove(), 0)
}

export interface OpenStripeCheckoutOptions {
  /** Preset top-up USD amount. Defaults to 10. */
  usd?: number
  /** Success URL for Stripe redirect. Defaults to `/?tokenSuccess=true`. */
  successURL?: string
  /** Cancel URL for Stripe redirect. Defaults to the current origin. */
  cancelURL?: string
}

/**
 * Programmatically open Stripe Checkout for a credit top-up.
 *
 * Returns false on native platforms (Stripe web-only) or when auth isn't
 * ready; callers can fall back to messaging the user to switch to the web app.
 */
export async function openStripeCheckout(
  options: OpenStripeCheckoutOptions = {}
): Promise<boolean> {
  if (isNativePlatform()) return false

  const tok = await getToken()
  if (tok.err || !tok.ok) return false

  const usd = options.usd ?? 10
  const successURL =
    options.successURL ?? `${window.location.origin}/?tokenSuccess=true`
  const cancelURL = options.cancelURL ?? window.location.origin

  submitHiddenForm(routes.checkoutSession, {
    product_type: "ditto_tokens",
    user_id: tok.ok.userID,
    email: tok.ok.email ?? "",
    success_url: successURL,
    cancel_url: cancelURL,
    usd: String(usd),
    authorization: `Bearer ${tok.ok.token}`,
  })
  return true
}

export interface OpenStripePortalOptions {
  /** Optional Stripe customer ID, needed to route the portal session. */
  stripeCustomerID?: string
  /** Base URL to return to after the portal session ends. */
  baseURL?: string
}

/**
 * Programmatically open the Stripe billing portal.
 *
 * Returns false on native platforms or when auth isn't ready.
 */
export async function openStripePortal(
  options: OpenStripePortalOptions = {}
): Promise<boolean> {
  if (isNativePlatform()) return false

  const tok = await getToken()
  if (tok.err || !tok.ok) return false

  submitHiddenForm(routes.createPortalSession, {
    stripe_customer_id: options.stripeCustomerID ?? "",
    base_url: options.baseURL ?? window.location.origin,
    user_id: tok.ok.userID,
    authorization: `Bearer ${tok.ok.token}`,
  })
  return true
}
