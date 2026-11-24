import { type Accessor, createSignal } from "solid-js"
import { type BittensorStatus, fetchBittensorStatus } from "@/api/bittensorAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import { bittensorSignInSurface } from "@/lib/bittensorSignIn"

const STATUS_TTL_MS = 60_000
const OFF: BittensorStatus = { enabled: false, instantStart: false }

let cached: {
  base: string
  at: number
  answer: Promise<BittensorStatus>
} | null = null

/**
 * One status probe per API host per minute, shared by every mount: the
 * wallet button and Desktop instant start read the same answer.
 */
export function bittensorStatus(): Promise<BittensorStatus> {
  const base = getAPIBaseURL()
  if (
    !cached ||
    cached.base !== base ||
    Date.now() - cached.at > STATUS_TTL_MS
  ) {
    const entry = {
      base,
      at: Date.now(),
      answer: fetchBittensorStatus().catch(() => {
        if (cached === entry) cached = null
        return OFF
      }),
    }
    cached = entry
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
  if (surface)
    void bittensorStatus().then((status) => setEnabled(status.enabled))
  return () => surface && enabled()
}

/** Tests: forget the cached answer. */
export function resetBittensorSignInStatus(): void {
  cached = null
}
