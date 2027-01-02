import type { User } from "firebase/auth"
import { getActiveAuth } from "@/lib/firebase"
import type { Result } from "@/types/common"
import { getErrorCode } from "@/types/errors"

/**
 * "Confirm it's you" for steps that need a recent sign-in or a passkey.
 *
 * The server decides: it answers `recent_sign_in_required` and changes nothing.
 * Then the person signs in again or uses a passkey without leaving the page,
 * and the step runs once more. `ConfirmIdentityHost` shows the dialog.
 */

/** What is confirmed, as the server names it. A passkey proof fits only one. */
export type ConfirmStep =
  | "account:sign-in-methods"
  | "account:merge"
  | "account:delete"
  | "account:export"
  | "profile:address"

/** Who confirmed, and the passkey proof if they used one. */
export type Confirmed = { user: User; passkeyProof?: string }

/** The header that carries a passkey proof, for the request that needs it. */
export const passkeyProofHeaders = (passkeyProof?: string) =>
  passkeyProof ? { "X-Ditto-Passkey-Proof": passkeyProof } : undefined

/** The person closed the dialog. Nothing was changed, so don't show an error. */
export class ConfirmCancelledError extends Error {
  constructor() {
    super("Confirmation cancelled")
    this.name = "ConfirmCancelledError"
  }
}

/** Resolves with who confirmed, or null when they closed the dialog. */
type Ask = (user: User, step: ConfirmStep) => Promise<Confirmed | null>

let ask: Ask | null = null

export function setConfirmIdentityHandler(handler: Ask): () => void {
  ask = handler
  return () => {
    if (ask === handler) ask = null
  }
}

const needsConfirmation = (error: unknown) =>
  getErrorCode(error) === "recent_sign_in_required"

type Run<T> = (user: User | undefined, passkeyProof?: string) => Promise<T>

/**
 * Runs `run`, and once more after a confirmation if the server asks for one.
 * Both times it acts as `user`, or as the account that is active now: pass the
 * given user on to every request, so that switching accounts can't move the
 * step to another one. Signing in again can replace the user object. A passkey
 * proof works once: send it with the first request that needs the confirmation.
 */
export async function withConfirmation<T>(
  step: ConfirmStep,
  run: Run<T>,
  user: User | undefined = getActiveAuth().currentUser ?? undefined
): Promise<T> {
  try {
    return await run(user)
  } catch (error) {
    if (!needsConfirmation(error) || !ask || !user) throw error
    const confirmed = await ask(user, step).catch(() => {
      // The dialog couldn't open. The refusal says what to do instead.
      throw error
    })
    if (confirmed?.user.uid !== user.uid) throw new ConfirmCancelledError()
    return run(confirmed.user, confirmed.passkeyProof)
  }
}

/** `withConfirmation` for calls that return their error. */
export async function withConfirmationResult<T>(
  step: ConfirmStep,
  run: Run<Result<T>>,
  user?: User
): Promise<Result<T>> {
  try {
    return await withConfirmation(
      step,
      async (as, passkeyProof) => {
        const result = await run(as, passkeyProof)
        if (needsConfirmation(result.err)) throw result.err
        return result
      },
      user
    )
  } catch (error) {
    return { err: error instanceof Error ? error : new Error(String(error)) }
  }
}
