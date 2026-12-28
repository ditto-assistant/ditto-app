import { msg } from "@/i18n"
import { FIREBASE_PR_PREVIEW_HOST } from "@/lib/emailLinkSignIn"
import { firebaseErrorCode } from "@/lib/firebaseErrors"
import { previewEnvironmentID } from "@/lib/previewEnvironment"

export type AuthActionMode =
  | "resetPassword"
  | "verifyEmail"
  | "verifyAndChangeEmail"
  | "recoverEmail"
  | "signIn"

const SUPPORTED_MODES = new Set<string>([
  "resetPassword",
  "verifyEmail",
  "verifyAndChangeEmail",
  "recoverEmail",
  "signIn",
])

export type AuthActionParams = {
  mode: AuthActionMode | null
  oobCode: string
  continueUrl: string | null
  lang: string | null
}

export function parseAuthActionParams(search: string): AuthActionParams {
  const params = new URLSearchParams(search)
  const rawMode = params.get("mode")?.trim() ?? ""
  const mode = SUPPORTED_MODES.has(rawMode) ? (rawMode as AuthActionMode) : null
  const oobCode = params.get("oobCode")?.trim() ?? ""
  const continueUrl = params.get("continueUrl")?.trim() || null
  const lang = params.get("lang")?.trim() || null
  return { mode, oobCode, continueUrl, lang }
}

const TRUSTED_CONTINUE_DOMAIN = "heyditto.ai"

function isTrustedExternalContinueURL(url: URL): boolean {
  if (url.protocol !== "https:") return false
  const host = url.hostname.toLowerCase()
  return (
    host === TRUSTED_CONTINUE_DOMAIN ||
    host.endsWith(`.${TRUSTED_CONTINUE_DOMAIN}`) ||
    Boolean(previewEnvironmentID(host)) ||
    FIREBASE_PR_PREVIEW_HOST.test(host)
  )
}

/**
 * Resolves Firebase's `continueUrl` query parameter to a safe destination.
 *
 * Same-origin URLs return an internal router path (`pathname + search + hash`);
 * trusted first-party `https://*.heyditto.ai` URLs return their full href so
 * actions initiated from sibling surfaces (e.g. `auth.heyditto.ai` or a preview
 * host) can return there; anything else is rejected to prevent open redirects.
 */
export function safeContinueDestination(
  continueUrl: string | null | undefined,
  currentOrigin: string
):
  | { kind: "internal"; path: string }
  | { kind: "external"; href: string }
  | null {
  if (!continueUrl) return null
  const trimmed = continueUrl.trim()
  if (!trimmed || trimmed.includes("\\")) return null
  try {
    const resolved = new URL(trimmed, currentOrigin)
    if (resolved.origin === currentOrigin) {
      if (
        !resolved.pathname.startsWith("/") ||
        resolved.pathname.startsWith("//")
      ) {
        return null
      }
      return {
        kind: "internal",
        path: `${resolved.pathname}${resolved.search}${resolved.hash}`,
      }
    }
    if (isTrustedExternalContinueURL(resolved)) {
      return { kind: "external", href: resolved.href }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Builds the `/login?...` URL for a Firebase `mode=signIn` action link so
 * `Login.tsx` can finish passwordless email-link sign-in without losing the
 * one-time `oobCode` or the caller's post-login `redirect`.
 */
export function signInLinkLoginDestination(
  search: string,
  currentOrigin: string
): string {
  const incoming = new URLSearchParams(search)
  const forwarded = new URLSearchParams()
  for (const key of [
    "apiKey",
    "oobCode",
    "mode",
    "lang",
    "continueUrl",
    "tenantId",
  ]) {
    const value = incoming.get(key)
    if (value) forwarded.set(key, value)
  }

  // Firebase's email-link `continueUrl` often carries `/login?redirect=...`.
  // Hoist that safe same-origin redirect onto `/login` so Login captures it.
  const rawContinue = incoming.get("continueUrl")
  if (rawContinue && !forwarded.has("redirect")) {
    const dest = safeContinueDestination(rawContinue, currentOrigin)
    if (dest?.kind === "internal") {
      try {
        const parsed = new URL(dest.path, currentOrigin)
        const nestedRedirect = parsed.searchParams.get("redirect")
        if (nestedRedirect) {
          const safeNested = safeContinueDestination(
            nestedRedirect,
            currentOrigin
          )
          if (safeNested?.kind === "internal") {
            forwarded.set("redirect", safeNested.path)
          }
        } else if (
          parsed.pathname !== "/login" &&
          parsed.pathname !== "/auth/action"
        ) {
          forwarded.set("redirect", dest.path)
        }
      } catch {
        // Ignore unparseable continueUrl.
      }
    }
  }

  const query = forwarded.toString()
  return query ? `/login?${query}` : "/login"
}

const ACTION_ERROR_MESSAGES: Record<string, string> = {
  "auth/expired-action-code": msg(
    "This link has expired. Request a new email from Ditto to continue."
  ),
  "auth/invalid-action-code": msg(
    "This link has already been used or is no longer valid. Request a new email from Ditto."
  ),
  "auth/user-disabled": msg(
    "This account is blocked. If you think this is a mistake, write to support@heyditto.ai."
  ),
  "auth/user-not-found": msg("We couldn't find the account for this link."),
  "auth/weak-password": msg(
    "Please choose a password with at least 6 characters."
  ),
  "auth/password-does-not-meet-requirements": msg(
    "That password doesn't meet the requirements. Please choose a stronger one."
  ),
  "auth/too-many-requests": msg(
    "Too many attempts. Please wait a few minutes and try again."
  ),
  "auth/network-request-failed": msg(
    "Network error. Check your connection and try again."
  ),
}

export function mapAuthActionError(
  error: unknown,
  mode: AuthActionMode | null
): string {
  const code = firebaseErrorCode(error)
  if (code && ACTION_ERROR_MESSAGES[code]) {
    return ACTION_ERROR_MESSAGES[code]
  }
  switch (mode) {
    case "resetPassword":
      return msg(
        "We couldn't reset your password. Please request a new reset link."
      )
    case "verifyEmail":
      return msg(
        "We couldn't verify your email address. Please request a new link."
      )
    case "verifyAndChangeEmail":
      return msg(
        "We couldn't update your email address. Please try again from Settings."
      )
    case "recoverEmail":
      return msg(
        "We couldn't restore your previous email address. Please contact support."
      )
    default:
      return msg(
        "This link isn't valid anymore. Return to Ditto and try again."
      )
  }
}
