import { getAPIBaseURL } from "@/lib/apiBase"

const MODE = import.meta.env.MODE

export {
  DEV_API_BASE_LOCAL_STORAGE_KEY,
  DEV_API_BASE_OPTIONS,
  DEV_API_BASE_QUERY_PARAMS,
  STAGING_API_BASE_OPTIONS,
  clearConfiguredDevAPIBaseURL,
  getAPIBaseURL,
  getConfiguredDevAPIBaseURL,
  getDefaultAPIBaseURL,
  getDevAPIBaseOptionByURL,
  getShareBaseURL,
  isDevAPIBaseSelectionEnabled,
  normalizeDevAPIBaseURL,
  readDevAPIBaseURLFromSearch,
  resolveShareURL,
  setConfiguredDevAPIBaseURL,
} from "@/lib/apiBase"

export const BASE_URL = getAPIBaseURL()

/**
 * Legacy routes object - Only keep routes that REQUIRE full URLs.
 *
 * These are used for:
 * - HTML form `action` attributes (Stripe checkout/portal forms)
 * - External libraries like fetchEventSource that don't use our fetch utilities
 *
 * For API calls using fetchWithDittoHeaders, fetchDittoAPI, or useDittoQuery,
 * use RELATIVE paths instead (e.g., `/api/v2/users/${userId}`).
 * These utilities automatically prepend BASE_URL.
 */
export const routes = {
  // Stripe forms - require full URLs for HTML form action attribute
  get checkoutSession() {
    return getAPIBaseURL() + "/v1/stripe/checkout-session"
  },
  get createPortalSession() {
    return getAPIBaseURL() + "/v1/stripe/portal-session"
  },

  // SSE streaming endpoint - used with fetchEventSource which needs full URL
  get promptV2() {
    return getAPIBaseURL() + "/api/v2/prompt"
  },
}

// Firebase Configuration
// =======================
// This configuration is loaded from environment variables to keep credentials secure.
//
// For Local Development:
//   Run `just dev-setup` to automatically pull the Firebase config from gcloud
//   This pulls the dedicated local-QA config from Secret Manager for both
//   development and staging dev-server modes. See docs/local-qa.md.
//
// For Production Builds:
//   GitHub Actions uses repository secrets (VITE_FIREBASE_*)
//   Hosted builds use the existing production browser key and its API policy.
//
// Security Note:
//   - Local QA key: concrete localhost ports plus the Firebase OAuth helper
//   - Legacy development key: concrete localhost ports only
//   - Key restrictions identify permitted API usage; Firebase Auth and the
//     application's authorization rules protect user data.

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  webSocketURL: import.meta.env.VITE_WEBSOCKET_URL,
}

// Validate configuration at startup (skip in simulator mode)
if (
  MODE !== "simulator" &&
  (!firebaseConfig.apiKey ||
    !firebaseConfig.authDomain ||
    !firebaseConfig.projectId)
) {
  console.error(
    "❌ Firebase configuration is incomplete. Did you run `just dev-setup`?"
  )
}
