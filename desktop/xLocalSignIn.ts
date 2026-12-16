/**
 * Local X (`x.com`) sign-in flow for Ditto Desktop — zero X Developer App,
 * zero OAuth client_id, zero cloud token custody.
 *
 * Mirrors `googleMessagesSignIn.ts`:
 * - Primary path: launches an installed Chromium-family browser (Chrome, Edge,
 *   Brave, Vivaldi, Chromium) in an isolated 0700 temp `--user-data-dir` so
 *   `x.com` (and Google/Apple SSO or passkey prompts) sees a genuine browser
 *   without touching the user's daily profile.
 * - Fallback path: opens an isolated in-memory Electron BrowserWindow with a
 *   clean browser User-Agent (stripped of Electron/Ditto tokens), strict
 *   `allowXSignIn` navigation rules, and zero granted permissions.
 * - Once `auth_token` and `ct0` are present on `x.com`, only the filtered X
 *   session cookies are returned, and the temporary browser/partition is
 *   immediately closed and wiped.
 */
import { bindBrowserPasskeys } from "./identity/browserPasskeys"
import { randomUUID } from "node:crypto"
import { app, BrowserWindow, session as electronSession } from "electron"
import type { WebContents } from "electron"
import {
  findInstalledChromiumBrowsers,
  signInWithIsolatedBrowser,
} from "./googleMessagesBrowser"
import { stripEmbeddedBrowserTokens } from "./googleMessagesCookies"
import { createSecureWebPreferences, isXSignInPopupURL } from "./security"
import { selectXSessionCookies } from "./xLocalCookies"

export type XLocalSignInResult =
  | { readonly ok: true; readonly cookies: Readonly<Record<string, string>> }
  | {
      readonly ok: false
      readonly code: "closed" | "timeout" | "superseded" | "failed"
    }

const X_SIGN_IN_PARTITION_PREFIX = "ditto-x-local-sign-in"
export const X_WEB_LOGIN_URL = "https://x.com/i/flow/login"
const COOKIE_POLL_INTERVAL_MS = 750
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000

interface ActiveXSignIn {
  readonly cancel: (code: "closed" | "superseded") => void
}

let activeSignIn: ActiveXSignIn | null = null
let attemptCounter = 0

export function cancelXLocalSignIn(
  code: "closed" | "superseded" = "closed"
): void {
  const current = activeSignIn
  if (current === null) return
  activeSignIn = null
  current.cancel(code)
}

async function wipePartition(browserSession: Electron.Session): Promise<void> {
  try {
    await browserSession.clearStorageData()
    await browserSession.clearCache()
  } catch {
    // Partition is in-memory and discarded either way.
  }
}

export interface SignInToXLocalOptions {
  /** Called immediately after fallback Electron window creation so main.ts applies the X sign-in navigation allowlist. */
  registerWebContents?: (contents: WebContents) => void
  /** Parent window so the sign-in window stays visible over Ditto. */
  parent?: BrowserWindow | null
  logError?: (message: string, error?: unknown) => void
  /** Test seam for browser discovery. */
  findBrowsers?: () => string[]
  /** Test seam for running the isolated Chromium sign-in. */
  runIsolatedBrowser?: typeof signInWithIsolatedBrowser
}

