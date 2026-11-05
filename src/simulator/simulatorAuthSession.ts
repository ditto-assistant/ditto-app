/**
 * Signed-in state shared by the simulator's two auth mocks (DITTO-2237).
 *
 * The simulator is normally signed in from the first frame, so the app's
 * sign-in → first load transition never runs in it. `?simSignedOut=1` starts
 * the page signed out: the real Login screen renders, and any sign-in call
 * (email/password, popup, credential) signs the fake user in and notifies
 * every auth listener, exactly as Firebase does after a real sign-in. The
 * flag lives in sessionStorage until that sign-in, so a reload before it
 * stays on the login screen. (`?signedOut=1` is different: it stays an
 * anonymous visitor for the login-screen harnesses.)
 *
 * Read ONCE at module load: the router rewrites the URL during startup, so a
 * lazy read of the query string finds it already gone.
 */

const STORAGE_KEY = "ditto.simulator.signedOut"

type Listener = (signedIn: boolean) => void

function readSignedOut(): boolean {
  if (typeof window === "undefined") return false
  const fromQuery = new URLSearchParams(window.location.search).get(
    "simSignedOut"
  )
  try {
    if (fromQuery !== null) {
      const value = fromQuery === "1" || fromQuery === "true"
      if (value) window.sessionStorage.setItem(STORAGE_KEY, "1")
      else window.sessionStorage.removeItem(STORAGE_KEY)
      return value
    }
    return window.sessionStorage.getItem(STORAGE_KEY) === "1"
  } catch {
    return fromQuery === "1" || fromQuery === "true"
  }
}

let signedOut = readSignedOut()
// Only a tab that started signed out follows sign-out back to the Login
// screen; the default simulator stays signed in, as its harnesses expect.
// Kept for the tab, so a reload after signing in still signs out.
const FLOW_KEY = "ditto.simulator.signInFlow"
const followsSignOut = (() => {
  try {
    if (signedOut) window.sessionStorage.setItem(FLOW_KEY, "1")
    return signedOut || window.sessionStorage.getItem(FLOW_KEY) === "1"
  } catch {
    return signedOut
  }
})()
const listeners = new Set<Listener>()

export function simulatorSignedIn(): boolean {
  return !signedOut
}

/** Sign the fake user in and tell every listener, as a real sign-in does. */
export function simulatorSignIn(): void {
  if (simulatorSignedIn()) return
  signedOut = false
  try {
    window.sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage blocked: the in-memory state still signs this page in.
  }
  for (const listener of [...listeners]) listener(true)
}

/** Sign the fake user out again (only on a `?simSignedOut=1` page). */
export function simulatorSignOut(): void {
  if (!followsSignOut || signedOut) return
  signedOut = true
  try {
    window.sessionStorage.setItem(STORAGE_KEY, "1")
  } catch {
    // Storage blocked: the in-memory state still signs this page out.
  }
  for (const listener of [...listeners]) listener(false)
}

export function onSimulatorAuthChange(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
