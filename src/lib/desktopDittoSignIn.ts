import { signInWithCustomToken, type User } from "firebase/auth"
import { isBlockedAccountError } from "@/lib/blockedAccount"
import { getActiveAuth } from "@/lib/firebase"

export function generateDesktopPairingCode(): string {
  const bytes = new Uint32Array(1)
  // Rejection sampling avoids modulo bias across the 6-digit code space.
  const limit = Math.floor(0x100000000 / 1_000_000) * 1_000_000
  do {
    crypto.getRandomValues(bytes)
  } while (bytes[0] >= limit)
  return String(bytes[0] % 1_000_000).padStart(6, "0")
}

export type DesktopDittoSignInOutcome =
  | { ok: true; user: User }
  | {
      ok: false
      code: "unsupported" | "cancelled" | "timeout" | "blocked" | "failed"
    }

/**
 * Runs the deduplicated single-button "Sign in with Ditto" desktop flow:
 * opens auth.heyditto.ai/desktop-sign-in in the user's default browser with
 * a 6-digit pairing code and exchanges the returned one-time custom token
 * with Firebase Auth.
 */
export async function runDesktopDittoSignIn(
  pairingCode: string
): Promise<DesktopDittoSignInOutcome> {
  const dittoSignIn = window.dittoDesktop?.auth?.dittoSignIn
  if (!dittoSignIn) {
    return { ok: false, code: "unsupported" }
  }
  let result: Awaited<ReturnType<typeof dittoSignIn>>
  try {
    result = await dittoSignIn({ pairingCode })
  } catch {
    return { ok: false, code: "failed" }
  }
  if (!result || !result.ok) {
    return {
      ok: false,
      code: result && "code" in result && result.code ? result.code : "failed",
    }
  }
  if (typeof result.customToken !== "string" || !result.customToken.trim()) {
    return { ok: false, code: "failed" }
  }
  try {
    const credential = await signInWithCustomToken(
      getActiveAuth(),
      result.customToken
    )
    return { ok: true, user: credential.user }
  } catch (error) {
    return {
      ok: false,
      code: isBlockedAccountError(error) ? "blocked" : "failed",
    }
  }
}

export function cancelDesktopDittoSignIn(): void {
  void window.dittoDesktop?.auth?.cancelDittoSignIn?.()
}
