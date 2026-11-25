import { Capacitor } from "@capacitor/core"
import {
  type ActionCodeSettings,
  type Auth,
  EmailAuthProvider,
  getAdditionalUserInfo,
  isSignInWithEmailLink,
  linkWithCredential,
  reauthenticateWithCredential,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  type User,
} from "firebase/auth"
import { msg } from "@/i18n"
import { PASSWORD_PROVIDER_ID } from "@/lib/authAccess"
import { firebaseErrorCode } from "@/lib/firebaseErrors"
import { getPlatformInfo } from "@/lib/platform"

/**
 * Passwordless sign-in by emailed link (DITTO-2680).
 *
 * Opening the link signs the person in and proves they own the address, so
 * creating an account and verifying its email are one step. The link signs in
 * to the account that already holds the address. A verified password account
 * keeps its password. An unverified one keeps its uid, but Firebase removes the
 * password and invalidates its other sessions: whoever registered the address
 * without proving it cannot sign in with that password again ("Security
 * concerns", https://firebase.google.com/docs/auth/web/email-link-auth).
 */

/**
 * The Firebase Hosting domain that carries the emailed link.
 *
 * Without it Firebase uses the project's default domain, and the production
 * project is named `ditto-app-dev`, so every link would read
 * `ditto-app-dev.firebaseapp.com` — the DITTO-1762 bug. This domain serves the
 * same reserved `/__/auth/` handlers, and the continue URL still returns the
 * person to the origin they started from.
 */
export const EMAIL_LINK_DOMAIN = "app.heyditto.ai"

const PENDING_KEY = "ditto.emailLinkSignIn.v1"
const PENDING_TTL_MS = 24 * 60 * 60 * 1000

/** Query parameters Firebase appends to the continue URL. */
const EMAIL_LINK_PARAMS = [
  "apiKey",
  "oobCode",
  "mode",
  "lang",
  "continueUrl",
  "tenantId",
] as const

export type PendingEmailLink = {
  email: string
  firstName?: string
  lastName?: string
  at: number
}

/**
 * Email links are offered where the browser receiving the link shares storage
 * with the app. Native shells, the desktop app, and Apple installed web apps
 * (iOS home-screen apps and macOS Safari "Add to Dock" apps) keep storage apart
 * from the system browser where Mail opens links, so opening a link there would
 * leave the app signed out. Chromium desktop and Android installed web apps
 * share storage with the host browser and can capture links directly, so they
 * offer email links. The one-time code (a later phase) covers isolated shells.
 */
export function emailLinkSignInAvailable(): boolean {
  if (
    typeof window === "undefined" ||
    Capacitor.isNativePlatform() ||
    window.dittoDesktop
  ) {
    return false
  }
  const { isPWA, isIOS, isSafari } = getPlatformInfo()
  return !(isPWA && (isIOS || isSafari))
}

/**
 * True for a path on this origin. Browsers read `\` as `/` and drop tabs and
 * newlines, so `/\evil.com` and `/\t/evil.com` are protocol-relative URLs to
 * another host; resolving against the origin is what catches them.
 */
function isAppPath(path: string): boolean {
  if (!path.startsWith("/") || path.includes("\\")) return false
  try {
    const resolved = new URL(path, window.location.origin)
    return (
      resolved.origin === window.location.origin &&
      !resolved.pathname.startsWith("//")
    )
  } catch {
    return false
  }
}

/**
 * The link returns to this origin's /login, carrying an app-internal
 * destination so it survives being opened on another device.
 */
export function emailLinkActionCodeSettings(
  returnTo?: string
): ActionCodeSettings {
  const url = new URL("/login", window.location.origin)
  if (returnTo && isAppPath(returnTo)) {
    url.searchParams.set("redirect", returnTo)
  }
  return {
    url: url.toString(),
    handleCodeInApp: true,
    linkDomain: EMAIL_LINK_DOMAIN,
  }
}

