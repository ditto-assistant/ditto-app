/**
 * CDP automation driver for Instagram (`https://www.instagram.com`) running
 * strictly inside Ditto Desktop's dedicated local Chrome profile
 * (`SystemChromeCdpRuntime` via `--remote-debugging-pipe`, DITTO-3681).
 *
 * Hard security invariants:
 * - NEVER reads, extracts, stores, or logs cookies or credentials
 *   (never calls `Storage.getCookies`, `Network.getCookies`, or reads
 *   `input[type="password"]`). The one `document.cookie` read is the
 *   flag-gated Instagram-held scheduling script in
 *   `instagramNativeSchedule.ts`, which uses only the `csrftoken` value as a
 *   same-request header inside the page and never returns it.
 * - NEVER automates account creation or login (explicitly refuses signup paths
 *   and fails closed whenever Instagram shows a login form).
 * - Strict HTTPS host allowlist: `instagram.com`, `www.instagram.com`.
 * - Drives only the user's already-signed-in local Chrome profile to create
 *   single-image or carousel (2–10 images) posts with caption.
 */
import fs from "node:fs"

import type { BrowserRuntime } from "./localBrowser"
import { normalizeInstagramUsername } from "./instagramLocalState"
import {
  buildNativeConfigureExpression,
  buildNativeUploadExpression,
  type InstagramNativeConfigureResult,
  type InstagramNativeUploadedPhoto,
  sanitizeNativeConfigureResult,
  sanitizeNativeUploadResult,
} from "./instagramNativeSchedule"

export const INSTAGRAM_WEB_ORIGIN = "https://www.instagram.com"
export const INSTAGRAM_HOME_URL = "https://www.instagram.com/"
export const INSTAGRAM_LOGIN_URL = "https://www.instagram.com/accounts/login/"

const ALLOWED_INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com"])
const FORBIDDEN_SIGNUP_PATH_PREFIXES = [
  "/accounts/emailsignup",
  "/accounts/signup",
]

const STEP_POLL_INTERVAL_MS = 350
const DEFAULT_STEP_TIMEOUT_MS = 25_000
const DEFAULT_SHARE_TIMEOUT_MS = 45_000
const TRANSIENT_NAVIGATION_EVALUATE_ERROR_RE =
  /execution context was destroyed|cannot find context with specified id|promise was collected/i

function isTransientNavigationEvaluateError(err: unknown): boolean {
  if (err instanceof InstagramCdpError) return false
  const message = err instanceof Error ? err.message : String(err ?? "")
  return TRANSIENT_NAVIGATION_EVALUATE_ERROR_RE.test(message)
}

async function evaluateSessionProbeDuringNavigation(session: {
  evaluate: <T>(expression: string) => Promise<T | undefined>
}): Promise<Partial<InstagramSessionProbe> | undefined> {
  try {
    return await session.evaluate<Partial<InstagramSessionProbe>>(
      PROBE_SESSION_EXPRESSION
    )
  } catch (err) {
    if (isTransientNavigationEvaluateError(err)) {
      return undefined
    }
    throw err
  }
}

export type InstagramCdpErrorCode =
  | "disallowed_host"
  | "signup_forbidden"
  | "browser_unavailable"
  | "not_connected"
  | "session_expired"
  | "account_mismatch"
  | "composer_unavailable"
  | "upload_failed"
  | "share_timeout"
  | "cancelled"
  | "failed"

export class InstagramCdpError extends Error {
  constructor(
    readonly code: InstagramCdpErrorCode,
    message: string
  ) {
    super(message)
    this.name = "InstagramCdpError"
  }
}

export interface InstagramSessionProbe {
  readonly signedIn: boolean
  readonly onLoginOrChallenge: boolean
  readonly username: string
  readonly displayName: string
  readonly currentUrl: string
}

export interface InstagramPublishPostInput {
  readonly mediaPaths: readonly string[]
  readonly caption: string
  readonly altTexts?: readonly (string | undefined)[]
  readonly location?: string
  readonly expectedUsername?: string
  /**
   * Called before the first Share click is sent. From then on the post may be
   * live, so the caller must treat a later failure as an uncertain outcome.
   */
  readonly onBeforeShareClick?: () => void
  /**
   * Called only when the Share step failed and every Share evaluate that
   * returned said it clicked nothing, so the post cannot have been submitted
   * and the caller may release the dispatch mark.
   */
  readonly onShareNotClicked?: () => void
  readonly signal?: AbortSignal
}

export interface InstagramPublishPostResult {
  readonly postUrl?: string
  readonly postId?: string
  readonly profileUrl?: string
  readonly mediaCount: number
  readonly isCarousel: boolean
  readonly publishedAt: string
}

export interface InstagramNativeScheduleInput {
  readonly media: readonly {
    readonly path: string
    readonly mimeType: "image/jpeg" | "image/png" | "image/webp"
  }[]
  readonly caption: string
  readonly scheduledForMs: number
  readonly expectedUsername?: string
  /** Called right before the only step that can create a post. */
  readonly onBeforeConfigure?: () => void
  readonly signal?: AbortSignal
}

/**
 * - `scheduled`: Instagram holds the post.
 * - `published_immediately`: Instagram ignored the time and the post is live.
 * - `not_created`: nothing exists on Instagram; safe to schedule locally.
 * - `uncertain`: the post may exist; never retry or fall back.
 */
export type InstagramNativeScheduleResult =
  | {
      readonly outcome: "scheduled" | "published_immediately"
      readonly mediaId?: string
      readonly postUrl?: string
    }
  | { readonly outcome: "not_created"; readonly reason: string }
  | { readonly outcome: "uncertain" }