function signInWithElectronFallback(
  options: SignInToXLocalOptions,
  registerCancel: (cancel: (code: "closed" | "superseded") => void) => void
): Promise<XLocalSignInResult> {
  const partition = `${X_SIGN_IN_PARTITION_PREFIX}-${++attemptCounter}-${randomUUID()}`
  const browserSession = electronSession.fromPartition(partition)
  const cleanUa = stripEmbeddedBrowserTokens(browserSession.getUserAgent())
  if (cleanUa) {
    browserSession.setUserAgent(cleanUa)
  }
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_wc, _perm, callback) =>
    callback(false)
  )

  const window = new BrowserWindow({
    width: 560,
    height: 760,
    title: "Sign in to X",
    autoHideMenuBar: true,
    parent:
      options.parent && !options.parent.isDestroyed()
        ? options.parent
        : undefined,
    webPreferences: {
      ...createSecureWebPreferences({ devTools: !app.isPackaged }),
      partition,
    },
  })

  options.registerWebContents?.(window.webContents)

  return new Promise<XLocalSignInResult>((resolve) => {
    let settled = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null
    const popupWindows = new Set<BrowserWindow>()
    bindBrowserPasskeys(
      browserSession,
      window,
      [
        "https://x.com",
        "https://accounts.google.com",
        "https://appleid.apple.com",
      ],
      popupWindows
    )

    const onClosed = () => finish({ ok: false, code: "closed" })

    function finish(result: XLocalSignInResult) {
      if (settled) return
      settled = true
      if (pollTimer !== null) clearTimeout(pollTimer)
      if (timeoutTimer !== null) clearTimeout(timeoutTimer)
      window.removeListener("closed", onClosed)
      for (const popup of popupWindows) {
        if (!popup.isDestroyed()) popup.close()
      }
      popupWindows.clear()
      if (!window.isDestroyed()) window.close()
      void wipePartition(browserSession).finally(() => resolve(result))
    }

    const checkCookies = async (): Promise<boolean> => {
      if (settled || window.isDestroyed()) return true
      try {
        const cookies = await browserSession.cookies.get({})
        const selection = selectXSessionCookies(cookies)
        if (selection.ready) {
          finish({ ok: true, cookies: { ...selection.cookies } })
          return true
        }
      } catch {
        // Transient navigation error; next poll retries.
      }
      return settled
    }

    const schedulePoll = () => {
      if (settled) return
      pollTimer = setTimeout(() => {
        void checkCookies().then((done) => {
          if (!done) schedulePoll()
        })
      }, COOKIE_POLL_INTERVAL_MS)
    }

    registerCancel((code) => finish({ ok: false, code }))
    window.once("closed", onClosed)
    // Allow X's Google/Apple SSO popups inside the exact same isolated
    // in-memory session partition while blocking any non-allowlisted popup.
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (!isXSignInPopupURL(url)) {
        return { action: "deny" }
      }
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          webPreferences: {
            ...createSecureWebPreferences({ devTools: !app.isPackaged }),
            partition,
          },
        },
      }
    })
    window.webContents.on("did-create-window", (popup) => {
      popupWindows.add(popup)
      options.registerWebContents?.(popup.webContents)
      popup.once("closed", () => {
        popupWindows.delete(popup)
      })
    })
    window.webContents.on("did-navigate", () => {
      void checkCookies()
    })
    window.webContents.on("did-finish-load", () => {
      void checkCookies()
    })
    window.webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, _url, isMainFrame) => {
        if (
          !isMainFrame ||
          errorCode === -3 ||
          errorDescription === "ERR_ABORTED"
        ) {
          return
        }
        finish({ ok: false, code: "failed" })
      }
    )

    timeoutTimer = setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      SIGN_IN_TIMEOUT_MS
    )

    void window.loadURL(X_WEB_LOGIN_URL).catch(() => {
      // did-fail-load handles permanent main-frame failures.
    })
    schedulePoll()
  })
}

/**
 * Runs one isolated local X sign-in flow. Starting a new flow supersedes any
 * previous one cleanly.
 */
export async function signInToXLocal(
  options: SignInToXLocalOptions = {}
): Promise<XLocalSignInResult> {
  cancelXLocalSignIn("superseded")

  let cancelledCode: "closed" | "superseded" | null = null
  let innerCancel: ((code: "closed" | "superseded") => void) | null = null
  const flow: ActiveXSignIn = {
    cancel(code) {
      cancelledCode = code
      innerCancel?.(code)
    },
  }
  activeSignIn = flow

  const registerCancel = (
    cancel: (code: "closed" | "superseded") => void
  ): void => {
    innerCancel = cancel
    if (cancelledCode !== null) cancel(cancelledCode)
  }

  try {
    const browsers = (options.findBrowsers ?? findInstalledChromiumBrowsers)()
    const runIsolatedBrowser =
      options.runIsolatedBrowser ?? signInWithIsolatedBrowser

    for (const binaryPath of browsers) {
      if (cancelledCode !== null) return { ok: false, code: cancelledCode }
      innerCancel = null
      const outcome = await runIsolatedBrowser({
        binaryPath,
        signInUrl: X_WEB_LOGIN_URL,
        timeoutMs: SIGN_IN_TIMEOUT_MS,
        pollIntervalMs: COOKIE_POLL_INTERVAL_MS,
        selectCookies: selectXSessionCookies,
        profilePrefix: "ditto-x-local-",
        onRegisterCancel: registerCancel,
        logError: options.logError,
      })
      if (outcome.status === "completed") {
        return outcome.result
      }
      if (cancelledCode !== null) return { ok: false, code: cancelledCode }
    }
    innerCancel = null

    if (cancelledCode !== null) return { ok: false, code: cancelledCode }
    return await signInWithElectronFallback(options, registerCancel)
  } finally {
    if (activeSignIn === flow) activeSignIn = null
  }
}
