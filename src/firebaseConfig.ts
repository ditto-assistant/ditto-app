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

function getFirebaseAuthDomain() {
  if (typeof window === "undefined") {
    return import.meta.env.VITE_FIREBASE_AUTH_DOMAIN
  }

  const isStandalonePwa =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    ("standalone" in window.navigator &&
      (window.navigator as Navigator & { standalone?: boolean }).standalone)

  // Mobile PWA redirect sign-in must keep Firebase's auth helper on the app's
  // origin so Safari and Chromium do not treat its storage as third-party.
  // assistant.heyditto.ai is a Firebase Hosting custom domain for this project.
  if (
    isStandalonePwa &&
    window.location.hostname === "assistant.heyditto.ai"
  ) {
    return window.location.hostname
  }

  return import.meta.env.VITE_FIREBASE_AUTH_DOMAIN
}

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
//   This creates .env.development.local with a localhost-only API key
//
// For Production Builds:
//   GitHub Actions uses repository secrets (VITE_FIREBASE_*)
//   The production API key is restricted to heyditto.ai domains only
//
// Security Note:
//   - Development key: Only works on localhost (http://localhost:* and http://127.0.0.1:*)
//   - Production key: Only works on *.heyditto.ai and Firebase hosting domains
//   - Both keys are protected by Firebase Security Rules on the backend

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: getFirebaseAuthDomain(),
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
