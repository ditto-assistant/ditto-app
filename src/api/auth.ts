import { waitForAuthReady } from "@/lib/fetch"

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
 * Retrieves the authentication token for the current user.
 * Waits for Firebase auth to be ready before checking the user state.
 *
 * @returns {Promise<TokenResult>} A promise that resolves to an object containing either success or error data
 */
export async function getToken(): Promise<TokenResult> {
  const user = await waitForAuthReady()
  if (!user) {
    return { err: new Error("User not logged in") }
  }
  try {
    const token = await user.getIdToken()
    return {
      ok: {
        token: token,
        userID: user.uid,
        email: user.email,
      },
    }
  } catch (error) {
    return { err: error instanceof Error ? error : new Error(String(error)) }
  }
}
