/**
 * Google Account pairing for Google Messages: isolated sign-in flow.
 *
 * Primary path: launches a real installed Chromium-family browser (Google
 * Chrome, Microsoft Edge, Brave, Vivaldi, or Chromium) in an isolated 0700
 * temporary `--user-data-dir` in `--app` window mode so Google's sign-in page
 * sees a genuine supported browser (passing Google's browser-security check,
 * passkeys, and 2-step verification without touching the user's daily profile).
 *
 * Fallback path (when no supported desktop browser is installed or launchable):
 * opens an isolated in-memory Electron BrowserWindow with a platform-matched
 * Firefox User-Agent and Chromium `Sec-CH-UA*` Client Hints stripped.
 *
 * In both paths, once Messages for web sets `OSID`, only the filtered Google
 * auth cookies are returned, the temporary browser/session is closed and wiped,
 * and no AGPL/libgm code runs in Ditto Desktop.
 */
import {
  bindBrowserPasskeys,
  GOOGLE_PASSKEY_ORIGINS,
} from "./identity/browserPasskeys"
import { randomUUID } from "node:crypto"
import { app, BrowserWindow, session as electronSession } from "electron"
import type { WebContents } from "electron"
import {
  findInstalledChromiumBrowsers,
  signInWithIsolatedBrowser,
} from "./googleMessagesBrowser"
import {
  buildFirefoxFallbackUserAgent,
  createGoogleMessagesLoginSelector,
} from "./googleMessagesCookies"
import { createSecureWebPreferences } from "./security"

export type GoogleMessagesSignInResult =
  | { readonly ok: true; readonly cookies: Record<string, string> }
  | {
      readonly ok: false
      readonly code: "closed" | "timeout" | "superseded" | "failed"
    }

/** No `persist:` prefix: each attempt gets its own isolated in-memory partition so a prior async wipe can never clear cookies from a newer attempt. */
const SIGN_IN_PARTITION_PREFIX = "ditto-google-messages-sign-in"
const SIGN_IN_URL =
  "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config"
const COOKIE_POLL_INTERVAL_MS = 750
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000

interface ActiveSignIn {
  readonly cancel: (code: "closed" | "superseded") => void
}

let active: ActiveSignIn | null = null
let attemptCounter = 0

/** Closes any open Google Messages sign-in window/browser and settles its caller. */
export function cancelGoogleMessagesSignIn(
  code: "closed" | "superseded" = "closed"
): void {
  const current = active
  if (current === null) return
  active = null
  current.cancel(code)
}

async function wipeSession(browserSession: Electron.Session): Promise<void> {
  try {
    await browserSession.clearStorageData()
    await browserSession.clearCache()
  } catch {
    // The partition is in-memory and discarded either way.
  }
}

export interface SignInToGoogleMessagesOptions {
  /** Called immediately after fallback Electron window creation so main.ts marks its webContents for the Google sign-in navigation allowlist. */
  registerWebContents?: (contents: WebContents) => void
  /** Parent window so the fallback sign-in sheet stays visible over Ditto. */
  parent?: BrowserWindow | null
  /** Optional desktop error logger for temp profile cleanup failures. */
  logError?: (message: string, error?: unknown) => void
  /** Test seam for browser discovery. */
  findBrowsers?: () => string[]
  /** Test seam for running an isolated browser sign-in candidate. */
  runIsolatedBrowser?: typeof signInWithIsolatedBrowser
}

