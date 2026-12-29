import { getApps, initializeApp } from "firebase/app"
import {
  type ActionCodeSettings,
  type AuthCredential,
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  GithubAuthProvider,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  isSignInWithEmailLink,
  linkWithCredential,
  OAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  sendSignInLinkToEmail,
  signInWithCustomToken,
  signInWithEmailAndPassword,
  signInWithEmailLink,
  signInWithPopup,
  TwitterAuthProvider,
  updateProfile,
} from "firebase/auth"
import type { User } from "firebase/auth"
import type { AuthFirebaseConfig } from "./contracts"
import { canAccessAuthenticatedRoutes } from "@/lib/authAccess"
import {
  connectWalletSource,
  shortAddress,
  signWithWallet,
  type WalletAccount,
  walletDisplayName,
} from "@/lib/bittensorWallet"
import { bittensorRefusal } from "@/lib/errors/bittensorRefusal"
import { firebaseErrorCode } from "@/lib/firebaseErrors"

const EMAIL_LINK_DOMAIN = "app.heyditto.ai"
const PENDING_EMAIL_LINK_KEY = "ditto.auth.emailLink.v1"
const PENDING_EMAIL_LINK_TTL_MS = 24 * 60 * 60 * 1000

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  github: "GitHub",
  apple: "Apple",
  twitter: "X",
  microsoft: "Microsoft",
}

type PendingAccountConflict = {
  credential: AuthCredential
  email: string
  providerLabel: string
}

let pendingConflict: PendingAccountConflict | null = null

export function clearPendingConflict(): void {
  pendingConflict = null
}

function isSameEmail(a: string | null | undefined, b: string): boolean {
  return !!a && a.trim().toLowerCase() === b.trim().toLowerCase()
}

function extractProviderCredential(
  providerName: string,
  error: unknown
): AuthCredential | null {
  try {
    switch (providerName) {
      case "google":
        return GoogleAuthProvider.credentialFromError(error as never)
      case "github":
        return GithubAuthProvider.credentialFromError(error as never)
      case "twitter":
        return TwitterAuthProvider.credentialFromError(error as never)
      default:
        return OAuthProvider.credentialFromError(error as never)
    }
  } catch {
    return null
  }
}

function extractConflictEmail(error: unknown): string {
  if (!error || typeof error !== "object") return ""
  const customData =
    "customData" in error &&
    error.customData &&
    typeof error.customData === "object"
      ? (error.customData as Record<string, unknown>)
      : null
  return typeof customData?.email === "string" ? customData.email.trim() : ""
}

async function linkPendingConflictIfAny(user: User): Promise<void> {
  if (!pendingConflict) return
  const conflict = pendingConflict
  // Clear before deciding so a mismatched attempt still reports the error once
  // without permanently wedging a subsequent unrelated sign-in.
  pendingConflict = null
  if (
    !conflict.email ||
    !user.email ||
    !isSameEmail(user.email, conflict.email)
  ) {
    throw Object.assign(
      new Error("Sign-in email does not match pending link"),
      {
        code: "auth/conflict-email-mismatch",
      }
    )
  }
  try {
    await linkWithCredential(user, conflict.credential)
  } catch (error) {
    const code = firebaseErrorCode(error)
    if (code !== "auth/provider-already-linked") {
      console.warn("[auth] best-effort pending credential link failed", code)
    }
  }
}

const config: AuthFirebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
}
const app =
  getApps().find((candidate) => candidate.name === "ditto-auth") ||
  initializeApp(config, "ditto-auth")
// Cookies remain authoritative. An explicit sign-in keeps no extra refresh token in browser storage.
const auth = initializeAuth(app, {
  persistence: inMemoryPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
})

function validReturnContinueURL(fields: FormData): {
  url: string
  handleCodeInApp: boolean
} {
  const url = new URL("/login", window.location.origin)
  const returnTo = String(fields.get("returnTo") || "/")
  if (returnTo && returnTo !== "/") url.searchParams.set("redirect", returnTo)
  const appReturn = String(fields.get("appReturn") || "")
  if (appReturn) url.searchParams.set("appReturn", appReturn)
  return { url: url.href, handleCodeInApp: false }
}

const SESSION_MIRROR_TIMEOUT_MS = 4_000