/** Email addresses compare case-insensitively, as Firebase stores them. */
export function isSameEmail(a: string | null | undefined, b: string): boolean {
  return !!a && a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function readPendingEmailLink(): PendingEmailLink | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<PendingEmailLink>
    if (
      typeof value.email !== "string" ||
      typeof value.at !== "number" ||
      Date.now() - value.at > PENDING_TTL_MS
    ) {
      localStorage.removeItem(PENDING_KEY)
      return null
    }
    return {
      email: value.email,
      firstName:
        typeof value.firstName === "string" ? value.firstName : undefined,
      lastName: typeof value.lastName === "string" ? value.lastName : undefined,
      at: value.at,
    }
  } catch {
    // Unparseable: drop it so later reads don't parse it again.
    try {
      localStorage.removeItem(PENDING_KEY)
    } catch {
      // Storage may be unavailable.
    }
    return null
  }
}

export function clearPendingEmailLink(): void {
  try {
    localStorage.removeItem(PENDING_KEY)
  } catch {
    // Nothing to clear.
  }
}

function rememberPendingEmailLink(pending: PendingEmailLink): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  } catch {
    // Without storage the person confirms their address when the link opens.
  }
}

/**
 * Emails a sign-in link and remembers the address on this device, so opening
 * the link here does not ask for it again.
 *
 * A Firebase project without `EMAIL_LINK_DOMAIN` among its Hosting domains (the
 * local QA project) rejects it with `auth/invalid-hosting-link-domain`; that
 * send is retried on the project's default domain.
 */
export async function sendEmailSignInLink(
  auth: Auth,
  email: string,
  options: { returnTo?: string; firstName?: string; lastName?: string } = {}
): Promise<{ email: string }> {
  const address = email.trim()
  const settings = emailLinkActionCodeSettings(options.returnTo)
  try {
    await sendSignInLinkToEmail(auth, address, settings)
  } catch (error) {
    if (firebaseErrorCode(error) !== "auth/invalid-hosting-link-domain") {
      throw error
    }
    console.warn(
      `[email-link] ${EMAIL_LINK_DOMAIN} is not a Hosting domain of this project; sending on the default domain`
    )
    const { linkDomain: _linkDomain, ...withoutLinkDomain } = settings
    await sendSignInLinkToEmail(auth, address, withoutLinkDomain)
  }
  rememberPendingEmailLink({
    email: address,
    firstName: options.firstName?.trim() || undefined,
    lastName: options.lastName?.trim() || undefined,
    at: Date.now(),
  })
  return { email: address }
}

export function isEmailSignInLink(auth: Auth, href: string): boolean {
  return isSignInWithEmailLink(auth, href)
}

/**
 * The same URL without the link's parameters. The `oobCode` is a bearer
 * credential until it is used, so it should not stay in the address bar,
 * history, or a Referer.
 */
export function stripEmailLinkParams(href: string): string {
  const url = new URL(href)
  for (const param of EMAIL_LINK_PARAMS) url.searchParams.delete(param)
  const search = url.searchParams.toString()
  return `${url.pathname}${search ? `?${search}` : ""}${url.hash}`
}

export type EmailLinkOutcome =
  /** Signed in, to a new account or to the one that holds the address. */
  | "signed-in"
  /** The signed-in account had no email sign-in; the link was added to it. */
  | "linked"
  /** The signed-in account already had email sign-in; the link confirmed it. */
  | "reauthenticated"

export type EmailLinkCompletion = {
  user: User
  isNewUser: boolean
  outcome: EmailLinkOutcome
  /** Names typed at sign-up on this device, if any. */
  firstName?: string
  lastName?: string
}

/**
 * Finishes sign-in from an opened email link.
 *
 * When this auth instance is already signed in to the address the link was
 * sent to, the link is attached to that account rather than starting a new
 * session: linked when the account has no email sign-in yet (an existing
 * Google or Apple account), otherwise used to re-authenticate it. Either way
 * the address ends up verified. The caller decides what to do when a
 * DIFFERENT account is signed in here; this function would replace it.
 *
 * `email` must be the address the link was sent to. Firebase checks it against
 * the link, which is what stops a forwarded link from signing someone else in
 * on another device.
 */
