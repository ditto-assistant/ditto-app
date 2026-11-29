import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js"
import { type BittensorStatus, fetchBittensorStatus } from "@/api/bittensorAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  bittensorSignInSurface,
  isBittensorDesktopSurface,
} from "@/lib/bittensorSignIn"
import {
  type InjectedWalletInfo,
  listInjectedWallets,
  watchInjectedWallets,
} from "@/lib/bittensorWallet"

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
    cached = {
      base,
      at: Date.now(),
      answer: fetchBittensorStatus().catch(() => OFF),
    }
  }
  return cached.answer
}

/**
 * Passively tracks installed Substrate wallet extensions in browser mode
 * (`window.injectedWeb3`, e.g. Taostats, Talisman, SubWallet, Polkadot.js).
 * Never calls `enable()`, and stays empty on native mobile and desktop.
 */
export function useInjectedBittensorWallets(): Accessor<InjectedWalletInfo[]> {
  const browser = bittensorSignInSurface() && !isBittensorDesktopSurface()
  const [wallets, setWallets] = createSignal<InjectedWalletInfo[]>(
    browser ? listInjectedWallets() : []
  )
  if (browser) {
    const stop = watchInjectedWallets(setWallets, { emitInitial: false })
    onCleanup(stop)
  }
  return wallets
}

/**
 * Whether signed-out screens offer Sign in with TAO:
 * - Native iOS/Android: never (never probes the backend).
 * - Browser / PWA: only when a Substrate wallet extension is detected in
 *   `window.injectedWeb3` AND `GET /api/v5/auth/bittensor/status` answers
 *   enabled. Users without a wallet extension neither see the button nor
 *   trigger a status request.
 * - Desktop: unchanged (gated by backend status).
 *
 * A plain cached probe rather than a query: the sign-in card renders outside
 * any data the query cache should persist, and a stale persisted "on" would
 * offer a button the backend then refuses.
 */
export function useBittensorSignInAvailable(): Accessor<boolean> {
  const surface = bittensorSignInSurface()
  const desktop = isBittensorDesktopSurface()
  const wallets = useInjectedBittensorWallets()
  const [enabled, setEnabled] = createSignal(false)
  let probed = false

  const probe = () => {
    if (probed) return
    probed = true
    void bittensorStatus().then((status) => setEnabled(status.enabled))
  }

  if (surface && desktop) {
    probe()
  } else if (surface) {
    // Solid 2 createEffect(compute, effect): compute tracks wallets, effect runs probe.
    createEffect(
      () => wallets().length > 0,
      (hasWallet) => {
        if (hasWallet) probe()
      }
    )
  }

  return () => surface && enabled() && (desktop || wallets().length > 0)
}

/** Tests: forget the cached answer. */
export function resetBittensorSignInStatus(): void {
  cached = null
}