function mirrorSessionToAPI(token: string, apiURL: string): Promise<void> {
  if (!apiURL) return Promise.resolve()
  const origin = validAPIOrigin(apiURL)
  if (origin === window.location.origin) return Promise.resolve()
  // Production shares a `.heyditto.ai` cookie set by `/auth/session`, so
  // mirroring is redundant there. Preview/staging lanes use host-only cookies,
  // where a failed mirror would redirect the user with no API session.
  const sharesProdDomain =
    window.location.hostname === "auth.heyditto.ai" &&
    new URL(origin).hostname === "api.heyditto.ai"
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null
  const timer = controller
    ? setTimeout(() => controller.abort(), SESSION_MIRROR_TIMEOUT_MS)
    : null
  return fetch(new URL("/api/v5/auth/session", origin).toString(), {
    method: "POST",
    credentials: "include",
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
    ...(controller ? { signal: controller.signal } : {}),
  })
    .then((response) => {
      if (!response.ok && !sharesProdDomain) {
        throw new Error(`Session mirror failed (${response.status})`)
      }
    })
    .catch((err) => {
      if (!sharesProdDomain) throw err
    })
    .finally(() => {
      if (timer !== null) clearTimeout(timer)
    })
}

async function saveSession(
  user: User,
  fields: FormData,
  signup = false
): Promise<string> {
  const token = await user.getIdToken(true)
  const body = new URLSearchParams({
    csrfToken: String(fields.get("csrfToken") || ""),
    returnTo: String(fields.get("returnTo") || "/"),
    appReturn: String(fields.get("appReturn") || ""),
    idToken: token,
    signup: signup ? "yes" : "",
    firstName: String(fields.get("firstName") || ""),
    lastName: String(fields.get("lastName") || ""),
  })
  const response = await fetch("/auth/session", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  })
  if (!response.ok) {
    const failure = (await response.json().catch(() => ({}))) as {
      error?: unknown
      referenceId?: unknown
    }
    const error = new Error("Session could not be established") as Error & {
      code?: string
      referenceId?: string
    }
    if (failure.error === "account_blocked") error.code = "account_blocked"
    if (typeof failure.referenceId === "string")
      error.referenceId = failure.referenceId
    throw error
  }
  const result = (await response.json()) as {
    returnTo?: unknown
    appRedirectURL?: unknown
  }
  const apiURL = String(fields.get("apiURL") || "")
  // On staging/preview lanes where session cookies are host-only, mirror the
  // session directly onto the paired API origin so app.heyditto.ai's
  // readSharedSession() + requestHandoff() sees the new account immediately.
  if (typeof result.appRedirectURL === "string" && result.appRedirectURL) {
    await mirrorSessionToAPI(token, apiURL)
    const appURL = String(fields.get("appURL") || "")
    try {
      const target = new URL(result.appRedirectURL)
      const expected = appURL ? new URL(appURL) : null
      if (
        expected &&
        target.origin === expected.origin &&
        (target.protocol === "https:" || target.protocol === "http:")
      ) {
        return target.href
      }
    } catch {
      // Fall through to validated local returnTo below.
    }
  }
  const next = typeof result.returnTo === "string" ? result.returnTo : "/"
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\"))
    throw new Error("Invalid sign-in continuation")
  return next
}

async function finishSignIn(user: User, fields: FormData): Promise<void> {
  window.location.assign(await saveSession(user, fields))
}

async function sendVerification(user: User, fields: FormData): Promise<void> {
  const settings = validReturnContinueURL(fields)
  try {
    await sendEmailVerification(user, settings)
  } catch (error) {
    const code = firebaseErrorCode(error)
    if (
      code !== "auth/unauthorized-continue-uri" &&
      code !== "auth/invalid-continue-uri"
    )
      throw error
    await sendEmailVerification(user)
  }
}

export async function passwordSignIn(
  fields: FormData,
  signup: boolean
): Promise<"verify" | void> {
  const email = String(fields.get("email") || "")
  const password = String(fields.get("password") || "")
  const result = signup
    ? await createUserWithEmailAndPassword(auth, email, password)
    : await signInWithEmailAndPassword(auth, email, password)
  if (signup) {
    await updateProfile(result.user, {
      displayName:
        String(fields.get("firstName") || "").trim() +
        " " +
        String(fields.get("lastName") || "").trim(),
    })
    await saveSession(result.user, fields, true)
  }
  if (!canAccessAuthenticatedRoutes(result.user)) {
    if (signup) await sendVerification(result.user, fields)
    return "verify"
  }
  await linkPendingConflictIfAny(result.user)
  await finishSignIn(result.user, fields)
}

