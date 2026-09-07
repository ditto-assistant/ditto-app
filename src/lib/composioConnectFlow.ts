/**
 * The browser half of Composio's hosted connection flow.
 *
 * Composio authorizes one toolkit per link — there is no provider API that
 * grants Gmail, Calendar and Drive in a single redirect. A "connect all of
 * Google" experience is therefore a sequence of hosted flows, and the only way
 * to run it without a popup blocker killing step two is to keep the window
 * opened by the user's click alive across every step. That is what this module
 * coordinates: the popup, the callback page that lands back on our origin, and
 * the run that walks a list of toolkits through both.
 */

export const COMPOSIO_CONNECTION_COMPLETE_KEY =
  "apps:composio-connection-complete"
export const COMPOSIO_CALLBACK_PARAM = "composio_connection"

/**
 * Set while a bundle run owns the popup. The callback page reads it to decide
 * whether to close itself (single connect) or stay open for the next toolkit.
 */
const COMPOSIO_BUNDLE_RUN_KEY = "apps:composio-bundle-run"

/**
 * A crashed tab can leave the flag behind. Past this age the callback page
 * ignores it and closes itself, so a stale marker can never strand popups.
 */
const COMPOSIO_BUNDLE_RUN_TTL_MS = 15 * 60_000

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
    // Storage is optional: the opener also polls the popup for closure.
  }
}

const removeStorage = (key: string): void => {
  try {
    localStorage.removeItem(key)
  } catch {
    // Nothing to clean up when storage is unavailable.
  }
}

export function setComposioBundleRunActive(active: boolean): void {
  if (active) {
    writeStorage(COMPOSIO_BUNDLE_RUN_KEY, String(Date.now()))
    return
  }
  removeStorage(COMPOSIO_BUNDLE_RUN_KEY)
}

export function composioBundleRunActive(now = Date.now()): boolean {
  const raw = readStorage(COMPOSIO_BUNDLE_RUN_KEY)
  if (!raw) return false
  const startedAt = Number(raw)
  if (!Number.isFinite(startedAt)) return false
  return now - startedAt < COMPOSIO_BUNDLE_RUN_TTL_MS
}

/**
 * Announce a finished hosted flow to the tab that opened it. The value must
 * change every time: browsers skip the `storage` event when a key is rewritten
 * with the value it already had, and two connections in one bundle can easily
 * complete inside the same millisecond.
 */
export function signalComposioConnectionComplete(): void {
  writeStorage(
    COMPOSIO_CONNECTION_COMPLETE_KEY,
    `${new Date().toISOString()}:${Math.random().toString(36).slice(2)}`
  )
}

/**
 * Runs in the popup after Composio redirects back to Ditto. Returns true when
 * this page load was a connection callback.
 */
export function completeComposioCallbackPage(target: Window = window): boolean {
  const callback = new URL(target.location.href).searchParams.get(
    COMPOSIO_CALLBACK_PARAM
  )
  if (callback !== "complete") return false

  signalComposioConnectionComplete()

  // During a bundle run the opener drives this same window to the next
  // toolkit, so closing here would end the run after its first app.
  if (!composioBundleRunActive()) target.close()

  // A normal browser tab cannot close itself. Leave it on the Apps page but
  // remove the callback marker so refreshes do not repeat completion logic.
  const cleanURL = new URL(target.location.href)
  cleanURL.searchParams.delete(COMPOSIO_CALLBACK_PARAM)
  target.history.replaceState(
    target.history.state,
    "",
    `${cleanURL.pathname}${cleanURL.search}${cleanURL.hash}`
  )
  return true
}

/** Subscribes to completion signals from popups opened by this tab. */
export function onComposioConnectionComplete(listener: () => void): () => void {
  const handle = (event: StorageEvent) => {
    if (event.key !== COMPOSIO_CONNECTION_COMPLETE_KEY) return
    listener()
  }
  window.addEventListener("storage", handle)
  return () => window.removeEventListener("storage", handle)
}

