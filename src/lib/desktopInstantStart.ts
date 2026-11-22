import { ACCOUNT_SESSIONS_STORAGE_KEY } from "@/lib/authStorageKeys"
import type { DesktopWalletStatus } from "@/lib/bittensorSignIn"

/**
 * When Desktop instant start (DITTO-3077) may run by itself: once, on the
 * desktop app's first launch on a computer where no Ditto account was ever
 * signed in. Everywhere else it waits for the person to press it.
 *
 * Several independent signs, because getting this wrong signs a returning
 * person into a brand-new account:
 * - the desktop says this launch is its first, and no key exists yet;
 * - nothing in this window's storage shows an earlier sign-in (the marker
 *   below, the account roster, a Firebase session, accepted Terms);
 * - it has not already been tried.
 *
 * `ditto.auth.*` keys survive sign-out (useAuth clearLogoutStorage), and the
 * sessionStorage copies survive the `localStorage.clear()` that declining
 * the Terms does, so neither path can re-trigger it.
 */

const SIGNED_IN_KEY = "ditto.auth.deviceSignedIn.v1"
const AUTO_ATTEMPTED_KEY = "ditto.auth.instantStartAuto.v1"

let attemptedThisLoad = false

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key)
  } catch {
    return null
  }
}

function write(key: string): void {
  for (const storage of [() => localStorage, () => sessionStorage]) {
    try {
      storage().setItem(key, "1")
    } catch {
      // Storage may be unavailable; the in-memory guard still holds.
    }
  }
}

const marked = (key: string) =>
  read(() => localStorage, key) === "1" ||
  read(() => sessionStorage, key) === "1"

/** Called whenever an account is signed in on this device. */
export function markDeviceSignedIn(): void {
  write(SIGNED_IN_KEY)
}

/** Whether anything here shows that an account was signed in before. */
export function deviceHasSignedIn(): boolean {
  if (marked(SIGNED_IN_KEY)) return true
  if (read(() => localStorage, "hasSeenTOS") !== null) return true
  const roster = read(() => localStorage, ACCOUNT_SESSIONS_STORAGE_KEY)
  if (roster) {
    try {
      const accounts = JSON.parse(roster) as unknown
      if (Array.isArray(accounts) && accounts.length > 0) return true
    } catch {
      // An unreadable roster still means something was stored.
      return true
    }
  }
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      if (localStorage.key(index)?.startsWith("firebase:authUser:")) return true
    }
  } catch {
    // Unreadable storage proves nothing either way; the other checks stand.
  }
  return false
}

export function shouldAutoStartInstantStart(
  wallet: DesktopWalletStatus | null
): boolean {
  return (
    wallet !== null &&
    wallet.available &&
    wallet.freshInstall &&
    !wallet.hasWallet &&
    !attemptedThisLoad &&
    !marked(AUTO_ATTEMPTED_KEY) &&
    !deviceHasSignedIn()
  )
}

/** Recorded before the attempt starts, so a failure is not retried by itself. */
export function markInstantStartAutoAttempted(): void {
  attemptedThisLoad = true
  write(AUTO_ATTEMPTED_KEY)
}

/** Tests: forget the in-memory guard. */
export function resetInstantStartAutoForTests(): void {
  attemptedThisLoad = false
}
