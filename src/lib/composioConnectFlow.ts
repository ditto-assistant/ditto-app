/**
 * The browser half of Composio's hosted connection flow.
 *
 * Composio authorizes one toolkit per link — there is no provider API that
 * grants Gmail, Calendar and Drive in a single redirect. Connecting "all of
 * Google" is therefore a sequence of hosted flows, and the sequence has to
 * survive a hard browser constraint:
 *
 *   Once the popup reaches `accounts.google.com`, Cross-Origin-Opener-Policy
 *   severs it from the tab that opened it. The opener can no longer read
 *   `popup.closed`, navigate it, or close it — verified on a preview, where
 *   driving step two from the opener fails with "The current window does not
 *   have permission to navigate the target frame".
 *
 * So the popup drives itself. The run lives in `localStorage`, which both
 * windows share; the opener starts it and watches, and each time the hosted
 * flow lands back on Ditto's own callback page — inside that same popup — the
 * callback mints the next link and navigates itself. Self-navigation is always
 * permitted, and a window may always close itself.
 */

import { closeConnectionWindow } from "@/lib/connectionWindow"
import { isBundledDesktopOrigin } from "@/lib/connectorOAuth"
import {
  openDesktopBundledComposioConnectWindow,
  openDesktopExternalComposioConnectWindow,
} from "@/lib/desktopComposioConnect"
import {
  type ComposioConnectWindow,
  type NativeComposioConnectOptions,
  openNativeComposioConnectWindow,
} from "@/lib/nativeComposioConnect"
import { isDesktopApp, isNativePlatform } from "@/lib/platform"

export type { ComposioConnectWindow } from "@/lib/nativeComposioConnect"

export const COMPOSIO_CONNECTION_COMPLETE_KEY =
  "apps:composio-connection-complete"
export const COMPOSIO_CALLBACK_PARAM = "composio_connection"

/** Where the in-flight multi-app run lives, readable by both windows. */
export const COMPOSIO_BUNDLE_RUN_KEY = "apps:composio-bundle-run"

/**
 * A run older than this is treated as abandoned. Someone who closes the popup
 * mid-consent leaves a record nobody will ever advance; without an expiry it
 * would suppress the callback's self-close forever.
 */
const COMPOSIO_BUNDLE_RUN_TTL_MS = 15 * 60_000

export type ComposioBundleStatus = "running" | "done" | "cancelled"

export interface ComposioBundleRun {
  /** Monotonic run token that distinguishes runs started in the same ms. */
  runId?: string
  slugs: string[]
  /** Index of the toolkit whose hosted flow is open right now. */
  index: number
  connected: string[]
  failed: string[]
  /**
   * Steps the native app moved past without a successful catalog check that
   * they connected. Never counted as connected; the catalog decides.
   */
  unconfirmed: string[]
  status: ComposioBundleStatus
  startedAt: number
  updatedAt: number
}

const readStorage = (key: string): string | null => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

const writeStorage = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Storage is best effort; a run simply cannot span windows without it.
  }
}

