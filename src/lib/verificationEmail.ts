import { sendEmailVerification, type User } from "firebase/auth"
import { FirebaseError } from "firebase/app"
import { getAPIBaseURL } from "@/lib/apiBase"
import { withActionCodeSettingsFallback } from "@/lib/authActionCodeSettings"

// Longer than the backend's own 10 second limit, so a slow send normally
// answers before this gives up and Firebase sends a second copy.
const REQUEST_TIMEOUT_MS = 12_000

/**
 * Asks Ditto to email this account's current Firebase address a branded
 * verification link. Resolves to false when Ditto could not take the request,
 * and throws only when it asked the user to wait.
 */
async function requestBrandedEmail(
  user: User,
  redirect?: string
): Promise<boolean> {
  const token = await user.getIdToken()
  let response: Response
  try {
    response = await fetch(
      `${getAPIBaseURL()}/api/v5/auth/verification-email`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(redirect ? { "Content-Type": "application/json" } : {}),
        },
        body: redirect ? JSON.stringify({ redirect }) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch {
    return false
  }
  if (response.status !== 429) return response.ok

  // Same error Firebase uses, so the resend UI treats both senders alike.
  const header = response.headers.get("Retry-After")
  const seconds = header && /^\d+$/.test(header) ? Number(header) : 0
  throw new FirebaseError(
    "auth/too-many-requests",
    "The verification email could not be sent.",
    seconds > 0 ? { retryAfterSeconds: Math.min(86400, seconds) } : {}
  )
}

/**
 * Sends the account's verification email, branded when the backend can.
 *
 * Without this email a new password account cannot sign in, so any failure
 * other than a rate limit (backend not deployed yet, outage, timeout, refused
 * request) falls back to Firebase's own template. That is safe: every signed-in
 * client can already call Firebase directly, Firebase applies its own limits,
 * and after an ambiguous timeout the worst case is two working links. A 429 is
 * not retried through Firebase, because it means Ditto recently handled a
 * request and the fallback would defeat the limit.
 *
 * `redirect` is the in-app onboarding destination to resume after verifying.
 */
export async function sendBrandedVerificationEmail(
  user: User,
  redirect?: string
): Promise<void> {
  if (await requestBrandedEmail(user, redirect)) return
  await withActionCodeSettingsFallback((settings) => {
    if (!settings || !redirect) return sendEmailVerification(user, settings)
    const url = new URL(settings.url)
    url.searchParams.set("redirect", redirect)
    return sendEmailVerification(user, { ...settings, url: url.href })
  })
}