/**
 * Opens the hosted-flow window inside the click's own call stack so popup
 * blockers recognize it as user-initiated. The URL is assigned later, once the
 * backend has minted a link.
 */
export function openComposioConnectPopup(scope: string): Window | null {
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
  | "stopped"

export interface ComposioConnectPopup {
  readonly closed: boolean
  navigate(url: string): void
  close(): void
}

export const browserConnectPopup = (popup: Window): ComposioConnectPopup => ({
  get closed() {
    return popup.closed
  },
  navigate(url: string) {
    popup.location.href = url
  },
  close() {
    popup.close()
  },
})

export interface SequentialConnectOptions {
  slugs: string[]
  popup: ComposioConnectPopup
  /** Mints the hosted link for one toolkit and returns its redirect URL. */
  connect: (slug: string) => Promise<string>
  /** Resolves when the popup reports a finished flow, or is interrupted. */
  awaitCompletion: (slug: string) => Promise<"completed" | "interrupted">
  onState?: (slug: string, state: ComposioBundleStepState) => void
}

export interface SequentialConnectResult {
  connected: string[]
  failed: string[]
  stopped: string[]
}

/**
 * Walks a list of toolkits through the hosted flow in one popup.
 *
 * A failed link is not fatal: the run reports it and moves to the next app, so
 * one unavailable toolkit cannot cost the user the other nine consents. A
 * closed popup or a cancelled run is fatal, because both mean the person
 * stopped, and every remaining app is reported as stopped rather than failed.
 */
export async function connectComposioAppsInSequence(
  options: SequentialConnectOptions
): Promise<SequentialConnectResult> {
  const result: SequentialConnectResult = {
    connected: [],
    failed: [],
    stopped: [],
  }
  setComposioBundleRunActive(true)
  try {
    for (const [index, slug] of options.slugs.entries()) {
      if (options.popup.closed) {
        result.stopped = options.slugs.slice(index)
        break
      }
      options.onState?.(slug, "connecting")

      let redirectUrl: string
      try {
        redirectUrl = await options.connect(slug)
      } catch {
        options.onState?.(slug, "failed")
        result.failed.push(slug)
        continue
      }
      if (options.popup.closed) {
        result.stopped = options.slugs.slice(index)
        break
      }

      options.popup.navigate(redirectUrl)
      const outcome = await options.awaitCompletion(slug)
      if (outcome !== "completed") {
        options.onState?.(slug, "stopped")
        result.stopped = options.slugs.slice(index)
        break
      }
      options.onState?.(slug, "connected")
      result.connected.push(slug)
    }
  } finally {
    setComposioBundleRunActive(false)
    if (!options.popup.closed) options.popup.close()
  }
  return result
}

/** How long one hosted flow may stay open before the run gives up on it. */
const COMPOSIO_STEP_TIMEOUT_MS = 10 * 60_000

/**
 * Waits for the popup to report a completed flow. Closing the popup, aborting
 * the run, or letting a step sit untouched for ten minutes all resolve as an
 * interruption.
 */
export function awaitComposioConnection(
  popup: ComposioConnectPopup,
  signal: AbortSignal
): Promise<"completed" | "interrupted"> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (outcome: "completed" | "interrupted") => {
      if (settled) return
      settled = true
      unsubscribe()
      window.clearInterval(poll)
      window.clearTimeout(timeout)
      signal.removeEventListener("abort", onAbort)
      resolve(outcome)
    }
    const onAbort = () => finish("interrupted")
    const unsubscribe = onComposioConnectionComplete(() => finish("completed"))
    const poll = window.setInterval(() => {
      if (popup.closed) finish("interrupted")
    }, 250)
    const timeout = window.setTimeout(
      () => finish("interrupted"),
      COMPOSIO_STEP_TIMEOUT_MS
    )
    signal.addEventListener("abort", onAbort)
    if (signal.aborted) onAbort()
  })
}
