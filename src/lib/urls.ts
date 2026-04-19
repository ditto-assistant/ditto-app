/**
 * External URL constants for navigating native app users to the web app,
 * where they can access features that are blocked on native platforms
 * (like Stripe payments and subscription management).
 */

/**
 * Public marketing / landing page URL.
 */
export const DITTO_WEB_URL = "https://heyditto.ai"

/**
 * Deep link into the hosted web app that logs the user in, then opens the
 * Settings modal on the Account tab (where subscription management and token
 * purchases live). The redirect query param is URL-encoded so it survives the
 * login hop.
 *
 * Decoded redirect: `/?openModal=settings&openTab=account`
 */
export const DITTO_SUBSCRIBE_URL =
  "https://assistant.heyditto.ai/login?redirect=%2F%3FopenModal%3Dsettings%26openTab%3Daccount"