export interface InstagramCdpDriverOptions {
  readonly getRuntime: () => BrowserRuntime
  readonly stepTimeoutMs?: number
  readonly shareTimeoutMs?: number
  readonly pollIntervalMs?: number
  readonly now?: () => number
}

export function isPendingInstagramNavigationUrl(rawUrl?: string): boolean {
  const trimmed = (rawUrl ?? "").trim().toLowerCase()
  return trimmed === "" || trimmed === "about:blank"
}

export function assertAllowedInstagramWebUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new InstagramCdpError("disallowed_host", "Invalid Instagram URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_INSTAGRAM_HOSTS.has(host)) {
    const hostLabel = host || parsed.protocol.replace(/:$/, "") || "(empty)"
    throw new InstagramCdpError(
      "disallowed_host",
      `Refused non-Instagram host: ${hostLabel}`
    )
  }
  const lowerPath = parsed.pathname.toLowerCase()
  for (const prefix of FORBIDDEN_SIGNUP_PATH_PREFIXES) {
    if (lowerPath === prefix || lowerPath.startsWith(`${prefix}/`)) {
      throw new InstagramCdpError(
        "signup_forbidden",
        "Automated Instagram account creation is not permitted."
      )
    }
  }
  return parsed
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new InstagramCdpError(
      "cancelled",
      "Instagram browser action aborted."
    )
  }
}

async function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  if (ms <= 0) return
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(
        new InstagramCdpError("cancelled", "Instagram browser action aborted.")
      )
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function extractPostIdFromUrl(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined
  try {
    const parsed = new URL(rawUrl)
    if (!ALLOWED_INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())) {
      return undefined
    }
    const m = /^\/(?:p|reel)\/([A-Za-z0-9_-]{4,64})(?:\/|$)/.exec(
      parsed.pathname
    )
    return m?.[1]
  } catch {
    return undefined
  }
}

/**
 * Pure non-secret DOM expression that inspects only the current URL and
 * visible navigation/profile UI to tell whether the user is signed in to
 * `instagram.com`. NEVER reads `document.cookie`, `localStorage`, or password
 * inputs.
 */
export const PROBE_SESSION_EXPRESSION = `(() => {
  const href = String(window.location.href || "");
  const pathname = String(window.location.pathname || "").toLowerCase();
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const onAuthPath =
    pathname.startsWith("/accounts/login") ||
    pathname.startsWith("/accounts/emailsignup") ||
    pathname.startsWith("/accounts/signup") ||
    pathname.startsWith("/challenge") ||
    pathname.startsWith("/accounts/two_factor");
  if (hasPasswordInput || onAuthPath) {
    return {
      signedIn: false,
      onLoginOrChallenge: true,
      username: "",
      displayName: "",
      currentUrl: href,
    };
  }
  const hasCreateTrigger = Boolean(
    document.querySelector(
      'svg[aria-label="New post"], svg[aria-label="Create"], a[aria-label="New post"], button[aria-label="New post"], [role="link"][aria-label="New post"]'
    )
  );
  const reserved = new Set([
    "explore", "reels", "direct", "accounts", "stories", "p", "reel",
    "tv", "about", "legal", "privacy", "developer", "challenge", "notifications",
  ]);
  let username = "";
  let displayName = "";
  // Restrict to primary navigation/header chrome so home-feed stories and
  // suggested-account avatars inside <main> / <article> can never spoof the
  // signed-in viewer's handle.
  const navLinks = Array.from(document.querySelectorAll('nav a[href^="/"], [role="navigation"] a[href^="/"], header a[href^="/"]'));
  for (const link of navLinks) {
    if (link.closest('main, article, [role="main"]')) continue;
    const hrefAttr = (link.getAttribute("href") || "").trim();
    const match = /^\\/([A-Za-z0-9._]{1,30})\\/?$/.exec(hrefAttr);
    if (!match) continue;
    const candidate = match[1];
    if (reserved.has(candidate.toLowerCase())) continue;
    const hasProfileHint =
      Boolean(link.querySelector('img[alt*="profile picture" i], img[data-testid="user-avatar"]')) ||
      /profile/i.test(link.getAttribute("aria-label") || "") ||
      /profile/i.test(link.textContent || "");
    if (hasProfileHint) {
      username = candidate;
      const img = link.querySelector("img[alt]");
      const alt = (img?.getAttribute("alt") || "").trim();
      const altName = alt.replace(/'s profile picture$/i, "").trim();
      displayName = altName || candidate;
      break;
    }
  }
  // Narrow windows replace the sidebar with a bottom tab bar that is not a
  // nav/header element. Accept a profile link there only on the home page
  // (DM, profile and post pages can carry sticky links to other people;
  // publishing navigates home whenever the first probe finds no handle), only
  // when its avatar alt names the same handle, and only in fixed or sticky
  // chrome: feed, story and suggestion avatars scroll with the page.
  if (!username && pathname === "/") {
    const inFixedChrome = (el) => {
      for (let node = el; node && node !== document.body; node = node.parentElement) {
        const position = window.getComputedStyle(node).position;
        if (position === "fixed" || position === "sticky") return true;
      }
      return false;
    };
    for (const link of Array.from(document.querySelectorAll('a[href^="/"]'))) {
      if (link.closest('article, [role="dialog"]')) continue;
      const hrefAttr = (link.getAttribute("href") || "").trim();
      const match = /^\\/([A-Za-z0-9._]{1,30})\\/?$/.exec(hrefAttr);
      if (!match) continue;
      const candidate = match[1];
      if (reserved.has(candidate.toLowerCase())) continue;
      const alt = (link.querySelector("img[alt]")?.getAttribute("alt") || "")
        .trim()
        .replace(/\u2019/g, "'");
      if (alt.toLowerCase() !== (candidate + "'s profile picture").toLowerCase()) continue;
      if (!inFixedChrome(link)) continue;
      username = candidate;
      displayName = candidate;
      break;
    }
  }
  const signedIn = Boolean(username) || hasCreateTrigger;
  return {
    signedIn,
    onLoginOrChallenge: false,
    username,
    displayName,
    currentUrl: href,
  };
})()`

