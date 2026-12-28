import type { User } from "firebase/auth"
import { getActiveAuth } from "@/lib/firebase"
import type { Result } from "@/types/common"
import { getErrorCode } from "@/types/errors"

/**
 * "Confirm it's you" for steps that need a recent sign-in.
 *
 * The server decides: it answers `recent_sign_in_required` and changes nothing.
 * Then the person signs in again without leaving the page, and the step runs
 * once more. `ConfirmIdentityHost` shows the dialog.
 */

/** The person closed the dialog. Nothing was changed, so don't show an error. */
export class ConfirmCancelledError extends Error {
  constructor() {
    super("Confirmation cancelled")
    this.name = "ConfirmCancelledError"
  }
}

/** Resolves with the user to act as after the confirmation, or null. */
type Ask = (user: User) => Promise<User | null>

let ask: Ask | null = null

export function setConfirmIdentityHandler(handler: Ask): () => void {
  ask = handler
  return () => {
    if (ask === handler) ask = null
  }
}

const needsConfirmation = (error: unknown) =>
  getErrorCode(error) === "recent_sign_in_required"

/**
 * Runs `step`, and once more after a confirmation if the server asks for one.
 * Both times it acts as `user`, or as the account that is active now: pass the
 * given user on to every request, so that switching accounts can't move the
 * step to another one. Signing in again can replace the user object.
 */
export async function withConfirmation<T>(
  step: (user: User | undefined) => Promise<T>,
  user: User | undefined = getActiveAuth().currentUser ?? undefined
): Promise<T> {
  try {
    return await step(user)
  } catch (error) {
    if (!needsConfirmation(error) || !ask || !user) throw error
    const confirmed = await ask(user).catch(() => {
      // The dialog couldn't open. The refusal says what to do instead.
      throw error
    })
    if (confirmed?.uid !== user.uid) throw new ConfirmCancelledError()
    return step(confirmed)
  }
}

/** `withConfirmation` for calls that return their error. */
export async function withConfirmationResult<T>(
  step: (user: User | undefined) => Promise<Result<T>>,
  user?: User
): Promise<Result<T>> {
  try {
    return await withConfirmation(async (as) => {
      const result = await step(as)
      if (needsConfirmation(result.err)) throw result.err
      return result
    }, user)
  } catch (error) {
    return { err: error instanceof Error ? error : new Error(String(error)) }
  }
}
