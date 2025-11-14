const MODE = import.meta.env.MODE
// const MODE = "staging"

function getBaseURL(dittoEnv: string) {
  switch (dittoEnv) {
    case "development":
      return "http://localhost:3400"
    case "production":
      return "https://backend-22790208601.us-central1.run.app"
    case "staging":
      return "https://staging-backend-22790208601.us-central1.run.app"
    default:
      return "https://backend-22790208601.us-central1.run.app"
  }
}

const getPGVectorAPIURL = (dittoEnv: string) => {
  return "https://agentic-pipelines-22790208601.us-central1.run.app"
  switch (dittoEnv) {
    case "development":
      return "http://localhost:8080"
    case "staging":
      return "https://agentic-pipelines-22790208601.us-central1.run.app"
    // return "http://localhost:8080"
    case "production":
    default:
      return "https://agentic-pipelines-prod-22790208601.us-central1.run.app"
  }
}

export const BASE_URL = getBaseURL(MODE)
const PG_VECTOR_API_URL = getPGVectorAPIURL(MODE)

export const routes = {
  // v1 API
  prompt: BASE_URL + "/v1/prompt",
  embed: BASE_URL + "/v1/embed",
  search: BASE_URL + "/v1/google-search",
  imageGeneration: BASE_URL + "/v1/generate-image",
  searchExamples: BASE_URL + "/v1/search-examples",
  createPrompt: BASE_URL + "/v1/create-prompt",
  saveResponse: BASE_URL + "/v1/save-response",
  balance: (
    userID: string,
    email: string,
    version: string,
    deviceID: string
  ) => {
    const url = new URL(`${BASE_URL}/v1/balance`)
    url.searchParams.append("userID", userID)
    url.searchParams.append("email", email ?? "")
    url.searchParams.append("version", version)
    url.searchParams.append("deviceID", deviceID)
    return url.toString()
  },
  checkoutSession: BASE_URL + "/v1/stripe/checkout-session",
  presignURL: BASE_URL + "/v1/presign-url",
  createUploadURL: BASE_URL + "/v1/create-upload-url",
  createPortalSession: BASE_URL + "/v1/stripe/portal-session",
  // v2 API
  memories: BASE_URL + "/api/v2/get-memories",
  promptV2: BASE_URL + "/api/v2/prompt",
  promptStop: (userID: string) =>
    BASE_URL + `/api/v2/users/${userID}/prompt/stop`,
  promptStatus: (userID: string) =>
    BASE_URL + `/api/v2/users/${userID}/prompt/status`,
  pgVectorAPIURL: PG_VECTOR_API_URL,
  // Knowledge Graph Endpoints
  kgSubjectsSearch: PG_VECTOR_API_URL + "/kg/subjects/search",
  kgPairsSearch: PG_VECTOR_API_URL + "/kg/pairs/search",
  kgSubjectPairs: PG_VECTOR_API_URL + "/kg/subjects/pairs",
  kgSubjectPairsRecent: PG_VECTOR_API_URL + "/kg/subjects/pairs/recent",
  kgTopSubjects: PG_VECTOR_API_URL + "/kg/subjects/top",
  kgTopSubjectsWithPairs:
    PG_VECTOR_API_URL + "/kg/subjects/top-with-recent-pairs",
  // Memory Management Endpoints
  kgDeleteMemoryPair: (pairId: string) =>
    PG_VECTOR_API_URL + `/memory/pairs/${pairId}/delete`,
  kgRenameSubject: (subjectId: string) =>
    PG_VECTOR_API_URL + `/kg/subjects/${subjectId}/rename`,
  // Sync Endpoints
  kgSyncUser: PG_VECTOR_API_URL + "/sync-user",
  syncStatus: PG_VECTOR_API_URL + "/sync-status",
  // Personality Assessment Endpoints
  personalityAssessments: PG_VECTOR_API_URL + "/personality/assessments",
  personalityAssessmentStart: PG_VECTOR_API_URL + "/personality-assessment",
  personalityLastSync: PG_VECTOR_API_URL + "/personality/last-sync",
  pairSubjects: PG_VECTOR_API_URL + "/pairs/subjects",
  pairDetails: PG_VECTOR_API_URL + "/pairs/details",
  // Personality Sync Status (v3 API)
  personalitySyncStatus: (userID: string) =>
    BASE_URL + `/api/v3/users/${userID}/personality-sync-status`,
  // App Preferences (v3 API)
  whatsNewPreferences: (userID: string) =>
    BASE_URL + `/api/v3/users/${userID}/app-preferences/whats-new`,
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