/**
 * Clicks Instagram's "Create" / "New post" trigger in the sidebar and returns
 * `"opened"` (modal/input visible), `"submenu"` (submenu opened, need "Post"),
 * or `"not_found"`.
 */
const OPEN_CREATE_TRIGGER_EXPRESSION = `(() => {
  if (document.querySelector('div[role="dialog"] input[type="file"]')) {
    return "opened";
  }
  const clickEl = (el) => {
    if (!el) return false;
    const target = el.closest('a, button, [role="button"], [role="link"]') || el;
    target.click();
    return true;
  };
  const svg = document.querySelector(
    'svg[aria-label="New post"], svg[aria-label="Create"]'
  );
  if (clickEl(svg)) return "clicked";
  const controls = Array.from(
    document.querySelectorAll('a, button, [role="button"], [role="link"]')
  );
  for (const el of controls) {
    const label = ((el.getAttribute("aria-label") || "") + " " + (el.textContent || "")).trim().toLowerCase();
    if (label === "create" || label === "new post") {
      el.click();
      return "clicked";
    }
  }
  return "not_found";
})()`

/**
 * If Instagram shows a Create submenu ("Post", "Live video", "Ad"), clicks the
 * "Post" item. Prefer a file input inside an open dialog so hidden page-level
 * inputs outside the modal cannot short-circuit opening the Create Post dialog.
 */
const ENSURE_POST_MODAL_EXPRESSION = `(() => {
  const dialogInput = document.querySelector('div[role="dialog"] input[type="file"]');
  if (dialogInput) return "input_ready";
  const items = Array.from(
    document.querySelectorAll('[role="menuitem"], [role="button"], button, a, span')
  );
  for (const el of items) {
    const text = (el.textContent || "").trim().toLowerCase();
    if (text === "post") {
      const clickable = el.closest('[role="menuitem"], [role="button"], button, a') || el;
      clickable.click();
      return "clicked_post_submenu";
    }
  }
  if (document.querySelector('div[role="dialog"]') && document.querySelector('input[type="file"][accept*="image"]')) {
    return "input_ready";
  }
  return "waiting";
})()`

/**
 * Clicks a primary dialog action button by exact label ("Next" or "Share")
 * inside Instagram's active Create post modal.
 */
function buildClickDialogButtonExpression(label: "Next" | "Share"): string {
  const target = label.toLowerCase()
  return `(() => {
    const dialog = document.querySelector('div[role="dialog"]');
    if (!dialog) return "no_dialog";
    const candidates = Array.from(dialog.querySelectorAll('button, [role="button"]'));
    for (const el of candidates) {
      const text = (el.textContent || "").trim().toLowerCase();
      if (text !== ${JSON.stringify(target)}) continue;
      if (el.getAttribute("aria-disabled") === "true" || el.disabled) {
        return "disabled";
      }
      el.click();
      return "clicked";
    }
    return "not_found";
  })()`
}

const FOCUS_CAPTION_EXPRESSION = `(() => {
  const dialog = document.querySelector('div[role="dialog"]');
  if (!dialog) return "no_dialog";
  const box =
    dialog.querySelector('div[role="textbox"][aria-label*="caption" i]') ||
    dialog.querySelector('div[contenteditable="true"][aria-label*="caption" i]') ||
    dialog.querySelector('textarea[aria-label*="caption" i]') ||
    dialog.querySelector('div[role="textbox"]');
  if (!box) return "not_found";
  box.focus();
  return "focused";
})()`

function buildFillLocationExpression(location: string): string {
  return `(() => {
    const dialog = document.querySelector('div[role="dialog"]');
    if (!dialog) return "no_dialog";
    const input =
      dialog.querySelector('input[name="creation-location-input"]') ||
      dialog.querySelector('input[placeholder*="location" i]');
    if (!input) return "not_found";
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter) setter.call(input, ${JSON.stringify(location)});
    else input.value = ${JSON.stringify(location)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return "filled";
  })()`
}

function buildFillAltTextsExpression(
  altTexts: readonly (string | undefined)[]
): string {
  const clean = altTexts.map((a) => (a ?? "").trim())
  return `(() => {
    const values = ${JSON.stringify(clean)};
    if (!values.some((v) => v.length > 0)) return "skipped";
    const dialog = document.querySelector('div[role="dialog"]');
    if (!dialog) return "no_dialog";
    const accBtn = Array.from(dialog.querySelectorAll('button, [role="button"]')).find(
      (el) => /accessibility/i.test((el.textContent || "").trim())
    );
    if (accBtn) accBtn.click();
    const inputs = Array.from(
      dialog.querySelectorAll('input[placeholder*="alt text" i], input[aria-label*="alt text" i]')
    );
    if (inputs.length === 0) return "no_inputs";
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    for (let i = 0; i < Math.min(inputs.length, values.length); i += 1) {
      if (!values[i]) continue;
      if (setter) setter.call(inputs[i], values[i]);
      else inputs[i].value = values[i];
      inputs[i].dispatchEvent(new Event("input", { bubbles: true }));
    }
    return "filled";
  })()`
}

