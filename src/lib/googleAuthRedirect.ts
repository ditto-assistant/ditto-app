import { getApps, initializeApp } from "firebase/app"
import type { Auth, AuthProvider, OAuthCredential, User } from "firebase/auth"
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithRedirect,
} from "firebase/auth"
import { firebaseConfig } from "@/firebaseConfig"
import { setPendingRedirect } from "@/lib/pendingRedirect"

const GOOGLE_REDIRECT_APP_NAME = "ditto-google-web-redirect"
const GOOGLE_REDIRECT_STORAGE_KEY = "ditto.auth.googleRedirect.v1"
const GOOGLE_REDIRECT_MAX_AGE_MS = 10 * 60 * 1000
const GOOGLE_POPUP_REDIRECT_FALLBACK_CODES = new Set([
  "auth/cancelled-popup-request",
  "auth/operation-not-supported-in-this-environment",
  "auth/popup-blocked",
])

const GOOGLE_REDIRECT_HOSTS = new Set(
  (import.meta.env.VITE_GOOGLE_REDIRECT_HOSTS ?? "")
    .split(",")
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean)
)

type PendingGoogleRedirect = {
  startedAt: number
}

function currentHostname(): string {
  return typeof window === "undefined" ? "" : window.location.hostname
}

function readPendingGoogleRedirect(): PendingGoogleRedirect | null {
  if (typeof window === "undefined") return null

  try {
    const raw = window.sessionStorage.getItem(GOOGLE_REDIRECT_STORAGE_KEY)
    if (!raw) return null

    const value = JSON.parse(raw) as Partial<PendingGoogleRedirect>
    if (
      typeof value.startedAt !== "number" ||
      Date.now() - value.startedAt > GOOGLE_REDIRECT_MAX_AGE_MS
    ) {
      window.sessionStorage.removeItem(GOOGLE_REDIRECT_STORAGE_KEY)
      return null
    }

    return { startedAt: value.startedAt }
  } catch {
    return null
  }
}

function markPendingGoogleRedirect(): void {
  try {
    window.sessionStorage.setItem(
      GOOGLE_REDIRECT_STORAGE_KEY,
      JSON.stringify({ startedAt: Date.now() } satisfies PendingGoogleRedirect)
    )
  } catch {
    // Firebase will surface a storage-specific error if this browser cannot
    // persist the redirect transaction either.
  }
}

export function clearPendingGoogleRedirect(): void {
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.removeItem(GOOGLE_REDIRECT_STORAGE_KEY)
  } catch {
    // Nothing to clear.
  }
}

export function hasPendingGoogleRedirect(): boolean {
  return readPendingGoogleRedirect() !== null
}

export function shouldFallbackGooglePopupToRedirect(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false
  const code = (error as { code?: unknown }).code
  return (
    typeof code === "string" && GOOGLE_POPUP_REDIRECT_FALLBACK_CODES.has(code)
  )
}

/**
 * Redirect auth must use a same-origin Firebase Hosting helper on Safari 16.1+
 * and other browsers that partition third-party storage. Keep the allowlist
 * narrow: an arbitrary host serving a copied bundle must not become an OAuth
 * callback domain merely because it can execute this code.
 */
export function supportsGoogleRedirectHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase()
  return normalized.length > 0 && GOOGLE_REDIRECT_HOSTS.has(normalized)
}

function getGoogleRedirectAuth(hostname = currentHostname()): Auth {
  if (!supportsGoogleRedirectHostname(hostname)) {
    throw new Error(
      "Google redirect sign-in is not available on this Ditto host. Open this page in Safari or Chrome and try again."
    )
  }

  const existing = getApps().find(
    (app) => app.name === GOOGLE_REDIRECT_APP_NAME
  )
  const redirectApp =
    existing ??
    initializeApp(
      {
        ...firebaseConfig,
        authDomain: hostname,
      },
      GOOGLE_REDIRECT_APP_NAME
    )

  return getAuth(redirectApp)
}

/**
 * Starts a Google-only full-page redirect through a secondary Firebase app.
 *
 * The main Firebase app keeps its configured firebaseapp.com authDomain so the
 * existing popup callbacks for Apple, GitHub, and X remain unchanged. The
 * secondary app uses this Firebase Hosting origin, which lets Safari recover
 * redirect state without third-party storage.
 */
export async function beginGoogleRedirectSignIn(
  provider: AuthProvider,
  returnTo: string,
  hostname = currentHostname()
): Promise<void> {
  // Reject an unsupported host before remembering where to return.
  getGoogleRedirectAuth(hostname)
  setPendingRedirect(returnTo)
  await startGoogleRedirect(provider, hostname)
}

/**
 * Starts the secondary-app Google redirect without choosing where the main
 * app goes afterwards. The desktop handoff page uses this directly because it
 * never signs this browser into Ditto.
 */
export async function startGoogleRedirect(
  provider: AuthProvider,
  hostname = currentHostname()
): Promise<void> {
  const redirectAuth = getGoogleRedirectAuth(hostname)
  markPendingGoogleRedirect()

  try {
    await signInWithRedirect(redirectAuth, provider)
  } catch (error) {
    clearPendingGoogleRedirect()
    throw error
  }
}

/**
 * Recovers the Google OAuth credential from a finished secondary-app redirect
 * and signs the secondary app out again, so no Firebase session is left in
 * this browser. Returns null when no redirect is pending.
 */
export async function takeGoogleRedirectCredential(
  hostname = currentHostname()
): Promise<OAuthCredential | null> {
  if (!hasPendingGoogleRedirect()) return null

  const redirectAuth = getGoogleRedirectAuth(hostname)
  try {
    const result = await getRedirectResult(redirectAuth)
    if (!result) {
      throw new Error("Google sign-in returned without a redirect result.")
    }

    const credential = GoogleAuthProvider.credentialFromResult(result)
    if (!credential) {
      throw new Error("Google sign-in returned without an OAuth credential.")
    }
    return credential
  } finally {
    await redirectAuth.signOut().catch(() => undefined)
    clearPendingGoogleRedirect()
  }
}

/**
 * Completes the secondary-app redirect, then bridges its short-lived Google
 * credential into the active Ditto auth instance. Account switching therefore
 * continues to use the same main Auth object as popup, password, and native
 * sign-in flows.
 */
export async function completeGoogleRedirectSignIn(
  mainAuth: Auth,
  hostname = currentHostname()
): Promise<User | null> {
  const credential = await takeGoogleRedirectCredential(hostname)
  if (!credential) return null

  const bridged = await signInWithCredential(mainAuth, credential)
  return bridged.user
}
