/**
 * Interactive human-solved verification window for Discord QR sign-in.
 *
 * When Discord's POST /api/v9/users/@me/remote-auth/login responds with HTTP 400
 * `captcha_required` (hCaptcha / Turnstile sitekey + rqdata), Ditto opens a
 * visible, isolated, preload-free Electron BrowserWindow on origin
 * `https://discord.com` so the user can directly complete Discord's own
 * challenge widget. The solved token is handed back to the Discord sidecar to
 * finish redeeming the pending QR ticket, and the ephemeral in-memory session
 * is immediately closed and wiped.
 */
import { randomUUID } from "node:crypto"
import { app, BrowserWindow, session as electronSession } from "electron"
import type { WebContents } from "electron"
import { createSecureWebPreferences } from "./security"

export interface DiscordCaptchaChallenge {
  readonly service: string
  readonly sitekey: string
  readonly rqdata?: string
  readonly rqtoken?: string
  readonly sessionId?: string
}

export type DiscordCaptchaResult =
  | { readonly ok: true; readonly captchaKey: string }
  | {
      readonly ok: false
      readonly code:
        | "closed"
        | "timeout"
        | "superseded"
        | "unsupported"
        | "failed"
    }

export interface SolveDiscordCaptchaOptions {
  /** Called immediately after BrowserWindow creation so main.ts applies the Discord CAPTCHA navigation allowlist. */
  registerWebContents?: (contents: WebContents) => void
  /** Parent window so the verification sheet stays visible over Ditto. */
  parent?: BrowserWindow | null
  /** Optional desktop error logger. */
  logError?: (message: string, error?: unknown) => void
  /** Override timeout in milliseconds (primarily for unit tests). */
  timeoutMs?: number
}

const CAPTCHA_PARTITION_PREFIX = "ditto-discord-captcha"
export const DISCORD_CAPTCHA_PAGE_URL = "https://discord.com/__ditto_captcha__"
export const DISCORD_CAPTCHA_DONE_PREFIX =
  "https://discord.com/__ditto_captcha_done__#"
const CAPTCHA_TIMEOUT_MS = 3 * 60 * 1000
const SITEKEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/
const MAX_RQDATA_LENGTH = 8192
const MAX_CAPTCHA_KEY_LENGTH = 16384

const CAPTCHA_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' https://js.hcaptcha.com https://hcaptcha.com https://*.hcaptcha.com https://challenges.cloudflare.com",
  "frame-src https://hcaptcha.com https://*.hcaptcha.com https://challenges.cloudflare.com",
  "style-src 'unsafe-inline' https://hcaptcha.com https://*.hcaptcha.com",
  "img-src https://hcaptcha.com https://*.hcaptcha.com data:",
  "connect-src https://hcaptcha.com https://*.hcaptcha.com https://challenges.cloudflare.com",
  "font-src https://hcaptcha.com https://*.hcaptcha.com data:",
].join("; ")

interface ActiveCaptcha {
  readonly cancel: (code: "closed" | "superseded") => void
}

let active: ActiveCaptcha | null = null
let attemptCounter = 0

/** Closes any open Discord verification window and settles its caller. */
export function cancelDiscordCaptcha(
  code: "closed" | "superseded" = "closed"
): void {
  const current = active
  if (current === null) return
  active = null
  current.cancel(code)
}

export function isSupportedDiscordCaptchaChallenge(
  challenge: DiscordCaptchaChallenge | null | undefined
): challenge is DiscordCaptchaChallenge {
  if (!challenge || typeof challenge !== "object") return false
  const service = String(challenge.service || "")
    .trim()
    .toLowerCase()
  if (service !== "hcaptcha" && service !== "turnstile") return false
  const sitekey = String(challenge.sitekey || "").trim()
  if (!SITEKEY_PATTERN.test(sitekey)) return false
  if (
    challenge.rqdata !== undefined &&
    (typeof challenge.rqdata !== "string" ||
      challenge.rqdata.length > MAX_RQDATA_LENGTH)
  ) {
    return false
  }
  return true
}

export function isDiscordCaptchaResourceURL(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  return (
    host === "hcaptcha.com" ||
    host.endsWith(".hcaptcha.com") ||
    host === "challenges.cloudflare.com"
  )
}

