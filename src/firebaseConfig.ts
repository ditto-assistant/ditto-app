const MODE = import.meta.env.MODE

function getBaseURL(dittoEnv: string) {
  switch (dittoEnv) {
    case "development":
      return "http://localhost:3400"
    case "production":
      return "https://api.heyditto.ai"
    case "staging":
      return "https://staging-api.heyditto.ai"
    default:
      return "https://api.heyditto.ai"
  }
}

export const BASE_URL = getBaseURL(MODE)

/**
 * Returns the canonical app origin for OAuth redirect URIs.
 * Google Cloud Console only allows pre-registered redirect URIs,
 * so preview/PR deploy URLs won't work. We always redirect through
 * the canonical origin for the current environment.
 */
export function getOAuthRedirectOrigin(): string {
  switch (MODE) {
    case "development":
      return "http://localhost:5173"
    case "staging":
      return "https://ditto-app-dev.web.app"
    case "production":
      return "https://assistant.heyditto.ai"
    default:
      return "https://assistant.heyditto.ai"
  }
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
  checkoutSession: BASE_URL + "/v1/stripe/checkout-session",
  createPortalSession: BASE_URL + "/v1/stripe/portal-session",

  // SSE streaming endpoint - used with fetchEventSource which needs full URL
  promptV2: BASE_URL + "/api/v2/prompt",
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
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
  webSocketURL: import.meta.env.VITE_WEBSOCKET_URL,
}

// Validate configuration at startup
if (
  !firebaseConfig.apiKey ||
  !firebaseConfig.authDomain ||
  !firebaseConfig.projectId
) {
  console.error(
    "❌ Firebase configuration is incomplete. Did you run `just dev-setup`?"
  )
}
