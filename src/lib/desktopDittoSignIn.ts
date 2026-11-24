import { signInWithCustomToken, type User } from "firebase/auth"
import { getActiveAuth } from "@/lib/firebase"

export function generateDesktopPairingCode(): string {
  const bytes = new Uint32Array(1)
  crypto.getRandomValues(bytes)
  return String(bytes[0] % 1_000_000).padStart(6, "0")
}

export type DesktopDittoSignInOutcome =
  | { ok: true; user: User }
  | { ok: false; code: "unsupported" | "cancelled" | "timeout" | "failed" }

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
  const result = await dittoSignIn({ pairingCode })
  if (!result || !result.ok) {
    return {
      ok: false,
      code:
        result && "code" in result && result.code
          ? result.code
          : "failed",
    }
  }
  const credential = await signInWithCustomToken(
    getActiveAuth(),
    result.customToken
  )
  return { ok: true, user: credential.user }
}

export function cancelDesktopDittoSignIn(): void {
  void window.dittoDesktop?.auth?.cancelDittoSignIn?.()
}