export type ProviderSignInOutcome = void | {
  kind: "conflict"
  email: string
  providerLabel: string
}

export async function providerSignIn(
  providerName: string,
  fields: FormData
): Promise<ProviderSignInOutcome> {
  const provider =
    providerName === "google"
      ? new GoogleAuthProvider()
      : providerName === "github"
        ? new GithubAuthProvider()
        : providerName === "apple"
          ? new OAuthProvider("apple.com")
          : providerName === "twitter"
            ? new TwitterAuthProvider()
            : providerName === "microsoft" &&
                import.meta.env.VITE_MICROSOFT_SIGN_IN === "true"
              ? new OAuthProvider("microsoft.com")
              : null
  if (!provider) throw new Error("Unsupported sign-in method")
  if (providerName === "google")
    provider.setCustomParameters({ prompt: "select_account" })
  if (providerName === "microsoft") {
    provider.setCustomParameters({ tenant: "common", prompt: "select_account" })
    provider.addScope("openid")
    provider.addScope("email")
    provider.addScope("profile")
  }
  if (providerName === "apple") {
    provider.addScope("email")
    provider.addScope("name")
  }
  try {
    const result = await signInWithPopup(auth, provider)
    await linkPendingConflictIfAny(result.user)
    await finishSignIn(result.user, fields)
  } catch (error) {
    if (
      firebaseErrorCode(error) ===
      "auth/account-exists-with-different-credential"
    ) {
      const credential = extractProviderCredential(providerName, error)
      if (credential) {
        const email = extractConflictEmail(error)
        const providerLabel = PROVIDER_LABELS[providerName] || providerName
        pendingConflict = { credential, email, providerLabel }
        return { kind: "conflict", email, providerLabel }
      }
    }
    throw error
  }
}

export async function resendVerification(fields: FormData): Promise<void> {
  if (!auth.currentUser)
    throw new Error("Sign in before requesting verification")
  await sendVerification(auth.currentUser, fields)
}

function rememberPendingAuthEmail(email: string): void {
  try {
    localStorage.setItem(
      PENDING_EMAIL_LINK_KEY,
      JSON.stringify({ email, at: Date.now() })
    )
  } catch {
    // Storage may be unavailable; user will confirm email on return.
  }
}

export function readPendingAuthEmail(): string | null {
  try {
    const raw = localStorage.getItem(PENDING_EMAIL_LINK_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { email?: unknown; at?: unknown }
    if (
      typeof parsed.email !== "string" ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > PENDING_EMAIL_LINK_TTL_MS
    ) {
      localStorage.removeItem(PENDING_EMAIL_LINK_KEY)
      return null
    }
    return parsed.email
  } catch {
    try {
      localStorage.removeItem(PENDING_EMAIL_LINK_KEY)
    } catch {
      // Ignore storage cleanup errors.
    }
    return null
  }
}

export function clearPendingAuthEmail(): void {
  try {
    localStorage.removeItem(PENDING_EMAIL_LINK_KEY)
  } catch {
    // Ignore storage cleanup errors.
  }
}

export async function sendAuthEmailSignInLink(
  email: string,
  fields: FormData
): Promise<string> {
  const address = email.trim()
  const base = validReturnContinueURL(fields)
  const settings: ActionCodeSettings = {
    url: base.url,
    handleCodeInApp: true,
    linkDomain: EMAIL_LINK_DOMAIN,
  }
  try {
    await sendSignInLinkToEmail(auth, address, settings)
  } catch (error) {
    if (firebaseErrorCode(error) !== "auth/invalid-hosting-link-domain") {
      throw error
    }
    const { linkDomain: _linkDomain, ...fallback } = settings
    await sendSignInLinkToEmail(auth, address, fallback)
  }
  rememberPendingAuthEmail(address)
  return address
}

export function isAuthEmailSignInLink(href: string): boolean {
  return isSignInWithEmailLink(auth, href)
}

export async function completeAuthEmailLinkSignIn(
  email: string,
  href: string,
  fields: FormData
): Promise<void> {
  const address = email.trim()
  const result = await signInWithEmailLink(auth, address, href)
  if (!result.user.emailVerified) {
    try {
      await result.user.reload?.()
      await result.user.getIdToken?.(true)
    } catch {
      // Non-fatal refresh error after link consumption.
    }
  }
  clearPendingAuthEmail()
  await linkPendingConflictIfAny(result.user)
  await finishSignIn(result.user, fields)
}

export async function sendAuthPasswordReset(
  email: string,
  fields: FormData
): Promise<void> {
  const address = email.trim()
  const settings = validReturnContinueURL(fields)
  try {
    await sendPasswordResetEmail(auth, address, settings)
  } catch (error) {
    const code = firebaseErrorCode(error)
    if (code === "auth/user-not-found") return
    if (
      code === "auth/unauthorized-continue-uri" ||
      code === "auth/invalid-continue-uri"
    ) {
      try {
        await sendPasswordResetEmail(auth, address)
      } catch (fallbackError) {
        if (firebaseErrorCode(fallbackError) === "auth/user-not-found") return
        throw fallbackError
      }
      return
    }
    throw error
  }
}

function validAPIOrigin(value: string): string {
  const url = new URL(value)
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]"
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Unsupported auth API origin")
  }
  return url.origin
}

