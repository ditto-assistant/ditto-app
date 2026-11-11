import type { User } from "firebase/auth"
import { abortable } from "@/lib/abortable"
import { waitForAuthReady } from "@/lib/fetch"
import { admitPrincipal } from "@/lib/principalGate"

interface TokenSuccess {
  token: string
  userID: string
  email: string | null
}

interface TokenResult {
  ok?: TokenSuccess
  err?: Error
}

/**
 * Retrieves an authentication token for the supplied immutable principal, or
 * waits for Firebase auth and uses the current user when none is supplied.
 *
 * @returns {Promise<TokenResult>} A promise that resolves to an object containing either success or error data
 */
export async function getToken(
  principal?: User,
  signal?: AbortSignal
): Promise<TokenResult> {
  let resolved: User | null
  try {
    resolved = principal ?? (await abortable(signal, waitForAuthReady))
  } catch (error) {
    return { err: tokenError(error) }
  }
  const user = resolved
  if (!user) {
    return { err: new Error("User not logged in") }
  }
  try {
    await admitPrincipal(user.uid, signal)
    // Firebase cannot cancel the refresh, but a caller that gave up must not
    // be handed a token as if it had not.
    const token = await abortable(signal, () => user.getIdToken())
    return {
      ok: {
        token: token,
        userID: user.uid,
        email: user.email,
      },
    }
  } catch (error) {
    return { err: tokenError(error) }
  }
}

// Keep a DOMException abort intact: callers recognise cancellation by it.
const tokenError = (error: unknown): Error =>
  error instanceof Error || error instanceof DOMException
    ? error
    : new Error(String(error))
