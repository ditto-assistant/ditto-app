import { getApps } from "firebase/app"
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

/**
 * Checks Firebase's IndexedDB persistence (`firebaseLocalStorageDb`) used by
 * the Web SDK on desktop/Electron, where `localStorage` does not hold
 * `firebase:authUser:*` entries. Never creates the database if it is absent.
 */
const FIREBASE_SESSION_PROBE_TIMEOUT_MS = 1_500

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(fallback)
      }
    }, timeoutMs)
    promise.then(
      (value) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(value)
        }
      },
      () => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(fallback)
        }
      }
    )
  })
}

async function hasIndexedDBFirebaseSession(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false
  try {
    if (typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases()
      if (!dbs.some((db) => db.name === "firebaseLocalStorageDb")) {
        return false
      }
    }
    return await new Promise<boolean>((resolve) => {
      let abortedUpgrade = false
      const request = indexedDB.open("firebaseLocalStorageDb")
      request.onupgradeneeded = () => {
        abortedUpgrade = true
        request.transaction?.abort()
      }
      // Treat a blocked database open conservatively (assume a session may
      // exist so auto-start refuses rather than hanging the card forever).
      request.onblocked = () => resolve(true)
      request.onerror = () => resolve(false)
      request.onsuccess = () => {
        const db = request.result
        if (
          abortedUpgrade ||
          !db.objectStoreNames.contains("firebaseLocalStorage")
        ) {
          db.close()
          resolve(false)
          return
        }
        try {
          const tx = db.transaction("firebaseLocalStorage", "readonly")
          const keysReq = tx.objectStore("firebaseLocalStorage").getAllKeys()
          keysReq.onsuccess = () => {
            const keys = Array.isArray(keysReq.result) ? keysReq.result : []
            db.close()
            resolve(
              keys.some(
                (key) =>
                  typeof key === "string" &&
                  key.startsWith("firebase:authUser:")
              )
            )
          }
          keysReq.onerror = () => {
            db.close()
            resolve(false)
          }
        } catch {
          db.close()
          resolve(false)
        }
      }
    })
  } catch {
    return false
  }
}

/**
 * Async version of `deviceHasSignedIn()` that also awaits Firebase Auth
 * restoration and probes IndexedDB (`firebaseLocalStorageDb`) on desktop.
 * Bounded by a timeout (failing closed to `true` on stall) so a blocked DB
 * or slow auth restoration never prevents the manual instant-start button
 * from rendering.
 */
export async function deviceHasSignedInAsync(): Promise<boolean> {
  if (deviceHasSignedIn()) return true
  const probe = async (): Promise<boolean> => {
    if (getApps().length > 0) {
      try {
        const { getActiveAuth } = await import("@/lib/firebase")
        const auth = getActiveAuth()
        if (typeof auth.authStateReady === "function") {
          await auth.authStateReady()
        }
        if (auth.currentUser) return true
      } catch {
        // Fall through to IndexedDB probe.
      }
    }
    return hasIndexedDBFirebaseSession()
  }
  return withTimeout(probe(), FIREBASE_SESSION_PROBE_TIMEOUT_MS, true)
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

export async function shouldAutoStartInstantStartAsync(
  wallet: DesktopWalletStatus | null
): Promise<boolean> {
  if (!shouldAutoStartInstantStart(wallet)) return false
  return !(await deviceHasSignedInAsync())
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