async function postBittensorJSON<T>(
  apiOrigin: string,
  path: string,
  body: unknown
): Promise<T> {
  const response = await fetch(new URL(path, apiOrigin).toString(), {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  })
  const raw = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null
  if (!response.ok) {
    const error = new Error("Bittensor wallet sign-in failed") as Error & {
      code?: string
      referenceId?: string
    }
    if (typeof raw?.code === "string") error.code = raw.code
    const ref =
      response.headers.get("Request-Id") ||
      (typeof raw?.ref === "string" ? raw.ref : undefined)
    if (ref) error.referenceId = ref
    throw error
  }
  return raw as T
}

const identityTranslate = ((text: string) => text) as Parameters<
  typeof bittensorRefusal
>[1]

export { connectWalletSource, shortAddress, walletDisplayName }

export function formatBittensorAuthError(
  error: unknown,
  localizedErrors?: Record<string, string>
): string | undefined {
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : undefined
  if (code && localizedErrors && Object.hasOwn(localizedErrors, code)) {
    const localized = localizedErrors[code]
    if (typeof localized === "string" && localized) return localized
  }
  const verdict = bittensorRefusal(code, identityTranslate)
  return verdict ? `${verdict.title}. ${verdict.message}` : undefined
}

/**
 * Browser-only Sign in with TAO on auth.heyditto.ai:
 * challenge → wallet signRaw → verify → signInWithCustomToken → /auth/session.
 */
export async function bittensorWalletSignIn(
  apiURL: string,
  account: WalletAccount,
  fields: FormData
): Promise<"verify" | void> {
  const origin = validAPIOrigin(apiURL)
  const challenge = await postBittensorJSON<{
    challengeId?: unknown
    message?: unknown
  }>(origin, "/api/v5/auth/bittensor/challenge", {
    address: account.address,
    cryptoType: account.cryptoType,
    purpose: "sign-in",
  })
  if (
    typeof challenge?.challengeId !== "string" ||
    !challenge.challengeId ||
    typeof challenge.message !== "string" ||
    !challenge.message
  ) {
    throw Object.assign(new Error("Invalid wallet sign-in challenge"), {
      code: "bittensor_failed",
    })
  }
  const signature = await signWithWallet(account, challenge.message)
  const verified = await postBittensorJSON<{ customToken?: unknown }>(
    origin,
    "/api/v5/auth/bittensor/verify",
    { challengeId: challenge.challengeId, signature }
  )
  if (typeof verified?.customToken !== "string" || !verified.customToken) {
    throw Object.assign(new Error("Wallet sign-in returned no session"), {
      code: "bittensor_failed",
    })
  }
  const result = await signInWithCustomToken(auth, verified.customToken)
  // Wallet-only accounts pass canAccessAuthenticatedRoutes via
  // isWalletOnlyAccount(); an unverified email+password account that linked a
  // wallet still goes through the verification gate.
  if (!canAccessAuthenticatedRoutes(result.user)) {
    return "verify"
  }
  // /api/v5/auth/bittensor/verify already creates the Ditto user row for new
  // wallet accounts, so saveSession intentionally keeps signup=false here
  // (signup=true is reserved for email/password signups that supply name/email).
  await finishSignIn(result.user, fields)
}