export function extractDiscordCaptchaTokenFromDoneURL(
  rawUrl: string
): string | null {
  if (!rawUrl.startsWith(DISCORD_CAPTCHA_DONE_PREFIX)) return null
  const encoded = rawUrl.slice(DISCORD_CAPTCHA_DONE_PREFIX.length)
  if (!encoded) return null
  try {
    const decoded = decodeURIComponent(encoded).trim()
    if (!decoded || decoded.length > MAX_CAPTCHA_KEY_LENGTH) return null
    return decoded
  } catch {
    return null
  }
}

function escapeInlineJSON(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

export function buildDiscordCaptchaHTML(
  challenge: DiscordCaptchaChallenge
): string {
  const service = challenge.service.trim().toLowerCase()
  const configJSON = escapeInlineJSON({
    service,
    sitekey: challenge.sitekey.trim(),
    rqdata: challenge.rqdata || "",
    donePrefix: DISCORD_CAPTCHA_DONE_PREFIX,
  })
  const scriptSrc =
    service === "turnstile"
      ? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=dittoCaptchaReady"
      : "https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off&onload=dittoCaptchaReady"

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Verify Discord Sign-In</title>
<style>
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: #14171f;
    color: #eef1f7;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .card {
    width: 100%;
    max-width: 400px;
    margin: 24px;
    padding: 24px;
    border-radius: 14px;
    background: #1c202b;
    border: 1px solid rgba(255,255,255,0.08);
    box-shadow: 0 12px 32px rgba(0,0,0,0.35);
    text-align: center;
  }
  h1 {
    margin: 0 0 8px;
    font-size: 18px;
    font-weight: 600;
  }
  p {
    margin: 0 0 20px;
    font-size: 13px;
    line-height: 1.45;
    color: #b4bccb;
  }
  #captcha-root {
    min-height: 82px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  #status {
    margin-top: 14px;
    font-size: 12px;
    color: #9ba5b8;
    min-height: 18px;
  }
</style>
</head>
<body>
  <main class="card">
    <h1>Complete Discord verification</h1>
    <p>Discord asked for a quick human check to finish connecting your QR sign-in.</p>
    <div id="captcha-root"></div>
    <div id="status" role="status">Loading verification challenge…</div>
  </main>
  <script>
    (function () {
      var cfg = ${configJSON};
      var statusEl = document.getElementById("status");
      function setStatus(text) {
        if (statusEl) statusEl.textContent = text;
      }
      function finish(token) {
        if (typeof token !== "string" || !token) return;
        setStatus("Verification complete. Finishing Discord sign-in…");
        window.location.href = cfg.donePrefix + encodeURIComponent(token);
      }
      window.dittoCaptchaReady = function () {
        setStatus("Complete the challenge above to continue.");
        try {
          if (cfg.service === "turnstile" && window.turnstile) {
            var turnstileOpts = {
              sitekey: cfg.sitekey,
              theme: "dark",
              callback: finish,
              "error-callback": function () {
                setStatus("Verification widget failed to load. Close this window to retry.");
              },
              "expired-callback": function () {
                setStatus("Verification expired. Please solve the challenge again.");
              },
            };
            if (cfg.rqdata) turnstileOpts.cData = cfg.rqdata;
            window.turnstile.render("#captcha-root", turnstileOpts);
            return;
          }
          if (window.hcaptcha) {
            var opts = {
              sitekey: cfg.sitekey,
              theme: "dark",
              callback: finish,
              "error-callback": function () {
                setStatus("Verification widget failed to load. Close this window to retry.");
              },
              "expired-callback": function () {
                setStatus("Verification expired. Please solve the challenge again.");
              },
            };
            if (cfg.rqdata) opts.rqdata = cfg.rqdata;
            var widgetId = window.hcaptcha.render("captcha-root", opts);
            if (cfg.rqdata && typeof window.hcaptcha.setData === "function") {
              window.hcaptcha.setData(widgetId, { rqdata: cfg.rqdata });
            }
          } else {
            setStatus("Verification widget unavailable. Close this window to retry.");
          }
        } catch (_err) {
          setStatus("Could not display the verification challenge. Close this window to retry.");
        }
      };
    })();
  </script>
  <script src="${scriptSrc}" async defer></script>
