import { type Accessor, createSignal } from "solid-js"
import { fetchBittensorSignInEnabled } from "@/api/bittensorAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { bittensorSignInSurface } from "@/lib/bittensorSignIn"

const STATUS_TTL_MS = 60_000

let cached: { base: string; at: number; answer: Promise<boolean> } | null = null

/** One status probe per API host per minute, shared by every mount. */
function signInStatus(): Promise<boolean> {
  const base = getAPIBaseURL()
  if (
    !cached ||
    cached.base !== base ||
    Date.now() - cached.at > STATUS_TTL_MS
  ) {
    cached = {
      base,
      at: Date.now(),
      answer: fetchBittensorSignInEnabled().catch(() => false),
    }
  }
  return cached.answer
}

/**
 * Whether signed-out screens offer Sign in with Bittensor: this surface is
 * the web, the PWA or the desktop app (never native iOS/Android, which never
 * even asks), and the backend's `GET /api/v5/auth/bittensor/status` answers
 * enabled. That endpoint is a 404 while the `sign_in_with_bittensor` flag is
 * off, which reads as false, as does any failure. Keyed by API host so a
 * preview's `?apiBase=` override asks its own backend.
 *
 * A plain cached probe rather than a query: the sign-in card renders outside
 * any data the query cache should persist, and a stale persisted "on" would
 * offer a button the backend then refuses.
 */
export function useBittensorSignInAvailable(): Accessor<boolean> {
  const surface = bittensorSignInSurface()
  const [enabled, setEnabled] = createSignal(false)
  if (surface) void signInStatus().then((on) => setEnabled(on))
  return () => surface && enabled()
}

/** Tests: forget the cached answer. */
export function resetBittensorSignInStatus(): void {
  cached = null
}