const CHECK_SHARE_OUTCOME_EXPRESSION = `(() => {
  const dialog = document.querySelector('div[role="dialog"]');
  if (!dialog) {
    return { status: "closed", postUrl: "" };
  }
  const text = (dialog.textContent || "").toLowerCase();
  if (
    text.includes("your post has been shared") ||
    text.includes("your photo has been shared") ||
    text.includes("your post was shared") ||
    text.includes("post shared") ||
    text.includes("your reel has been shared") ||
    text.includes("reel shared")
  ) {
    const link = dialog.querySelector('a[href*="/p/"], a[href*="/reel/"]');
    const href = link ? new URL(link.getAttribute("href") || "", window.location.origin).toString() : "";
    return { status: "shared", postUrl: href };
  }
  if (
    text.includes("post could not be shared") ||
    text.includes("couldn't be shared") ||
    text.includes("can't be posted") ||
    text.includes("something went wrong") ||
    text.includes("try again later")
  ) {
    return { status: "error", postUrl: "" };
  }
  return { status: "pending", postUrl: "" };
})()`

interface CdpSession {
  readonly targetId: string
  readonly sessionId: string
  send<T = unknown>(
    method: string,
    params?: Record<string, unknown>
  ): Promise<T>
  evaluate<T = unknown>(expression: string): Promise<T>
  detach(): Promise<void>
}

export class InstagramCdpDriver {
  private readonly getRuntime: () => BrowserRuntime
  private readonly stepTimeoutMs: number
  private readonly shareTimeoutMs: number
  private readonly pollIntervalMs: number
  private readonly now: () => number
  private publishQueue: Promise<void> = Promise.resolve()

  constructor(options: InstagramCdpDriverOptions) {
    this.getRuntime = options.getRuntime
    this.stepTimeoutMs = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS
    this.shareTimeoutMs = options.shareTimeoutMs ?? DEFAULT_SHARE_TIMEOUT_MS
    this.pollIntervalMs = options.pollIntervalMs ?? STEP_POLL_INTERVAL_MS
    this.now = options.now ?? (() => Date.now())
  }

  private async ensureRuntimeWithCdp(
    initialUrl: string
  ): Promise<BrowserRuntime> {
    assertAllowedInstagramWebUrl(initialUrl)
    const runtime = this.getRuntime()
    if (!runtime || typeof runtime.sendCdp !== "function") {
      throw new InstagramCdpError(
        "browser_unavailable",
        "Ditto Desktop's local Chrome browser runtime is unavailable."
      )
    }
    try {
      await runtime.ensureRunning({ initialUrl })
    } catch (error) {
      throw new InstagramCdpError(
        "browser_unavailable",
        error instanceof Error
          ? error.message
          : "Could not launch Ditto Desktop's local Chrome profile."
      )
    }
    return runtime
  }

  private async findOrCreateInstagramTab(
    runtime: BrowserRuntime,
    targetUrl: string,
    options: { navigateIfDifferent?: boolean; activate?: boolean } = {}
  ): Promise<string> {
    assertAllowedInstagramWebUrl(targetUrl)
    const res = (await runtime.sendCdp!("Target.getTargets")) as {
      targetInfos?: readonly {
        targetId?: string
        type?: string
        url?: string
      }[]
    }
    const pages = (res?.targetInfos ?? []).filter(
      (t) => t.type === "page" && typeof t.targetId === "string" && t.targetId
    )
    const existing = pages.find((t) => {
      if (!t.url) return false
      try {
        const parsed = new URL(t.url)
        return (
          parsed.protocol === "https:" &&
          ALLOWED_INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())
        )
      } catch {
        return false
      }
    })

    let targetId: string
    if (existing?.targetId) {
      targetId = existing.targetId
      if (options.activate !== false) {
        await runtime.sendCdp!("Target.activateTarget", { targetId }).catch(
          () => undefined
        )
      }
      if (options.navigateIfDifferent && existing.url !== targetUrl) {
        const session = await this.attachTarget(runtime, targetId)
        try {
          await session.send("Page.navigate", { url: targetUrl })
        } finally {
          await session.detach()
        }
      }
    } else {
      const created = (await runtime.sendCdp!("Target.createTarget", {
        url: targetUrl,
      })) as { targetId?: string }
      if (!created?.targetId) {
        throw new InstagramCdpError(
          "browser_unavailable",
          "Could not open an Instagram tab in Ditto Desktop's local Chrome profile."
        )
      }
      targetId = created.targetId
      if (options.activate !== false) {
        await runtime.sendCdp!("Target.activateTarget", { targetId }).catch(
          () => undefined
        )
      }
    }