export async function completeEmailLinkSignIn(
  auth: Auth,
  email: string,
  href: string
): Promise<EmailLinkCompletion> {
  const address = email.trim()
  const pending = readPendingEmailLink()
  const names =
    pending && isSameEmail(pending.email, address)
      ? { firstName: pending.firstName, lastName: pending.lastName }
      : {}

  const current = auth.currentUser
  if (current && isSameEmail(current.email, address)) {
    const credential = EmailAuthProvider.credentialWithLink(address, href)
    const hasEmailSignIn = current.providerData.some(
      (provider) => provider.providerId === PASSWORD_PROVIDER_ID
    )
    if (hasEmailSignIn) {
      await reauthenticateWithCredential(current, credential)
    } else {
      await linkWithCredential(current, credential)
    }
    // The ID token still says unverified until it is refreshed.
    await current.reload()
    await current.getIdToken(true)
    clearPendingEmailLink()
    return {
      user: current,
      isNewUser: false,
      outcome: hasEmailSignIn ? "reauthenticated" : "linked",
      ...names,
    }
  }

  const result = await signInWithEmailLink(auth, address, href)
  clearPendingEmailLink()
  return {
    user: result.user,
    isNewUser: getAdditionalUserInfo(result)?.isNewUser ?? false,
    outcome: "signed-in",
    ...names,
  }
}

const EMAIL_LINK_ERROR_MESSAGES: Record<string, string> = {
  "auth/invalid-action-code": msg(
    "This sign-in link has expired or was already used. Send yourself a new one."
  ),
  "auth/expired-action-code": msg(
    "This sign-in link has expired. Send yourself a new one."
  ),
  // signInWithEmailLink reports an address that does not match the link this way.
  "auth/invalid-email": msg(
    "Enter the email address where you received the sign-in link."
  ),
  "auth/missing-email": msg("Please enter your email address."),
  "auth/operation-not-allowed": msg(
    "Email sign-in links aren't available right now. Use a password or another sign-in method."
  ),
  "auth/unauthorized-continue-uri": msg(
    "Sign-in links don't work on this address yet. Open app.heyditto.ai to continue."
  ),
  "auth/invalid-continue-uri": msg(
    "Sign-in links don't work on this address yet. Open app.heyditto.ai to continue."
  ),
  "auth/credential-already-in-use": msg(
    "That email already signs in to another Ditto account."
  ),
  "auth/email-already-in-use": msg(
    "That email already signs in to another Ditto account."
  ),
  "auth/user-mismatch": msg(
    "That link is for a different account. Sign out, then open it again."
  ),
  "auth/user-disabled": msg("This account has been disabled."),
  "auth/too-many-requests": msg(
    "Too many attempts. Please try again in a few minutes."
  ),
  "auth/network-request-failed": msg(
    "Network error. Check your connection and try again."
  ),
}

/** Codes that read differently when sending than when completing a link. */
const EMAIL_LINK_SEND_ERROR_MESSAGES: Record<string, string> = {
  "auth/invalid-email": msg("Please enter a valid email address."),
}

/**
 * Message for a failed send, as an untranslated `msg` string — pass it through
 * the caller's `t()`.
 */
export function mapEmailLinkSendError(
  error: unknown,
  fallback: string = msg("We couldn't send the sign-in link. Please try again.")
): string {
  const code = firebaseErrorCode(error)
  return (
    (code && EMAIL_LINK_SEND_ERROR_MESSAGES[code]) ||
    mapEmailLinkError(error, fallback)
  )
}

/**
 * Message for a failed sign-in from an opened link, as an untranslated `msg`
 * string — pass it through the caller's `t()`.
 */
export function mapEmailLinkError(
  error: unknown,
  fallback: string = msg("Something went wrong. Please try again.")
): string {
  const code = firebaseErrorCode(error)
  return (code && EMAIL_LINK_ERROR_MESSAGES[code]) || fallback
}
