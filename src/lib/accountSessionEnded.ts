import type { DittoAccountSession } from "@/lib/firebase"

/**
 * A saved account could not be switched to because its Firebase session ended
 * (revoked or expired refresh token, signed out in another tab, evicted
 * storage) and the shared HeyDitto session could not restore it. The stale
 * entry has already been dropped; the user has to sign in to it again.
 */
export class AccountSessionEndedError extends Error {
  readonly account: DittoAccountSession

  constructor(account: DittoAccountSession) {
    super(`The saved session for account ${account.id} has ended`)
    this.name = "AccountSessionEndedError"
    this.account = account
  }
}