    return targetId
  }

  private async attachTarget(
    runtime: BrowserRuntime,
    targetId: string
  ): Promise<CdpSession> {
    const attached = (await runtime.sendCdp!("Target.attachToTarget", {
      targetId,
      flatten: true,
    })) as { sessionId?: string }
    const sessionId = attached?.sessionId
    if (!sessionId) {
      throw new InstagramCdpError(
        "browser_unavailable",
        "Could not attach CDP session to Instagram tab."
      )
    }

    const send = async <T = unknown>(
      method: string,
      params: Record<string, unknown> = {}
    ): Promise<T> => {
      // Defense-in-depth: never allow cookie-reading CDP commands.
      if (
        method === "Storage.getCookies" ||
        method === "Network.getCookies" ||
        method === "Network.getAllCookies"
      ) {
        throw new InstagramCdpError(
          "failed",
          "Refused to read cookies outside the local Chrome profile."
        )
      }
      // The session ID is routing metadata on the CDP message envelope
      // (`cdp-pipe.send(method, params, { sessionId })`), not a command
      // parameter. Putting it in `params` sends page-domain commands such as
      // `Runtime.evaluate` / `Page.navigate` to the browser target, where they
      // fail with "method wasn't found".
      const res = await runtime.sendCdp!(method, params, { sessionId })
      return res as T
    }

    const evaluate = async <T = unknown>(expression: string): Promise<T> => {
      const evalRes = await send<{
        result?: { value?: T }
        exceptionDetails?: { text?: string }
      }>("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      })
      if (evalRes?.exceptionDetails) {
        throw new InstagramCdpError(
          "failed",
          "Instagram page evaluation failed."
        )
      }
      return evalRes?.result?.value as T
    }

    const detach = async (): Promise<void> => {
      await runtime.sendCdp!("Target.detachFromTarget", { sessionId }).catch(
        () => undefined
      )
    }

    return { targetId, sessionId, send, evaluate, detach }
  }

  /**
   * Opens `https://www.instagram.com/accounts/login/` in Ditto Desktop's
   * dedicated Chrome profile so the user can sign in themselves.
   */
  async openLoginTab(): Promise<{ targetId: string }> {
    const runtime = await this.ensureRuntimeWithCdp(INSTAGRAM_LOGIN_URL)
    const targetId = await this.findOrCreateInstagramTab(
      runtime,
      INSTAGRAM_LOGIN_URL,
      { navigateIfDifferent: true, activate: true }
    )
    return { targetId }
  }

  /**
   * Opens or focuses `https://www.instagram.com/` inside Ditto Desktop's
   * dedicated Chrome profile.
   */
  async openHomeTab(): Promise<{ targetId: string }> {
    const runtime = await this.ensureRuntimeWithCdp(INSTAGRAM_HOME_URL)
    const targetId = await this.findOrCreateInstagramTab(
      runtime,
      INSTAGRAM_HOME_URL,
      { navigateIfDifferent: false, activate: true }
    )
    return { targetId }
  }

  /**
   * Probes whether an Instagram tab in Ditto Desktop's local Chrome profile
   * has a signed-in user session, strictly via non-secret DOM/URL inspection.
   */
  async probeSession(targetId?: string): Promise<InstagramSessionProbe> {
    const runtime = this.getRuntime()
    if (!runtime || typeof runtime.sendCdp !== "function") {
      throw new InstagramCdpError(
        "browser_unavailable",
        "Ditto Desktop's local Chrome browser runtime is unavailable."
      )
    }
    const resolvedTargetId =
      targetId ??
      (await this.findOrCreateInstagramTab(runtime, INSTAGRAM_HOME_URL, {
        navigateIfDifferent: false,
        activate: false,
      }))
    const session = await this.attachTarget(runtime, resolvedTargetId)
    try {
      const raw = await session.evaluate<Partial<InstagramSessionProbe>>(
        PROBE_SESSION_EXPRESSION
      )
      const username = normalizeInstagramUsername(
        typeof raw?.username === "string" ? raw.username : ""
      )
      const displayName =
        typeof raw?.displayName === "string" && raw.displayName.trim()
          ? raw.displayName.trim()
          : username
      return {
        signedIn: Boolean(raw?.signedIn) && !raw?.onLoginOrChallenge,
        onLoginOrChallenge: Boolean(raw?.onLoginOrChallenge),
        username,
        displayName,
        currentUrl: typeof raw?.currentUrl === "string" ? raw.currentUrl : "",
      }
    } finally {
      await session.detach()
    }
  }

  /**
   * Clears `https://www.instagram.com` and `https://instagram.com` site data
   * inside the local Chrome profile when disconnecting so the session is
   * signed out cleanly.
   */
  async clearOriginSession(): Promise<boolean> {
    const runtime = this.getRuntime()
    if (!runtime || typeof runtime.sendCdp !== "function") return false
    const status = runtime.status() as { running?: boolean } | null
    if (!status?.running) return false
    let clearedAll = true
    for (const origin of [INSTAGRAM_WEB_ORIGIN, "https://instagram.com"]) {
      try {
        await runtime.sendCdp("Storage.clearDataForOrigin", {
          origin,
          storageTypes: "all",
        })
      } catch {
        clearedAll = false
      }
    }
    return clearedAll
  }

  /**
   * Drives Instagram's web composer inside Ditto Desktop's special Chrome
   * profile to publish a single-image (1 file) or carousel (2–10 files) post
   * with caption. Serialized per driver instance so concurrent immediate and
   * scheduled publishes never contend on the same Instagram composer tab.
   */
  publishPost(
    input: InstagramPublishPostInput
  ): Promise<InstagramPublishPostResult> {
    const run = this.publishQueue.then(() => this.publishPostInner(input))
    this.publishQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /**
   * Confirms the attached Instagram tab is signed in and, when
   * `expectedUsername` is set, that it is signed in as that account. Shared
   * by composer publishing and Instagram-held scheduling.
   */
  private async verifySignedInAccount(
    session: CdpSession,
    input: { readonly expectedUsername?: string; readonly signal?: AbortSignal }
  ): Promise<Partial<InstagramSessionProbe>> {
    await session.send("Page.enable").catch(() => undefined)
    await session.send("DOM.enable").catch(() => undefined)

    // Ensure we are on an allowed instagram.com page and not on signup.
    // A brand-new tab from Target.createTarget can still sit at about:blank
    // before the navigation commits; treat blank/empty URLs as not loaded yet
    // and fall through to loading INSTAGRAM_HOME_URL while refusing every real
    // non-Instagram host.
    let probe: Partial<InstagramSessionProbe> | undefined =
      await evaluateSessionProbeDuringNavigation(session)
    if (
      probe?.currentUrl &&
      !isPendingInstagramNavigationUrl(probe.currentUrl)
    ) {
      assertAllowedInstagramWebUrl(probe.currentUrl)
    }
    if (!probe?.signedIn) {
      const nav = await session.send<{ errorText?: string }>("Page.navigate", {
        url: INSTAGRAM_HOME_URL,
      })
      if (nav?.errorText) {
        throw new InstagramCdpError(
          "failed",
          `Could not load Instagram in Ditto Desktop Chrome: ${nav.errorText}`
        )
      }
      const probeDeadline = this.now() + this.stepTimeoutMs
      while (this.now() < probeDeadline) {
        throwIfAborted(input.signal)
        probe = await evaluateSessionProbeDuringNavigation(session)
        if (
          probe?.currentUrl &&
          !isPendingInstagramNavigationUrl(probe.currentUrl)
        ) {
          assertAllowedInstagramWebUrl(probe.currentUrl)
        }
        if (probe?.signedIn || probe?.onLoginOrChallenge) break
        await sleepAbortable(this.pollIntervalMs, input.signal)
      }
    }
    if (
      probe?.currentUrl &&
      !isPendingInstagramNavigationUrl(probe.currentUrl)
    ) {
      assertAllowedInstagramWebUrl(probe.currentUrl)
    }
    if (!probe?.signedIn || probe?.onLoginOrChallenge) {
      throw new InstagramCdpError(
        "session_expired",
        "Your Instagram session in Ditto Desktop Chrome is signed out. Sign in to instagram.com in Ditto Desktop first."
      )
    }

    if (input.expectedUsername !== undefined) {
      const expected = normalizeInstagramUsername(input.expectedUsername)
      if (!expected) {
        throw new InstagramCdpError(
          "account_mismatch",
          "Could not confirm the active Instagram account in Ditto Desktop Chrome matches the approved account."
        )
      }
      let live = normalizeInstagramUsername(
        typeof probe.username === "string" ? probe.username : ""
      )
      if (!live) {
        const navigation = await session.send<{ errorText?: string }>(
          "Page.navigate",
          { url: INSTAGRAM_HOME_URL }
        )
        if (navigation?.errorText) {
          throw new InstagramCdpError(
            "failed",
            `Could not load Instagram to confirm the active account: ${navigation.errorText}`
          )
        }
        const usernameDeadline = this.now() + this.stepTimeoutMs
        while (this.now() < usernameDeadline) {
          throwIfAborted(input.signal)
          probe = await evaluateSessionProbeDuringNavigation(session)
          if (
            probe?.currentUrl &&
            !isPendingInstagramNavigationUrl(probe.currentUrl)
          ) {
            assertAllowedInstagramWebUrl(probe.currentUrl)
          }
          if (probe?.onLoginOrChallenge) {
            throw new InstagramCdpError(
              "session_expired",
              "Your Instagram session in Ditto Desktop Chrome is signed out. Sign in to instagram.com in Ditto Desktop first."
            )
          }
          live = normalizeInstagramUsername(
            typeof probe?.username === "string" ? probe.username : ""
          )
          if (live) break
          await sleepAbortable(this.pollIntervalMs, input.signal)
        }
      }
      if (!live || live !== expected) {
        throw new InstagramCdpError(
          "account_mismatch",
          live
            ? `Instagram in Ditto Desktop Chrome is signed in as @${live}, not the approved account @${expected}. Switch back to @${expected} or reconnect Instagram first.`
            : "Could not confirm the active Instagram account in Ditto Desktop Chrome matches the approved account."
        )
      }
    }
    return probe ?? {}
  }

  /**
   * Asks Instagram itself to hold a post until `scheduledForMs`
   * (`instagram_native_schedule`). Serialized with `publishPost` on the same
   * queue. See `instagramNativeSchedule.ts` for the page protocol and the
   * meaning of each outcome.
   */
  scheduleNative(
    input: InstagramNativeScheduleInput
  ): Promise<InstagramNativeScheduleResult> {
    const run = this.publishQueue.then(() => this.scheduleNativeInner(input))
    this.publishQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async scheduleNativeInner(
    input: InstagramNativeScheduleInput
  ): Promise<InstagramNativeScheduleResult> {
    throwIfAborted(input.signal)
    if (input.media.length === 0 || input.media.length > 10) {
      return { outcome: "not_created", reason: "invalid_media" }
    }
    const runtime = await this.ensureRuntimeWithCdp(INSTAGRAM_HOME_URL)
    throwIfAborted(input.signal)
    const targetId = await this.findOrCreateInstagramTab(
      runtime,
      INSTAGRAM_HOME_URL,
      { navigateIfDifferent: false, activate: false }
    )
    const session = await this.attachTarget(runtime, targetId)
    try {
      await this.verifySignedInAccount(session, input)

      // 1. Upload each photo. Nothing is published by an upload.
      const uploads: InstagramNativeUploadedPhoto[] = []
      for (const item of input.media) {
        throwIfAborted(input.signal)
        const bytes = await fs.promises.readFile(item.path)
        const uploaded = sanitizeNativeUploadResult(
          await session.evaluate(
            buildNativeUploadExpression({
              base64: bytes.toString("base64"),
              mimeType: item.mimeType,
              isSidecar: input.media.length > 1,
            })
          )
        )
        if (!uploaded.ok || !uploaded.uploadId) {
          if (uploaded.code === "needs_sign_in") {
            throw new InstagramCdpError(
              "session_expired",
              "Your Instagram session in Ditto Desktop Chrome is signed out. Sign in to instagram.com in Ditto Desktop first."
            )
          }
          return { outcome: "not_created", reason: uploaded.code }
        }
        uploads.push({
          uploadId: uploaded.uploadId,
          width: uploaded.width ?? 0,
          height: uploaded.height ?? 0,
        })
      }

      // 2. Configure with `scheduled_publish_time`. From here the post may
      // exist on Instagram, so the caller records dispatch first.
      throwIfAborted(input.signal)
      input.onBeforeConfigure?.()
      let configured: InstagramNativeConfigureResult
      try {
        configured = sanitizeNativeConfigureResult(
          await session.evaluate(
            buildNativeConfigureExpression({
              caption: input.caption,
              uploads,
              scheduledPublishTimeSec: Math.floor(input.scheduledForMs / 1000),
            })
          )
        )
      } catch {
        return { outcome: "uncertain" }
      }
      switch (configured.code) {
        case "scheduled":
        case "published_immediately":
          return {
            outcome:
              configured.code === "scheduled"
                ? "scheduled"
                : "published_immediately",
            ...(configured.mediaId ? { mediaId: configured.mediaId } : {}),
            ...(configured.postUrl ? { postUrl: configured.postUrl } : {}),
          }
        case "schedule_unsupported":
        case "configure_failed":
        case "needs_sign_in":
        case "wrong_host":
          return { outcome: "not_created", reason: configured.code }
        default:
          return { outcome: "uncertain" }
      }
    } finally {
      await session.detach()
    }
  }

  private async publishPostInner(
    input: InstagramPublishPostInput
  ): Promise<InstagramPublishPostResult> {
    throwIfAborted(input.signal)
    if (input.mediaPaths.length === 0 || input.mediaPaths.length > 10) {
      throw new InstagramCdpError(
        "upload_failed",
        "Instagram posts require between 1 and 10 image files."
      )
    }

    const runtime = await this.ensureRuntimeWithCdp(INSTAGRAM_HOME_URL)
    throwIfAborted(input.signal)

    const targetId = await this.findOrCreateInstagramTab(
      runtime,
      INSTAGRAM_HOME_URL,
      { navigateIfDifferent: false, activate: true }
    )
    const session = await this.attachTarget(runtime, targetId)
    try {
      const probe = await this.verifySignedInAccount(session, input)

      // 1. Open Create -> Post modal
      const createDeadline = this.now() + this.stepTimeoutMs
      let inputReady = false
      let clickedCreate = false
      while (this.now() < createDeadline) {
        throwIfAborted(input.signal)
        if (!clickedCreate) {
          const triggerResult = await session.evaluate<string>(
            OPEN_CREATE_TRIGGER_EXPRESSION
          )
          if (triggerResult === "opened") {
            inputReady = true
            break
          }
          if (triggerResult === "clicked") {
            clickedCreate = true
          }
        }
        const modalState = await session.evaluate<string>(
          ENSURE_POST_MODAL_EXPRESSION
        )
        if (modalState === "input_ready") {
          inputReady = true
          break
        }
        await sleepAbortable(this.pollIntervalMs, input.signal)
      }
      if (!inputReady) {
        throw new InstagramCdpError(
          "composer_unavailable",
          "Could not open Instagram's Create post dialog in Ditto Desktop Chrome."
        )
      }

      // 2. Attach single image or carousel (2-10 images) via DOM.setFileInputFiles
      const doc = await session.send<{ root?: { nodeId?: number } }>(
        "DOM.getDocument",
        { depth: -1 }
      )
      const rootNodeId = doc?.root?.nodeId
      if (typeof rootNodeId !== "number") {
        throw new InstagramCdpError(
          "upload_failed",
          "Could not inspect Instagram's upload dialog DOM."
        )
      }
      let query = await session.send<{ nodeId?: number }>("DOM.querySelector", {
        nodeId: rootNodeId,
        selector: 'div[role="dialog"] input[type="file"]',
      })
      if (typeof query?.nodeId !== "number" || query.nodeId <= 0) {
        query = await session.send<{ nodeId?: number }>("DOM.querySelector", {
          nodeId: rootNodeId,
          selector: 'input[type="file"][accept*="image"]',
        })
      }
      const fileNodeId = query?.nodeId
      if (typeof fileNodeId !== "number" || fileNodeId <= 0) {
        throw new InstagramCdpError(
          "upload_failed",
          "Could not locate Instagram's image upload input."
        )
      }
      await session.send("DOM.setFileInputFiles", {
        nodeId: fileNodeId,
        files: [...input.mediaPaths],
      })

      // 3. Advance through Crop ("Next") -> Filters ("Next") -> Caption step
      await this.waitAndClickDialogButton(session, "Next", input.signal)
      await sleepAbortable(this.pollIntervalMs, input.signal)
      await this.waitAndClickDialogButton(session, "Next", input.signal)

      // 4. Focus caption box and insert caption via Input.insertText.
      // If Instagram's Crop -> Filters transition took longer than one poll
      // interval and swallowed the second "Next" click, advance "Next" up to
      // two extra times while waiting for the caption editor to appear.
      const captionDeadline = this.now() + this.stepTimeoutMs
      const nextExpr = buildClickDialogButtonExpression("Next")
      let captionFocused = false
      let captionPolls = 0
      let extraNextClicks = 0
      while (this.now() < captionDeadline) {
        throwIfAborted(input.signal)
        const focusRes = await session.evaluate<string>(
          FOCUS_CAPTION_EXPRESSION
        )
        if (focusRes === "focused") {
          captionFocused = true
          break
        }
        captionPolls += 1
        if (
          focusRes === "not_found" &&
          captionPolls % 2 === 0 &&
          extraNextClicks < 2
        ) {
          const nextRes = await session.evaluate<string>(nextExpr)
          if (nextRes === "clicked") {
            extraNextClicks += 1
          }
        }
        await sleepAbortable(this.pollIntervalMs, input.signal)
      }
      if (!captionFocused) {
        throw new InstagramCdpError(
          "composer_unavailable",
          "Could not locate Instagram's caption editor."
        )
      }
      if (input.caption.trim().length > 0) {
        await session.send("Input.insertText", { text: input.caption })
      }
      if (input.location?.trim()) {
        await session
          .evaluate(buildFillLocationExpression(input.location.trim()))
          .catch(() => undefined)
      }
      if (input.altTexts && input.altTexts.some((a) => Boolean(a?.trim()))) {
        await session
          .evaluate(buildFillAltTextsExpression(input.altTexts))
          .catch(() => undefined)
      }

      // 5. Click "Share" and wait for confirmation
      await this.clickShareButton(session, input)

      const shareDeadline = this.now() + this.shareTimeoutMs
      let capturedPostUrl = ""
      while (this.now() < shareDeadline) {
        throwIfAborted(input.signal)
        const outcome = await session.evaluate<{
          status?: string
          postUrl?: string
        }>(CHECK_SHARE_OUTCOME_EXPRESSION)
        if (outcome?.status === "shared") {
          capturedPostUrl =
            typeof outcome.postUrl === "string" ? outcome.postUrl.trim() : ""
          const username = normalizeInstagramUsername(
            typeof probe?.username === "string" ? probe.username : ""
          )
          const profileUrl = username
            ? `${INSTAGRAM_WEB_ORIGIN}/${username}/`
            : INSTAGRAM_HOME_URL
          const safePostUrl =
            capturedPostUrl &&
            (() => {
              try {
                assertAllowedInstagramWebUrl(capturedPostUrl)
                return true
              } catch {
                return false
              }
            })()
              ? capturedPostUrl
              : undefined
          return {
            ...(safePostUrl ? { postUrl: safePostUrl } : {}),
            ...(safePostUrl && extractPostIdFromUrl(safePostUrl)
              ? { postId: extractPostIdFromUrl(safePostUrl) }
              : {}),
            profileUrl,
            mediaCount: input.mediaPaths.length,
            isCarousel: input.mediaPaths.length >= 2,
            publishedAt: new Date(this.now()).toISOString(),
          }
        }
        if (outcome?.status === "error") {
          throw new InstagramCdpError(
            "upload_failed",
            "Instagram reported an error while sharing the post."
          )
        }
        await sleepAbortable(this.pollIntervalMs, input.signal)
      }

      throw new InstagramCdpError(
        "share_timeout",
        "Instagram did not confirm sharing before timing out. Check Instagram before retrying."
      )
    } finally {
      await session.detach()
    }
  }

  /**
   * Clicks Share with the dispatch mark taken first. A Share evaluate whose
   * reply is lost may still have clicked, so the mark is released only when
   * every evaluate that answered reported a known "nothing clicked" value.
   */
  private async clickShareButton(
    session: CdpSession,
    input: InstagramPublishPostInput
  ): Promise<void> {
    input.onBeforeShareClick?.()
    let mayHaveClicked = false
    try {
      const deadline = this.now() + this.stepTimeoutMs
      const expr = buildClickDialogButtonExpression("Share")
      while (this.now() < deadline) {
        throwIfAborted(input.signal)
        let outcome: unknown
        try {
          outcome = await session.evaluate<string>(expr)
        } catch (err) {
          // `evaluate` reports a page-side script exception as code "failed".
          // `el.click()` never rethrows listener errors, so that exception
          // happened before the click and nothing was dispatched. Any other
          // error (lost reply, navigation) may follow a click and stays
          // ambiguous.
          if (!(err instanceof InstagramCdpError && err.code === "failed")) {
            mayHaveClicked = true
          }
          throw err
        }
        if (outcome === "clicked") return
        if (
          outcome !== "no_dialog" &&
          outcome !== "disabled" &&
          outcome !== "not_found"
        ) {
          mayHaveClicked = true
        }
        await sleepAbortable(this.pollIntervalMs, input.signal)
      }
      throw new InstagramCdpError(
        "composer_unavailable",
        'Could not find or click Instagram\'s "Share" button.'
      )
    } catch (err) {
      if (!mayHaveClicked) input.onShareNotClicked?.()
      throw err
    }
  }

  private async waitAndClickDialogButton(
    session: CdpSession,
    label: "Next",
    signal?: AbortSignal
  ): Promise<void> {
    const deadline = this.now() + this.stepTimeoutMs
    const expr = buildClickDialogButtonExpression(label)
    while (this.now() < deadline) {
      throwIfAborted(signal)
      const outcome = await session.evaluate<string>(expr)
      if (outcome === "clicked") return
      await sleepAbortable(this.pollIntervalMs, signal)
    }
    throw new InstagramCdpError(
      "composer_unavailable",
      `Could not find or click Instagram's "${label}" button.`
    )
  }
}
