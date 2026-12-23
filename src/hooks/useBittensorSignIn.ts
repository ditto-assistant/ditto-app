import { Capacitor } from "@capacitor/core"
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
} from "solid-js"
import {
  type BittensorIdentity,
  type BittensorStatus,
  fetchBittensorStatus,
  listBittensorIdentities,
} from "@/api/bittensorAuth"
import { getAPIBaseURL } from "@/firebaseConfig"
import {
  BITTENSOR_SIGN_IN_FLAG,
  bittensorSignInSurface,
} from "@/lib/bittensorSignIn"
import {
  type InjectedWalletInfo,
  listInjectedWallets,
  watchInjectedWallets,
} from "@/lib/bittensorWallet"
import { useAuth } from "@/hooks/useAuth"
import { useFeature } from "@/hooks/useFeatures"
import { isDesktopApp } from "@/lib/platform"

const STATUS_TTL_MS = 60_000
const OFF: BittensorStatus = {
  enabled: false,
  instantStart: false,
  mobileEnabled: false,
}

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
  const browser = !Capacitor.isNativePlatform() && !isDesktopApp()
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
 * - Native iOS/Android: only when `GET /api/v5/auth/bittensor/status` answers
 *   both `enabled: true` and `mobileEnabled: true` (`sign_in_with_bittensor` +
 *   `sign_in_with_bittensor_mobile`).
 * - Browser / PWA: only when a Substrate wallet extension is detected in
 *   `window.injectedWeb3` AND `GET /api/v5/auth/bittensor/status` answers
 *   enabled. Users without a wallet extension neither see the button nor
 *   trigger a status request.
 * - Desktop: gated by backend `enabled`.
 *
 * A plain cached probe rather than a query: the sign-in card renders outside
 * any data the query cache should persist, and a stale persisted "on" would
 * offer a button the backend then refuses.
 */
export function useBittensorSignInAvailable(): Accessor<boolean> {
  const native = Capacitor.isNativePlatform()
  const desktop = !native && isDesktopApp()
  const wallets = useInjectedBittensorWallets()
  const [status, setStatus] = createSignal<BittensorStatus>(OFF)
  let probed = false

  const probe = () => {
    if (probed) return
    probed = true
    void bittensorStatus().then(setStatus)
  }

  if (native || desktop) {
    probe()
  } else {
    // Solid 2 createEffect(compute, effect): compute tracks wallets, effect runs probe.
    createEffect(
      () => wallets().length > 0,
      (hasWallet) => {
        if (hasWallet) probe()
      }
    )
  }

  return () => {
    const current = status()
    if (native) return current.enabled && current.mobileEnabled
    if (desktop) return current.enabled
    return current.enabled && wallets().length > 0
  }
}

/** Tests: forget the cached answer. */
export function resetBittensorSignInStatus(): void {
  cached = null
}

/**
 * Signed-in account's active Bittensor `sign-in` coldkeys, fetched only on
 * Bittensor-capable surfaces when `sign_in_with_bittensor` (or `desktop_instant_start`)
 * is enabled. Returns an empty list otherwise without issuing a network call.
 */
export function useBittensorSignInIdentities(
  extraEnabled: Accessor<boolean> = () => true
): {
  identities: Accessor<BittensorIdentity[]>
  isPending: Accessor<boolean>
  isError: Accessor<boolean>
  refetch: () => void
} {
  const { user } = useAuth()
  const surface = bittensorSignInSurface()
  const signInEnabled = useFeature(BITTENSOR_SIGN_IN_FLAG)
  const instantStartEnabled = useFeature("desktop_instant_start")
  const enabled = () =>
    surface && (signInEnabled() || instantStartEnabled()) && extraEnabled()

  const [raw, setRaw] = createSignal<BittensorIdentity[]>([])
  const [pending, setPending] = createSignal(false)
  const [errored, setErrored] = createSignal(false)
  const [reloadTick, setReloadTick] = createSignal(0)
  let disposed = false
  let requestSeq = 0
  let lastUid = ""
  onCleanup(() => {
    disposed = true
  })

  createEffect(
    () => ({
      isEnabled: enabled(),
      uid: user()?.uid ?? "",
      tick: reloadTick(),
    }),
    ({ isEnabled, uid }) => {
      if (!isEnabled || !uid) {
        requestSeq += 1
        lastUid = ""
        setRaw([])
        setPending(false)
        setErrored(false)
        return
      }
      const seq = ++requestSeq
      if (lastUid !== uid) setRaw([])
      lastUid = uid
      setPending(true)
      setErrored(false)
      void listBittensorIdentities()
        .then((items) => {
          if (disposed || seq !== requestSeq) return
          setRaw(items)
          setErrored(false)
        })
        .catch(() => {
          if (disposed || seq !== requestSeq) return
          setErrored(true)
        })
        .finally(() => {
          if (!disposed && seq === requestSeq) setPending(false)
        })
    }
  )

  const identities = createMemo(() =>
    raw().filter((id) => id.kind === "sign-in")
  )

  return {
    identities,
    isPending: () => enabled() && pending(),
    isError: () => enabled() && errored(),
    refetch: () => setReloadTick((n) => n + 1),
  }
}
