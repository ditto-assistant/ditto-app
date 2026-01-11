const MODE = import.meta.env.MODE
// const MODE = "staging"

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

export const routes = {
  // v1 API
  checkoutSession: BASE_URL + "/v1/stripe/checkout-session",
  createPortalSession: BASE_URL + "/v1/stripe/portal-session",

  // v2 API
  promptStatus: (userID: string) =>
    BASE_URL + `/api/v2/users/${userID}/prompt/status`,
  promptStop: (userID: string) =>
    BASE_URL + `/api/v2/users/${userID}/prompt/stop`,
  promptV2: BASE_URL + "/api/v2/prompt",

  // v3 API
  whatsNewPreferences: (userID: string) =>
    BASE_URL + `/api/v3/users/${userID}/app-preferences/whats-new`,

  // v4 API - Knowledge Graph
  kgPairsSearch: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/pairs/search`,
  kgSubjectPairs: (userId: string, subjectId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/${subjectId}/pairs`,
  kgSubjectPairsRecent: (userId: string, subjectId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/${subjectId}/pairs/recent`,
  kgSubjectsSearch: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/search`,
  kgTopSubjects: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/top`,
  kgTopSubjectsWithPairs: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/top-with-pairs`,

  // v4 API - Memory Management
  kgDeleteMemoryPair: (userId: string, pairId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/pairs/${pairId}`,
  kgRenameSubject: (userId: string, subjectId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/${subjectId}`,
  kgUpdateSubjectDescription: (userId: string, subjectId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/kg/subjects/${subjectId}/description`,

  // v4 API - Pairs
  pairDetails: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/pairs/details`,
  pairSubjects: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/pairs/subjects`,

  // v4 API - Personality
  personalityAssessmentStart: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/personality/assessment`,
  personalityAssessments: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/personality/assessments`,
  personalityJobStatus: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/personality/job-status`,
  personalityRateLimit: (userId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/personality/rate-limit`,

  // v4 API - Sync
  kgSyncUser: (userId: string) => `${BASE_URL}/api/v4/users/${userId}/sync`,
  kgSyncStatus: (userId: string, messageId: string) =>
    `${BASE_URL}/api/v4/users/${userId}/sync/status/${messageId}`,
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
