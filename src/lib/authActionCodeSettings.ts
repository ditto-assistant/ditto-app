import { Capacitor } from "@capacitor/core"
import type { ActionCodeSettings } from "firebase/auth"
import { hasFirebaseErrorCode } from "@/lib/firebaseErrors"

/**
 * Where Firebase sends the user after it finishes handling an out-of-band email
 * action. Native builds cannot receive a continue URL on their own origin, so
 * they land on the hosted login page.
 */
export const HOSTED_LOGIN_URL = "https://assistant.heyditto.ai/login"

export const ACTION_CODE_CONTINUE_URI_ERRORS = [
  "auth/unauthorized-continue-uri",
  "auth/invalid-continue-uri",
] as const

/**
 * Settings for the out-of-band email actions (verify email, verify-before-update
 * email, password reset).
 *
 * Sends the user back to the origin they started from. Firebase Hosting adds
 * each preview channel to the project's authorized domains when it creates the
 * channel, so PR previews are covered without an allowlist here — every live
 * channel was present in `authorizedDomains` when this was last checked.
 */
export function getAuthActionCodeSettings(): ActionCodeSettings | undefined {
  if (Capacitor.isNativePlatform()) {
    return { url: HOSTED_LOGIN_URL, handleCodeInApp: false }
  }
  if (typeof window === "undefined") return undefined
  // Packaged desktop builds serve the renderer from a local custom scheme
  // (`ditto-desktop://app`), which Firebase cannot use as a web continue URL.
  if (!/^https?:\/\//i.test(window.location.origin)) {
    return { url: HOSTED_LOGIN_URL, handleCodeInApp: false }
  }
  return {
    url: new URL("/login", window.location.origin).toString(),
    handleCodeInApp: false,
  }
}

function isContinueURIError(error: unknown): boolean {
  return hasFirebaseErrorCode(error, ...ACTION_CODE_CONTINUE_URI_ERRORS)
}

/**
 * Runs an email-sending action with the current action-code settings, retrying
 * once without them if Firebase rejects the continue URL.
 *
 * Omitting the settings is valid and makes Firebase complete the action on its
 * own hosted handler, which is always on an authorized domain. This keeps an
 * origin that nobody authorized from failing the send outright instead of just
 * losing the return trip.
 *
 * `127.0.0.1` is the concrete case, measured against the live project:
 * `localhost` is in `authorizedDomains` and `127.0.0.1` is not, so a dev server
 * reached by IP gets `UNAUTHORIZED_DOMAIN` from Identity Toolkit — which the
 * SDK's own table maps to `auth/unauthorized-continue-uri`, the code retried
 * below. Verified 2026-09-11 by sending a PASSWORD_RESET oobCode with each
 * origin: the IP was refused 400, `localhost` accepted.
 */
export async function withActionCodeSettingsFallback<T>(
  send: (settings?: ActionCodeSettings) => Promise<T>
): Promise<T> {
  const settings = getAuthActionCodeSettings()
  try {
    return await send(settings)
  } catch (error) {
    if (!settings || !isContinueURIError(error)) throw error
    return await send(undefined)
  }
}