const removeStorage = (key: string): void => {
  try {
    localStorage.removeItem(key)
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

export function readComposioBundleRun(
  now = Date.now()
): ComposioBundleRun | null {
  const raw = readStorage(COMPOSIO_BUNDLE_RUN_KEY)
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  const run = parsed as Partial<ComposioBundleRun>
  if (!Array.isArray(run.slugs) || run.slugs.length === 0) return null
  if (typeof run.startedAt !== "number") return null
  if (now - run.startedAt > COMPOSIO_BUNDLE_RUN_TTL_MS) return null
  return {
    ...(typeof run.runId === "string" && run.runId.length > 0
      ? { runId: run.runId }
      : {}),
    slugs: run.slugs,
    index: typeof run.index === "number" ? run.index : 0,
    connected: Array.isArray(run.connected) ? run.connected : [],
    failed: Array.isArray(run.failed) ? run.failed : [],
    unconfirmed: Array.isArray(run.unconfirmed) ? run.unconfirmed : [],
    status:
      run.status === "done" || run.status === "cancelled"
        ? run.status
        : "running",
    startedAt: run.startedAt,
    updatedAt:
      typeof run.updatedAt === "number" ? run.updatedAt : run.startedAt,
  }
}

export function writeComposioBundleRun(
  run: ComposioBundleRun,
  now = Date.now()
): ComposioBundleRun {
  const stamped = { ...run, updatedAt: now }
  writeStorage(COMPOSIO_BUNDLE_RUN_KEY, JSON.stringify(stamped))
  return stamped
}

export function clearComposioBundleRun(): void {
  removeStorage(COMPOSIO_BUNDLE_RUN_KEY)
}

let nextComposioBundleRunSeq = 0

export function newComposioBundleRun(
  slugs: string[],
  now = Date.now()
): ComposioBundleRun {
  nextComposioBundleRunSeq += 1
  return {
    runId: `${now}-${nextComposioBundleRunSeq}`,
    slugs,
    index: 0,
    connected: [],
    failed: [],
    unconfirmed: [],
    status: "running",
    startedAt: now,
    updatedAt: now,
  }
}

function isSameActiveBundleRun(
  live: ComposioBundleRun | null,
  expected: ComposioBundleRun
): live is ComposioBundleRun {
  if (!live || live.status !== "running") return false
  if (live.startedAt !== expected.startedAt || live.index !== expected.index) {
    return false
  }
  if (expected.runId && live.runId !== expected.runId) return false
  return true
}

export function cancelComposioBundleRun(now = Date.now()): void {
  const run = readComposioBundleRun(now)
  if (!run || run.status !== "running") return
  writeComposioBundleRun({ ...run, status: "cancelled" }, now)
}

export const composioBundleRunActive = (now = Date.now()): boolean =>
  readComposioBundleRun(now)?.status === "running"

/** The toolkit whose consent screen is showing, for progress copy. */
export const composioBundleCurrentSlug = (
  run: ComposioBundleRun
): string | undefined => run.slugs[run.index]

/**
 * Announce a finished hosted flow to other windows. The value must change every
 * time: browsers skip the `storage` event when a key is rewritten with the
 * value it already had, and two steps of one run can finish in the same
 * millisecond.
 */
export function signalComposioConnectionComplete(
  target: Window = window
): void {
  const connectionId = new URL(target.location.href).searchParams.get(
    "composio_reconnect_id"
  )
  const completed = {
    completedAt: Date.now(),
    nonce: `${new Date().toISOString()}:${Math.random().toString(36).slice(2)}`,
    ...(connectionId ? { connectionId } : {}),
  }
  writeStorage(COMPOSIO_CONNECTION_COMPLETE_KEY, JSON.stringify(completed))
  try {
    const channel = new BroadcastChannel(COMPOSIO_CONNECTION_COMPLETE_KEY)
    channel.postMessage(completed)
    channel.close()
  } catch {
    /* Storage remains the fallback on older browsers. */
  }
}

/** Subscribes to connection completions and bundle-run progress. */
export function onComposioConnectionComplete(
  listener: (connectionId?: string) => void
): () => void {
  const handle = (event: StorageEvent) => {
    if (
      event.key !== COMPOSIO_CONNECTION_COMPLETE_KEY &&
      event.key !== COMPOSIO_BUNDLE_RUN_KEY
    ) {
      return
    }
    let connectionId: string | undefined
    if (event.key === COMPOSIO_CONNECTION_COMPLETE_KEY && event.newValue) {
      try {
        const value: unknown = JSON.parse(event.newValue)
        if (
          value &&
          typeof value === "object" &&
          "connectionId" in value &&
          typeof value.connectionId === "string"
        )
          connectionId = value.connectionId
      } catch {
        /* Legacy callbacks carry only a timestamp. */
      }
    }
    listener(connectionId)
  }
  window.addEventListener("storage", handle)
  return () => window.removeEventListener("storage", handle)
}

/**
 * Opens the hosted-flow window inside the click's own call stack so popup
 * blockers recognize it as user-initiated. The URL is assigned later, once the
 * backend has minted a link.
 *
 * The native app has no popups — WKWebView returns null from `window.open` —
 * so there the handle presents the minted link in the in-app or system
 * browser instead (see nativeComposioConnect). Returns null only when a web
 * browser blocked the popup.
 */
export interface ComposioConnectPopupOptions extends NativeComposioConnectOptions {
  /**
   * On Ditto Desktop (Electron), open the authorization URL in the user's
   * default system browser instead of an embedded BrowserWindow so OS passkey
   * / Touch ID prompts work natively. Opt-in per connector behind feature flag.
   */
  useDesktopSystemBrowser?: boolean
  onDesktopOpenFailed?: () => void
}

export function openComposioConnectPopup(
  scope: string,
  options?: ComposioConnectPopupOptions
): ComposioConnectWindow | null {
  if (isNativePlatform()) return openNativeComposioConnectWindow(scope, options)
  if (options?.useDesktopSystemBrowser && isDesktopApp()) {
    const useBundledFallback =
      isBundledDesktopOrigin() && Boolean(window.dittoDesktop?.oauth?.authorize)
    return openDesktopExternalComposioConnectWindow({
      onReturn: options.onReturn,
      onOpenFailed: options.onDesktopOpenFailed,
      fallbackToBundledPopup: useBundledFallback,
      ...(!useBundledFallback && !isBundledDesktopOrigin()
        ? {
            fallbackToWebPopup: (url: string) => {
              const popup = window.open(
                url,
                `ditto-composio-connect-${window.location.host}-${scope}`,
                "popup,width=560,height=760"
              )
              if (!popup) return null
              try {
                popup.opener = null
              } catch {
                // Some embedded browsers expose opener as read-only.
              }
              return popup
            },
          }
        : {}),
    })
  }
  if (isBundledDesktopOrigin()) {
    return openDesktopBundledComposioConnectWindow({
      onReturn: options?.onReturn,
    })
  }
  const popup = window.open(
    "",
    `ditto-composio-connect-${window.location.host}-${scope}`,
    "popup,width=560,height=760"
  )
  if (!popup) return null
  try {
    popup.opener = null
  } catch {
    // Some embedded browsers expose opener as read-only.
  }
  return popup
}

export type ComposioBundleStepState =
  | "queued"
  | "connecting"
  | "connected"
  | "failed"
  | "unconfirmed"
  | "stopped"

/**
 * Progress for one toolkit, derived from the shared run record rather than
 * held in the dialog — the window making progress is not the window rendering
 * it.
 */
export function composioBundleStepStates(
  run: ComposioBundleRun
): Record<string, ComposioBundleStepState> {
  const states: Record<string, ComposioBundleStepState> = {}
  for (const [index, slug] of run.slugs.entries()) {
    if (run.connected.includes(slug)) states[slug] = "connected"
    else if (run.failed.includes(slug)) states[slug] = "failed"
    else if (run.unconfirmed.includes(slug)) states[slug] = "unconfirmed"
    else if (run.status !== "running") states[slug] = "stopped"
    else if (index === run.index) states[slug] = "connecting"
    else states[slug] = "queued"
  }
  return states
}

export interface ComposioLinkNavigator {
  /**
   * Mints the hosted link for one toolkit and returns its redirect URL. `run`
   * is the run the link belongs to, so the attempt it starts can be tagged
   * with it (see releaseComposioAppAuthorizations).
   */
  mintLink: (slug: string, run: ComposioBundleRun) => Promise<string>
  navigate: (url: string) => void
  close: () => void
}

/**
 * Sends the window at `run.index` to its hosted flow, skipping toolkits whose
 * link will not mint.
 *
 * A refused link is recorded and the run moves on: one unavailable toolkit must
 * not cost someone the other nine consents. When nothing is left to authorize
 * the run is finished and the window closes itself.
 */
async function authorizeFromIndex(
  run: ComposioBundleRun,
  navigator: ComposioLinkNavigator
): Promise<ComposioBundleRun> {
  let current = run
  while (current.index < current.slugs.length) {
    if (current.status !== "running") break
    const slug = current.slugs[current.index]
    const hadStoredRun = readComposioBundleRun() !== null
    try {
      const url = await navigator.mintLink(slug, current)
      // TLA+ invNoNavigateAfterCancelOrSuperseded: beginRun(1) -> cancelRun
      // (or beginRun(2)) -> mint1Resolve navigated a cancelled/superseded run.
      if (hadStoredRun) {
        const live = readComposioBundleRun()
        if (!isSameActiveBundleRun(live, current)) {
          return live ?? current
        }
      }
      navigator.navigate(url)
      return current
    } catch {
      // TLA+ invCancelledRunNeverResurrected / invStaleWorkerNeverClobbersNewRun:
      // beginRun(1) -> cancelRun (or beginRun(2)) -> mint1Reject overwrote
      // storage from stale `current` and called navigator.close().
      if (hadStoredRun) {
        const live = readComposioBundleRun()
        if (!isSameActiveBundleRun(live, current)) {
          return live ?? current
        }
      }
      current = writeComposioBundleRun({
        ...current,
        failed: [...current.failed, slug],
        index: current.index + 1,
      })
    }
  }
  const finished = writeComposioBundleRun({
    ...current,
    status: current.status === "running" ? "done" : current.status,
  })
  navigator.close()
  return finished
}

/**
 * Starts a run from the tab the person clicked in. Only the first hop is driven
 * from here — after that the popup is cross-origin and unreachable.
 */
export function beginComposioBundleRun(
  slugs: string[],
  navigator: ComposioLinkNavigator
): Promise<ComposioBundleRun> {
  return authorizeFromIndex(
    writeComposioBundleRun(newComposioBundleRun(slugs)),
    navigator
  )
}

/**
 * Runs in the popup after Composio redirects back to Ditto, and advances the
 * run from inside the window that owns it.
 *
 * Returns the run it advanced, or null when this page load was not a callback
 * or no run is in flight — in which case the caller handles it as a single
 * connection.
 */
export async function resumeComposioBundleRun(
  navigator: ComposioLinkNavigator,
  now = Date.now(),
  outcome: "connected" | "unconfirmed" = "connected"
): Promise<ComposioBundleRun | null> {
  const run = readComposioBundleRun(now)
  if (!run) return null
  if (run.status !== "running") {
    clearComposioBundleRun()
    navigator.close()
    return run
  }
  const slug = run.slugs[run.index]
  // On the web the callback carries no toolkit identity, so the step that just
  // finished is recorded optimistically. The catalog refetch behind the dialog
  // is what actually decides what is connected. The native app passes
  // "unconfirmed" when it could not check, so that step is never reported as
  // a connection.
  const advanced = writeComposioBundleRun({
    ...run,
    connected:
      slug && outcome === "connected"
        ? [...run.connected, slug]
        : run.connected,
    unconfirmed:
      slug && outcome === "unconfirmed"
        ? [...run.unconfirmed, slug]
        : run.unconfirmed,
    index: run.index + 1,
  })
  return authorizeFromIndex(advanced, navigator)
}

/**
 * Advances a run from the native app after one of its browser sheets returns.
 *
 * On the web the callback page proves a step finished. In the native app the
 * sheet's return proves nothing: the system browser Google needs reports a
 * cancelled consent and a finished one the same way. So `isConnected` asks
 * the backend: `true` advances, `false` (a successful check that found no
 * connection) means the person left the consent screen and stops the run
 * instead of recording a connection that does not exist, and `undefined` (the
 * check itself failed) advances but records the step as unconfirmed, never as
 * connected.
 */
export async function resumeNativeComposioBundleRun(
  navigator: ComposioLinkNavigator,
  isConnected: (slug: string) => Promise<boolean | undefined>,
  now = Date.now()
): Promise<ComposioBundleRun | null> {
  const run = readComposioBundleRun(now)
  if (!run || run.status !== "running") return run
  const slug = run.slugs[run.index]
  const confirmed = slug
    ? await isConnected(slug).catch(() => undefined)
    : undefined
  const current = readComposioBundleRun()
  // The person may have stopped the run, or started another (even in the same
  // millisecond), while the check was in flight; this answer belongs to `run`.
  if (!isSameActiveBundleRun(current, run)) return current
  // Only a successful answer of "not connected" stops the run. A check that
  // could not complete is no evidence of a dismissal either way, so the step
  // advances as unconfirmed and the catalog refresh decides what is connected.
  if (confirmed === false) {
    const stopped = writeComposioBundleRun({ ...current, status: "cancelled" })
    navigator.close()
    return stopped
  }
  return resumeComposioBundleRun(
    navigator,
    Date.now(),
    confirmed === true ? "connected" : "unconfirmed"
  )
}

/**
 * The callback page. Returns true when this page load was a connection
 * callback, in which case the caller must not treat it as a normal mount.
 */
export function isComposioCallbackPage(target: Window = window): boolean {
  return (
    new URL(target.location.href).searchParams.get(COMPOSIO_CALLBACK_PARAM) ===
    "complete"
  )
}

/**
 * Finishes a single-app hosted flow the moment its callback page loads, before
 * sign-in, routing or Settings have rendered.
 *
 * Nothing about one app's completion needs the signed-in app: the opener only
 * needs the completion signal, and the window only needs to close. Waiting for
 * Settings › Apps to mount inside the popup made both depend on everything in
 * between — a narrow cold load once routed the popup to a new chat instead, so
 * it never signalled and never closed (DITTO-1937, DITTO-1818).
 *
 * A multi-app run still in progress is left to the Apps surface: minting its
 * next link needs the signed-in client. Returns true when it handled the page.
 */
export function finishComposioCallbackEarly(
  target: Window = window,
  now = Date.now()
): boolean {
  if (!isComposioCallbackPage(target)) return false
  const run = readComposioBundleRun(now)
  if (run?.status === "running") return false
  // A run the person stopped from the dialog ends with this window, as
  // resumeComposioBundleRun would have ended it.
  if (run) clearComposioBundleRun()
  signalComposioConnectionComplete(target)
  clearComposioCallbackParam(target)
  closeConnectionWindow(target)
  return true
}

/**
 * Clears the callback marker so a refresh does not replay completion logic. A
 * popup closes instead; a normal tab cannot close itself and stays on Apps.
 */
export function clearComposioCallbackParam(target: Window = window): void {
  const cleanURL = new URL(target.location.href)
  cleanURL.searchParams.delete(COMPOSIO_CALLBACK_PARAM)
  cleanURL.searchParams.delete("composio_reconnect_id")
  target.history.replaceState(
    target.history.state,
    "",
    `${cleanURL.pathname}${cleanURL.search}${cleanURL.hash}`
  )
}

/**
 * `/settings/apps?connect=<app>` asks the person to connect one app in their
 * own account. The Router links here when an endpoint requires each caller to
 * bring that app (a Jira that acts as them rather than as a shared account).
 *
 * It only opens that app's connection panel. The hosted flow needs a popup, and
 * a popup needs the person's own click, so a link cannot start it alone.
 */
export const COMPOSIO_CONNECT_PARAM = "connect"

const CONNECT_SLUG = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/

/** The app this page load was asked to connect, or "" when none or malformed. */
export function readComposioConnectParam(target: Window = window): string {
  const raw = new URL(target.location.href).searchParams.get(
    COMPOSIO_CONNECT_PARAM
  )
  return normalizeConnectSlug(raw)
}

export function normalizeConnectSlug(raw: string | null | undefined): string {
  const slug = (raw ?? "").trim().toLowerCase()
  return slug.length <= 64 && CONNECT_SLUG.test(slug) ? slug : ""
}

/** Drops the request so a refresh or a back navigation does not reopen it. */
export function clearComposioConnectParam(target: Window = window): void {
  const cleanURL = new URL(target.location.href)
  if (!cleanURL.searchParams.has(COMPOSIO_CONNECT_PARAM)) return
  cleanURL.searchParams.delete(COMPOSIO_CONNECT_PARAM)
  target.history.replaceState(
    target.history.state,
    "",
    `${cleanURL.pathname}${cleanURL.search}${cleanURL.hash}`
  )
}

/**
 * Whether a catalog app answers a connect request. A Router tool prefix is the
 * toolkit slug with underscores, so `google_calendar` also finds a
 * `google-calendar` slug.
 */
export function matchesComposioConnectSlug(
  appSlug: string,
  requested: string
): boolean {
  const normalize = (value: string) => value.toLowerCase().replace(/-/g, "_")
  return requested !== "" && normalize(appSlug) === normalize(requested)
}