</body>
</html>`
}

function cleanChromeUserAgent(rawUA: string): string {
  const cleaned = rawUA
    .split(/\s+/)
    .filter((part) => !/^(?:electron|ditto|ditto-desktop)\//i.test(part))
    .join(" ")
    .trim()
  return (
    cleaned ||
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
  )
}

async function cleanupSession(browserSession: Electron.Session): Promise<void> {
  try {
    browserSession.protocol?.unhandle?.("https")
  } catch {
    // Ignore if already unhandled.
  }
  try {
    await browserSession.clearStorageData()
    await browserSession.clearCache()
  } catch {
    // Ephemeral in-memory partition is discarded either way.
  }
}

/**
 * Opens an isolated, visible BrowserWindow on `https://discord.com` so the user
 * can complete Discord's own CAPTCHA challenge and returns the solved token.
 */
export async function solveDiscordCaptcha(
  challenge: DiscordCaptchaChallenge,
  options: SolveDiscordCaptchaOptions = {}
): Promise<DiscordCaptchaResult> {
  if (!isSupportedDiscordCaptchaChallenge(challenge)) {
    return { ok: false, code: "unsupported" }
  }

  cancelDiscordCaptcha("superseded")

  const partition = `${CAPTCHA_PARTITION_PREFIX}-${++attemptCounter}-${randomUUID()}`
  const browserSession = electronSession.fromPartition(partition)
  browserSession.setUserAgent(
    cleanChromeUserAgent(browserSession.getUserAgent?.() || "")
  )
  browserSession.setPermissionCheckHandler(() => false)
  browserSession.setPermissionRequestHandler((_wc, _perm, callback) =>
    callback(false)
  )

  const html = buildDiscordCaptchaHTML(challenge)
  browserSession.protocol?.handle?.("https", async (request) => {
    let parsed: URL
    try {
      parsed = new URL(request.url)
    } catch {
      return new Response("Invalid URL", { status: 400 })
    }
    if (
      parsed.hostname === "discord.com" &&
      parsed.pathname === "/__ditto_captcha__" &&
      request.method === "GET"
    ) {
      return new Response(html, {
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": CAPTCHA_CSP,
          "cache-control": "no-store",
        },
      })
    }
    if (
      parsed.hostname === "discord.com" &&
      parsed.pathname === "/__ditto_captcha_done__"
    ) {
      return new Response("", { status: 204 })
    }
    if (isDiscordCaptchaResourceURL(request.url)) {
      return browserSession.fetch(request, {
        bypassCustomProtocolHandlers: true,
      })
    }
    return new Response("Blocked", { status: 403 })
  })

  const window = new BrowserWindow({
    width: 480,
    height: 640,
    title: "Verify Discord Sign-In",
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

  return new Promise<DiscordCaptchaResult>((resolve) => {
    let settled = false
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null

    const onClosed = () => finish({ ok: false, code: "closed" })

    const flow: ActiveCaptcha = {
      cancel(code) {
        finish({ ok: false, code })
      },
    }
    active = flow

    function finish(result: DiscordCaptchaResult) {
      if (settled) return
      settled = true
      if (active === flow) active = null
      if (timeoutTimer !== null) clearTimeout(timeoutTimer)
      window.removeListener("closed", onClosed)
      if (!window.isDestroyed()) window.close()
      void cleanupSession(browserSession).finally(() => resolve(result))
    }

    function maybeCompleteFromURL(url: string, preventDefault?: () => void) {
      const token = extractDiscordCaptchaTokenFromDoneURL(url)
      if (!token) return false
      preventDefault?.()
      finish({ ok: true, captchaKey: token })
      return true
    }

    window.once("closed", onClosed)
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    const completeFromNavigation = (event: Electron.Event, url: string) => {
      maybeCompleteFromURL(url, () => event.preventDefault())
    }
    window.webContents.on("will-navigate", completeFromNavigation)
    window.webContents.on("will-redirect", completeFromNavigation)
    window.webContents.on("did-navigate-in-page", (_event, url) => {
      maybeCompleteFromURL(url)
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
        options.logError?.(
          `Discord verification window failed to load: ${errorDescription} (${errorCode})`
        )
        finish({ ok: false, code: "failed" })
      }
    )
    window.webContents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return
      options.logError?.(
        `Discord verification renderer exited: ${details.reason} (${details.exitCode})`
      )
      finish({ ok: false, code: "failed" })
    })

    timeoutTimer = setTimeout(
      () => finish({ ok: false, code: "timeout" }),
      options.timeoutMs ?? CAPTCHA_TIMEOUT_MS
    )

    void window.loadURL(DISCORD_CAPTCHA_PAGE_URL).catch(() => {
      // did-fail-load handles permanent load errors.
    })
  })
}
