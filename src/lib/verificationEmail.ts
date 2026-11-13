import type { User } from "firebase/auth"
import { FirebaseError } from "firebase/app"
import { getAPIBaseURL } from "@/lib/apiBase"

/** Send to this immutable principal's current Firebase address. */
export async function sendBrandedVerificationEmail(user: User): Promise<void> {
  const token = await user.getIdToken()
  const response = await fetch(
    `${getAPIBaseURL()}/api/v5/auth/verification-email`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    }
  )
  if (response.ok) return
  // Keep Firebase's existing resend/error UX without exposing server diagnostics.
  const code =
    response.status === 429
      ? "auth/too-many-requests"
      : response.status === 401
        ? "auth/user-token-expired"
        : "auth/network-request-failed"
  const retryAfterSeconds = Math.min(
    86400,
    Math.max(60, Number(response.headers.get("Retry-After")) || 60)
  )
  throw new FirebaseError(code, "The verification email could not be sent.", {
    retryAfterSeconds,
  })
}
