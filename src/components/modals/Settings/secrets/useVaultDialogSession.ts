import { createEffect, onCleanup, untrack } from "solid-js"

export interface VaultDialogToken {
  session: number
  owner: string | undefined
}

export interface VaultDialogSession {
  /** Advance the session counter so any in-flight mutation becomes stale. */
  bump: () => number
  /** Snapshot the current session id and signed-in owner before a mutation. */
  capture: () => VaultDialogToken
  /** True only when neither the dialog session nor the signed-in owner changed. */
  isCurrent: (token: VaultDialogToken) => boolean
}

/**
 * Tracks a modal dialog's open session separately from its auth owner.
 *
 * Resets form state once when the dialog opens or closes. If auth identity has
 * not resolved yet when the dialog opens (`uid === undefined`), the first
 * resolved UID is recorded without resetting user input; any later owner change
 * resets and closes the dialog so passphrases and one-time recovery codes never
 * cross accounts.
 */
export function useVaultDialogSession(options: {
  open: () => boolean
  uid: () => string | undefined
  onReset: () => void
  onOwnerChanged: () => void
  onUnmount?: () => void
}): VaultDialogSession {
  let session = 0
  let activeOwner: string | undefined
  let sessionStarted = false
  let ownerSeen = false

  const bump = () => ++session

  onCleanup(() => {
    session++
    options.onUnmount?.()
  })

  createEffect(
    () => [options.open(), options.uid()] as const,
    ([open, uid]) => {
      if (!open) {
        activeOwner = undefined
        sessionStarted = false
        ownerSeen = false
        session++
        options.onReset()
        return
      }
      if (!sessionStarted) {
        sessionStarted = true
        session++
        options.onReset()
      }
      if (!ownerSeen) {
        if (uid !== undefined) {
          activeOwner = uid
          ownerSeen = true
        }
        return
      }
      if (activeOwner !== uid) {
        activeOwner = uid
        session++
        options.onReset()
        options.onOwnerChanged()
      }
    }
  )

  return {
    bump,
    capture: () => ({
      session,
      owner: untrack(options.uid),
    }),
    isCurrent: (token) => {
      if (token.session !== session) return false
      const currentUid = untrack(options.uid)
      if (token.owner === undefined) {
        return !ownerSeen || currentUid === activeOwner
      }
      return token.owner === currentUid
    },
  }
}