function signInWithElectronFallback(
  options: SignInToGoogleMessagesOptions,
  registerCancel: (cancel: (code: "closed" | "superseded") => void) => void
): Promise<GoogleMessagesSignInResult> {
  const partition = `${SIGN_IN_PARTITION_PREFIX}-${++attemptCounter}-${randomUUID()}`
  const browserSession = electronSession.fromPartition(partition)
  // Present a clean Firefox Desktop User-Agent and strip Chromium Sec-CH-UA*
  // Client Hints headers so Google's sign-in check does not see a mismatched
  // bare-Chromium WebView when no installed desktop browser is available.
  browserSession.setUserAgent(buildFirefoxFallbackUserAgent(process.platform))
  browserSession.webRequest?.onBeforeSendHeaders?.((details, callback) => {
    const requestHeaders: Record<string, string> = {}
    for (const [key, value] of Object.entries(details.requestHeaders)) {
      if (key.toLowerCase().startsWith("sec-ch-ua")) continue
      requestHeaders[key] = value
    }
    callback({ requestHeaders })
  })
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_wc, _perm, callback) =>
    callback(false)
  )

  const window = new BrowserWindow({
    width: 560,
    height: 760,
    title: "Sign in to Google Messages",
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

  bindBrowserPasskeys(browserSession, window, GOOGLE_PASSKEY_ORIGINS)
  options.registerWebContents?.(window.webContents)

  return new Promise<GoogleMessagesSignInResult>((resolve) => {
    let settled = false
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null

    const onClosed = () => finish({ ok: false, code: "closed" })

    function finish(result: GoogleMessagesSignInResult) {
      if (settled) return
      settled = true
      if (pollTimer !== null) clearTimeout(pollTimer)
      if (timeoutTimer !== null) clearTimeout(timeoutTimer)
      window.removeListener("closed", onClosed)
      if (!window.isDestroyed()) window.close()
      void wipeSession(browserSession).finally(() => resolve(result))
    }

    const selectCookies = createGoogleMessagesLoginSelector()
    const checkCookies = async (): Promise<boolean> => {
      if (settled || window.isDestroyed()) return true
      try {
        const cookies = await browserSession.cookies.get({})
        const selection = selectCookies(cookies)
        if (selection.ready) {
          finish({ ok: true, cookies: { ...selection.cookies } })
          return true
        }
      } catch {
        // Transient error while the page navigates; the next poll retries.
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
    // Keep sign-in strictly inside this window; deny popups/help links.
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    // Check immediately when Google redirects onto messages.google.com so
    // completion feels instant rather than waiting for the next poll tick.
    window.webContents.on("did-navigate", () => {
      void checkCookies()
    })
    window.webContents.on("did-finish-load", () => {
      void checkCookies()
    })

    window.webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, _url, isMainFrame) => {
        // ERR_ABORTED (-3) happens on normal Google sign-in redirects; only
        // permanent main-frame load failures should settle as failed.
        if (
          !isMainFrame ||
          errorCode === -3 ||
          errorDescription === "ERR_ABORTED"
        )
          return
        finish({ ok: false, code: "failed" })
      }
    )

    timeoutTimer = setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      SIGN_IN_TIMEOUT_MS
    )

    void window.loadURL(SIGN_IN_URL).catch(() => {
      // did-fail-load handles permanent main-frame failures; polling continues on interruptions.
    })
    schedulePoll()
  })
}

/**
 * Runs one Google Messages sign-in flow. Only one sign-in can be active at a
 * time: starting another supersedes the first.
 */
export async function signInToGoogleMessages(
  options: SignInToGoogleMessagesOptions = {}
): Promise<GoogleMessagesSignInResult> {
  cancelGoogleMessagesSignIn("superseded")

  let cancelledCode: "closed" | "superseded" | null = null
  let innerCancel: ((code: "closed" | "superseded") => void) | null = null
  const flow: ActiveSignIn = {
    cancel(code) {
      cancelledCode = code
      innerCancel?.(code)
    },
  }
  active = flow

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
        signInUrl: SIGN_IN_URL,
        privateWindow: true,
        timeoutMs: SIGN_IN_TIMEOUT_MS,
        pollIntervalMs: COOKIE_POLL_INTERVAL_MS,
        selectCookies: createGoogleMessagesLoginSelector(),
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
    if (active === flow) active = null
  }
}
