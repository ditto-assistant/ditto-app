export const GOOGLE_OAUTH_CALLBACK_MESSAGE_TYPE = "google-oauth-callback"
export const GOOGLE_WEB_CALLBACK_PATH = "/google/callback"
export const GOOGLE_NATIVE_HTTPS_CALLBACK_ORIGIN =
  "https://assistant.heyditto.ai"
export const GOOGLE_NATIVE_HTTPS_CALLBACK_URL = `${GOOGLE_NATIVE_HTTPS_CALLBACK_ORIGIN}${GOOGLE_WEB_CALLBACK_PATH}`
export const GOOGLE_NATIVE_CALLBACK_SCHEME = "ai.omniaura.ditto"
export const GOOGLE_NATIVE_CALLBACK_HOST = "google"
export const GOOGLE_NATIVE_CALLBACK_PATH = "/callback"
export const GOOGLE_WORKSPACE_CONNECT_SCOPES = [
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/spreadsheets",
]
const GOOGLE_NATIVE_PENDING_FLOW_STORAGE_KEY =
  "ditto.googleOAuth.pendingNativeFlow"
const GOOGLE_NATIVE_PENDING_FLOW_MAX_AGE_MS = 10 * 60 * 1000

export type GoogleOAuthCallbackParams = {
  code: string | null
  state: string | null
  error: string | null
}

export type GoogleNativeOAuthPendingFlow = {
  userId: string
  redirectUri: string
  createdAt: number
}

export function getGoogleRedirectUri(isNative: boolean, origin: string) {
  return isNative
    ? GOOGLE_NATIVE_HTTPS_CALLBACK_URL
    : `${origin}${GOOGLE_WEB_CALLBACK_PATH}`
}

export function parseGoogleOAuthCallbackURL(
  rawURL: string
): GoogleOAuthCallbackParams | null {
  try {
    const url = new URL(rawURL)
    const isHostedCallback =
      url.protocol === "https:" &&
      url.origin === GOOGLE_NATIVE_HTTPS_CALLBACK_ORIGIN &&
      url.pathname === GOOGLE_WEB_CALLBACK_PATH
    const isNativeSchemeCallback =
      url.protocol === `${GOOGLE_NATIVE_CALLBACK_SCHEME}:` &&
      url.hostname === GOOGLE_NATIVE_CALLBACK_HOST &&
      url.pathname === GOOGLE_NATIVE_CALLBACK_PATH

    if (!isHostedCallback && !isNativeSchemeCallback) return null

    return {
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      error: url.searchParams.get("error"),
    }
  } catch {
    return null
  }
}

export function parseGoogleOAuthCallbackSearch(
  search: string
): GoogleOAuthCallbackParams {
  const params = new URLSearchParams(search)
  return {
    code: params.get("code"),
    state: params.get("state"),
    error: params.get("error"),
  }
}

export function createGoogleNativeCallbackURL(search: string) {
  if (!search) {
    return `${GOOGLE_NATIVE_CALLBACK_SCHEME}://${GOOGLE_NATIVE_CALLBACK_HOST}${GOOGLE_NATIVE_CALLBACK_PATH}`
  }
  const query = search.startsWith("?") ? search : `?${search}`
  return `${GOOGLE_NATIVE_CALLBACK_SCHEME}://${GOOGLE_NATIVE_CALLBACK_HOST}${GOOGLE_NATIVE_CALLBACK_PATH}${query}`
}

function isBrowserStorageAvailable() {
  return typeof window !== "undefined" && "localStorage" in window
}

export function saveGoogleNativeOAuthPendingFlow(
  flow: GoogleNativeOAuthPendingFlow
) {
  if (!isBrowserStorageAvailable()) return
  try {
    window.localStorage.setItem(
      GOOGLE_NATIVE_PENDING_FLOW_STORAGE_KEY,
      JSON.stringify(flow)
    )
  } catch {
    // Best-effort fallback. The initiating hook still has enough context while
    // it stays mounted, but the callback route cannot recover after navigation.
  }
}

export function getGoogleNativeOAuthPendingFlow(
  now = Date.now()
): GoogleNativeOAuthPendingFlow | null {
  if (!isBrowserStorageAvailable()) return null

  try {
    const raw = window.localStorage.getItem(
      GOOGLE_NATIVE_PENDING_FLOW_STORAGE_KEY
    )
    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<GoogleNativeOAuthPendingFlow>
    if (
      typeof parsed.userId !== "string" ||
      typeof parsed.redirectUri !== "string" ||
      typeof parsed.createdAt !== "number"
    ) {
      clearGoogleNativeOAuthPendingFlow()
      return null
    }

    if (now - parsed.createdAt > GOOGLE_NATIVE_PENDING_FLOW_MAX_AGE_MS) {
      clearGoogleNativeOAuthPendingFlow()
      return null
    }

    return {
      userId: parsed.userId,
      redirectUri: parsed.redirectUri,
      createdAt: parsed.createdAt,
    }
  } catch {
    clearGoogleNativeOAuthPendingFlow()
    return null
  }
}

export function consumeGoogleNativeOAuthPendingFlow(
  now = Date.now()
): GoogleNativeOAuthPendingFlow | null {
  const flow = getGoogleNativeOAuthPendingFlow(now)
  if (flow) {
    clearGoogleNativeOAuthPendingFlow()
  }
  return flow
}

export function clearGoogleNativeOAuthPendingFlow() {
  if (!isBrowserStorageAvailable()) return
  try {
    window.localStorage.removeItem(GOOGLE_NATIVE_PENDING_FLOW_STORAGE_KEY)
  } catch {
    // Ignore storage failures; there is no recoverable local action.
  }
}
