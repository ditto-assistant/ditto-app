/**
 * Google Account pairing for Google Messages: the isolated sign-in window.
 *
 * Opens an in-memory Electron session (no `persist:` partition) at Google's
 * AccountChooser continuing to Messages for web with a stock Chrome user agent,
 * lets the user sign in (2-step, passkeys, account chooser), and watches the
 * session's cookies until Messages for web sets `OSID`. It returns only the
 * filtered Google auth cookies, closes the window, and wipes the session so
 * the cookies exist only long enough to start pairing on Ditto's hosted
 * backend (which talks to the separately deployed bridge; no AGPL code lives
 * in Ditto Desktop).
 */
import { randomUUID } from "node:crypto"
import { app, BrowserWindow, session as electronSession } from "electron"
import type { WebContents } from "electron"
import {
  selectGoogleMessagesCookies,
  stripEmbeddedBrowserTokens,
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
  readonly window: BrowserWindow
  readonly finish: (result: GoogleMessagesSignInResult) => void
}

let active: ActiveSignIn | null = null
let attemptCounter = 0

/** Closes any open Google Messages sign-in window and settles its caller. */
export function cancelGoogleMessagesSignIn(
  code: "closed" | "superseded" = "closed"
): void {
  const current = active
  if (current === null) return
  active = null
  current.finish({ ok: false, code })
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
  /** Called immediately after window creation so main.ts marks its webContents for the Google sign-in navigation allowlist. */
  registerWebContents?: (contents: WebContents) => void
  /** Parent window so the sign-in sheet stays visible over Ditto. */
  parent?: BrowserWindow | null
}

/**
 * Runs one Google Messages sign-in flow. Only one window can be open at a time:
 * starting another supersedes the first.
 */
export function signInToGoogleMessages(
  options: SignInToGoogleMessagesOptions = {}
): Promise<GoogleMessagesSignInResult> {
  cancelGoogleMessagesSignIn("superseded")

  const partition = `${SIGN_IN_PARTITION_PREFIX}-${++attemptCounter}-${randomUUID()}`
  const browserSession = electronSession.fromPartition(partition)
  browserSession.setUserAgent(
    stripEmbeddedBrowserTokens(browserSession.getUserAgent())
  )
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
      if (active?.window === window) active = null
      window.removeListener("closed", onClosed)
      if (!window.isDestroyed()) window.close()
      void wipeSession(browserSession).finally(() => resolve(result))
    }

    const checkCookies = async (): Promise<boolean> => {
      if (settled || window.isDestroyed()) return true
      try {
        const cookies = await browserSession.cookies.get({})
        const selection = selectGoogleMessagesCookies(cookies)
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

    active = { window, finish }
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
