import { getApps, initializeApp } from "firebase/app"
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  GithubAuthProvider,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  OAuthProvider,
  sendEmailVerification,
  signInWithCustomToken,
  signInWithEmailAndPassword,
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

async function saveSession(
  user: User,
  fields: FormData,
  signup = false
): Promise<string> {
  const token = await user.getIdToken(true)
  const body = new URLSearchParams({
    csrfToken: String(fields.get("csrfToken") || ""),
    returnTo: String(fields.get("returnTo") || "/"),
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
      referenceId?: unknown
    }
    const error = new Error("Session could not be established") as Error & {
      referenceId?: string
    }
    if (typeof failure.referenceId === "string")
      error.referenceId = failure.referenceId
    throw error
  }
  const result = (await response.json()) as { returnTo?: unknown }
  const next = typeof result.returnTo === "string" ? result.returnTo : "/"
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\"))
    throw new Error("Invalid sign-in continuation")
  return next
}

async function finishSignIn(user: User, fields: FormData): Promise<void> {
  window.location.assign(await saveSession(user, fields))
}

async function sendVerification(user: User, fields: FormData): Promise<void> {
  const url = new URL("/login", window.location.origin)
  url.searchParams.set("redirect", String(fields.get("returnTo") || "/"))
  try {
    await sendEmailVerification(user, { url: url.href, handleCodeInApp: false })
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error ? error.code : ""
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
  await finishSignIn(result.user, fields)
}

export async function providerSignIn(
  providerName: string,
  fields: FormData
): Promise<void> {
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
  const result = await signInWithPopup(auth, provider)
  await finishSignIn(result.user, fields)
}

export async function resendVerification(fields: FormData): Promise<void> {
  if (!auth.currentUser)
    throw new Error("Sign in before requesting verification")
  await sendVerification(auth.currentUser, fields)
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
