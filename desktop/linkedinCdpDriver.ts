/**
 * Local Chrome CDP driver for LinkedIn Messaging (`https://www.linkedin.com`)
 * running strictly inside Ditto Desktop's dedicated local Chrome profile
 * (`SystemChromeCdpRuntime` via `--remote-debugging-pipe`).
 *
 * Security invariants:
 * - NEVER reads, exports, stores, or logs LinkedIn cookies or credentials
 *   (`li_at`, `JSESSIONID`, passwords, or OAuth tokens).
 * - NEVER automates account signup or login; users sign in themselves in
 *   Ditto Desktop's local Chrome profile.
 * - Strict HTTPS host allowlist: `linkedin.com`, `www.linkedin.com`.
 * - Clears `https://www.linkedin.com` origin data via CDP on disconnect.
 */
import type { BrowserRuntime } from "./localBrowser"

export const LINKEDIN_WEB_ORIGIN = "https://www.linkedin.com"
export const LINKEDIN_LOGIN_URL = "https://www.linkedin.com/login"
export const LINKEDIN_MESSAGING_URL = "https://www.linkedin.com/messaging/"

const ALLOWED_LINKEDIN_HOSTS = new Set(["linkedin.com", "www.linkedin.com"])
const FORBIDDEN_SIGNUP_PREFIXES = ["/signup", "/reg/"]
const DEFAULT_POLL_INTERVAL_MS = 1_000
const DEFAULT_LOGIN_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_STEP_TIMEOUT_MS = 20_000

export interface LinkedInSessionProbe {
  readonly signedIn: boolean
  readonly onLoginOrChallenge?: boolean
  readonly accountId?: string
  readonly displayName?: string
  readonly handle?: string
  readonly currentUrl?: string
}

export interface LinkedInConversationRow {
  readonly id: string
  readonly title: string
  readonly kind: "direct" | "group"
  readonly hasUnread: boolean
  readonly latestMessageAt: string
}

export interface LinkedInMessageRow {
  readonly id: string
  readonly content: string
  readonly timestamp: string
  readonly author: {
    readonly id: string
    readonly displayName: string
    readonly handle: string
    readonly isSelf: boolean
  }
}

export interface LinkedInSendReceipt {
  readonly id: string
  readonly timestamp: string
}

export interface LinkedInCdpDriverOptions {
  readonly getRuntime: () => BrowserRuntime
  readonly pollIntervalMs?: number
  readonly loginTimeoutMs?: number
  readonly stepTimeoutMs?: number
}

export function assertAllowedLinkedInWebUrl(rawUrl: string): URL {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("Invalid LinkedIn URL.")
  }
  const host = parsed.hostname.toLowerCase()
  if (parsed.protocol !== "https:" || !ALLOWED_LINKEDIN_HOSTS.has(host)) {
    throw new Error(`Disallowed LinkedIn host: ${host || "(empty)"}`)
  }
  const pathname = parsed.pathname.toLowerCase()
  for (const prefix of FORBIDDEN_SIGNUP_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix)) {
      throw new Error("Automated LinkedIn account signup is forbidden.")
    }
  }
  return parsed
}

function assertSafeThreadId(channelId: string): string {
  const trimmed = String(channelId || "").trim()
  if (
    !trimmed ||
    trimmed.length > 150 ||
    !/^[A-Za-z0-9._:@-]+$/.test(trimmed)
  ) {
    throw new Error("Invalid LinkedIn conversation identifier.")
  }
  return trimmed
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("LinkedIn browser action aborted.")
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
      reject(new Error("LinkedIn browser action aborted."))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

const PROBE_LINKEDIN_SESSION_EXPRESSION = `(() => {
  const href = String(window.location.href || "");
  const pathname = String(window.location.pathname || "").toLowerCase();
  const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
  const onLoginOrChallenge =
    hasPasswordInput ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/uas/login") ||
    pathname.startsWith("/checkpoint/") ||
    pathname.startsWith("/signup") ||
    pathname.startsWith("/reg/");
  if (onLoginOrChallenge) {
    return { signedIn: false, onLoginOrChallenge: true, currentUrl: href };
  }
  const profileLink = document.querySelector('a[href*="/in/"]');
  let handle = "";
  if (profileLink) {
    const m = /\\/in\\/([^/?#]+)/i.exec(profileLink.getAttribute("href") || "");
    if (m) handle = m[1];
  }
  const navImg = document.querySelector('img.global-nav__me-photo, nav img[alt]');
  const displayName = (navImg?.getAttribute("alt") || handle || "").trim();
  const hasSignedInNav = Boolean(
    document.querySelector('#global-nav, a[href*="/messaging"], .msg-conversations-container')
  );
  return {
    signedIn: hasSignedInNav,
    onLoginOrChallenge: false,
    handle,
    displayName,
    currentUrl: href,
  };
})()`

const LIST_LINKEDIN_CONVERSATIONS_EXPRESSION = `(() => {
  const items = Array.from(
    document.querySelectorAll('.msg-conversation-listitem, li[class*="msg-conversation"]')
  );
  return items.slice(0, 100).map((item, idx) => {
    const link = item.querySelector('a[href*="/messaging/thread/"]');
    const href = link?.getAttribute("href") || "";
    const match = /\\/messaging\\/thread\\/([^/?#]+)/.exec(href);
    const id =
      (match && match[1]) ||
      item.getAttribute("data-conversation-id") ||
      item.getAttribute("id") ||
      "";
    const titleEl = item.querySelector(
      '.msg-conversation-listitem__participant-names, .msg-conversation-card__participant-names, h3'
    );
    const timeEl = item.querySelector('time');
    const unread = Boolean(
      item.querySelector('.notification-badge, .msg-conversation-card__unread-count')
    );
    return {
      id: String(id).trim(),
      title: String(titleEl?.textContent || "LinkedIn Conversation").replace(/\\s+/g, " ").trim(),
      kind: "direct",
      hasUnread: unread,
      latestMessageAt: String(timeEl?.getAttribute("datetime") || timeEl?.textContent || "").trim(),
      order: idx,
    };
  }).filter((row) => Boolean(row.id));
})()`

function buildReadMessagesExpression(limit: number): string {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)))
  return `(() => {
    const items = Array.from(
      document.querySelectorAll('.msg-s-message-list__event, li[data-event-urn]')
    );
    const out = [];
    for (let i = items.length - 1; i >= 0 && out.length < ${safeLimit}; i--) {
      const el = items[i];
      const bodyEl = el.querySelector('.msg-s-event-listitem__body, p');
      const content = String(bodyEl?.textContent || "").trim();
      if (!content) continue;
      const id = String(
        el.getAttribute("data-event-urn") ||
          el.getAttribute("id") ||
          ("msg-" + i)
      ).trim();
      const authorEl = el.querySelector('.msg-s-message-group__name, a[href*="/in/"]');
      const displayName = String(authorEl?.textContent || "Unknown").replace(/\\s+/g, " ").trim();
      const timeEl = el.querySelector('time');
      const isSelf = Boolean(
        el.classList.contains("msg-s-message-list__event--self") ||
          el.querySelector('[data-is-self="true"]')
      );
      out.push({
        id,
        content,
        timestamp: String(timeEl?.getAttribute("datetime") || timeEl?.textContent || "").trim(),
        author: { id: "", displayName, handle: "", isSelf },
      });
    }
    return out;
  })()`
}

function buildSendMessageExpression(content: string): string {
  const serialized = JSON.stringify(content)
  return `(async () => {
    const text = ${serialized};
    const editor = document.querySelector(
      '.msg-form__contenteditable[contenteditable="true"], [role="textbox"][contenteditable="true"]'
    );
    if (!editor) {
      return { ok: false, reason: "composer_not_found" };
    }
    editor.focus();
    const sel = window.getSelection();
    if (sel) {
      sel.selectAllChildren(editor);
      sel.deleteFromDocument();
    }
    document.execCommand("insertText", false, text);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    const sendBtn = document.querySelector(
      'button.msg-form__send-button, button[type="submit"][class*="msg-form"]'
    );
    if (!sendBtn || sendBtn.disabled) {
      return { ok: false, reason: "send_button_unavailable" };
    }
    sendBtn.click();
    await new Promise((r) => setTimeout(r, 750));
    const events = Array.from(
      document.querySelectorAll('.msg-s-message-list__event, li[data-event-urn]')
    );
    for (let i = events.length - 1; i >= Math.max(0, events.length - 5); i--) {
      const el = events[i];
      const body = String(el.querySelector('.msg-s-event-listitem__body, p')?.textContent || "").trim();
      if (body === text) {
        const id = String(el.getAttribute("data-event-urn") || el.getAttribute("id") || "").trim();
        return { ok: true, id, timestamp: new Date().toISOString() };
      }
    }
    return { ok: true, id: "", timestamp: new Date().toISOString() };
  })()`
}

export class LinkedInCdpDriver {
  private readonly getRuntime: () => BrowserRuntime
  private readonly pollIntervalMs: number
  private readonly loginTimeoutMs: number
  private readonly stepTimeoutMs: number
  private opQueue: Promise<unknown> = Promise.resolve()

  constructor(options: LinkedInCdpDriverOptions) {
    this.getRuntime = options.getRuntime
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.loginTimeoutMs = options.loginTimeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS
    this.stepTimeoutMs = options.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opQueue.then(fn, fn)
    this.opQueue = run.catch(() => undefined)
    return run
  }

  private async ensureRuntime(initialUrl: string): Promise<BrowserRuntime> {
    assertAllowedLinkedInWebUrl(initialUrl)
    const runtime = this.getRuntime()
    if (!runtime || typeof runtime.sendCdp !== "function") {
      throw new Error(
        "Ditto Desktop's local Chrome browser runtime is unavailable."
      )
    }
    await runtime.ensureRunning({ initialUrl })
    return runtime
  }

  private async withLinkedInPage<T>(
    targetUrl: string,
    fn: (evaluate: <R>(expr: string) => Promise<R | undefined>) => Promise<T>,
    options: { activate?: boolean; navigate?: boolean } = {}
  ): Promise<T> {
    return this.serialize(() =>
      this.withLinkedInPageExclusive(targetUrl, fn, options)
    )
  }

  private async waitForNavigation(
    evaluate: <R>(expr: string) => Promise<R | undefined>,
    parsedTarget: URL
  ): Promise<void> {
    const normalizePath = (p: string) => p.replace(/\/+$/, "") || "/"
    const expectedPath = normalizePath(parsedTarget.pathname)
    const deadline = Date.now() + this.stepTimeoutMs
    const waitInterval = Math.min(this.pollIntervalMs, 100)
    while (Date.now() < deadline) {
      const state = await evaluate<{ href?: string; readyState?: string }>(
        `(() => ({ href: String(window.location.href || ""), readyState: String(document.readyState || "") }))()`
      ).catch(() => undefined)
      const ready =
        state?.readyState === "interactive" || state?.readyState === "complete"
      if (ready && state?.href) {
        try {
          const cur = new URL(state.href)
          const curPath = normalizePath(cur.pathname)
          const isAuthPage =
            curPath.startsWith("/login") ||
            curPath.startsWith("/uas/login") ||
            curPath.startsWith("/checkpoint") ||
            curPath.startsWith("/authwall")
          const matchesTarget =
            expectedPath === "/messaging"
              ? curPath === "/messaging" || curPath.startsWith("/messaging/")
              : expectedPath === "/login"
                ? isAuthPage ||
                  curPath.startsWith("/feed") ||
                  curPath.startsWith("/messaging")
                : curPath === expectedPath
          if (matchesTarget || isAuthPage) {
            return
          }
        } catch {
          // Keep polling until the navigated document URL settles.
        }
      }
      await sleepAbortable(waitInterval)
    }
    throw new Error("Timed out waiting for LinkedIn page navigation.")
  }

  private async withLinkedInPageExclusive<T>(
    targetUrl: string,
    fn: (evaluate: <R>(expr: string) => Promise<R | undefined>) => Promise<T>,
    options: { activate?: boolean; navigate?: boolean } = {}
  ): Promise<T> {
    const parsedTarget = assertAllowedLinkedInWebUrl(targetUrl)
    const runtime = await this.ensureRuntime(parsedTarget.toString())
    const targetsRes = (await runtime.sendCdp!("Target.getTargets")) as {
      targetInfos?: readonly {
        targetId?: string
        type?: string
        url?: string
      }[]
    }
    const existing = (targetsRes?.targetInfos ?? []).find((t) => {
      if (t.type !== "page" || !t.targetId || !t.url) return false
      try {
        return ALLOWED_LINKEDIN_HOSTS.has(new URL(t.url).hostname.toLowerCase())
      } catch {
        return false
      }
    })
    let targetId: string
    let createdNewTarget = false
    if (existing?.targetId) {
      targetId = existing.targetId
      if (options.activate) {
        await runtime.sendCdp!("Target.activateTarget", { targetId }).catch(
          () => undefined
        )
      }
    } else {
      const created = (await runtime.sendCdp!("Target.createTarget", {
        url: parsedTarget.toString(),
      })) as { targetId?: string }
      if (!created?.targetId) {
        throw new Error("Could not open LinkedIn tab in local Chrome profile.")
      }
      targetId = created.targetId
      createdNewTarget = true
    }

    const attached = (await runtime.sendCdp!("Target.attachToTarget", {
      targetId,
      flatten: true,
    })) as { sessionId?: string }
    const sessionId = attached?.sessionId
    if (!sessionId) {
      throw new Error("Could not attach CDP session to LinkedIn tab.")
    }

    try {
      const evaluate = async <R>(
        expression: string
      ): Promise<R | undefined> => {
        const res = (await runtime.sendCdp!(
          "Runtime.evaluate",
          {
            expression,
            returnByValue: true,
            awaitPromise: true,
          },
          { sessionId, timeoutMs: this.stepTimeoutMs }
        )) as {
          result?: { value?: R }
          exceptionDetails?: { text?: string }
        }
        if (res?.exceptionDetails) {
          throw new Error(
            res.exceptionDetails.text || "LinkedIn page evaluation failed."
          )
        }
        return res?.result?.value
      }

      let navigated = createdNewTarget
      if (
        !createdNewTarget &&
        options.navigate &&
        existing?.url !== parsedTarget.toString()
      ) {
        await runtime.sendCdp!(
          "Page.navigate",
          { url: parsedTarget.toString() },
          { sessionId, timeoutMs: this.stepTimeoutMs }
        )
        navigated = true
      }
      if (navigated) {
        await this.waitForNavigation(evaluate, parsedTarget)
      }
      return await fn(evaluate)
    } finally {
      await runtime.sendCdp!("Target.detachFromTarget", { sessionId }).catch(
        () => undefined
      )
    }
  }

  async probeSession(): Promise<LinkedInSessionProbe> {
    const result = await this.withLinkedInPage(
      LINKEDIN_MESSAGING_URL,
      (evaluate) =>
        evaluate<LinkedInSessionProbe>(PROBE_LINKEDIN_SESSION_EXPRESSION),
      { activate: false, navigate: false }
    )
    return result ?? { signedIn: false }
  }

  async openHumanLogin(
    loginUrl = LINKEDIN_LOGIN_URL,
    options: { signal?: AbortSignal } = {}
  ): Promise<LinkedInSessionProbe> {
    const safeUrl = assertAllowedLinkedInWebUrl(loginUrl).toString()
    throwIfAborted(options.signal)
    await this.withLinkedInPage(safeUrl, async () => undefined, {
      activate: true,
      navigate: true,
    })

    const deadline = Date.now() + this.loginTimeoutMs
    while (Date.now() < deadline) {
      throwIfAborted(options.signal)
      const probe = await this.probeSession()
      if (probe.signedIn) {
        return probe
      }
      await sleepAbortable(this.pollIntervalMs, options.signal)
    }
    return { signedIn: false }
  }

  async listConversations(
    _accountId: string
  ): Promise<LinkedInConversationRow[]> {
    return this.withLinkedInPage(
      LINKEDIN_MESSAGING_URL,
      async (evaluate) => {
        const probe = await evaluate<LinkedInSessionProbe>(
          PROBE_LINKEDIN_SESSION_EXPRESSION
        )
        if (!probe?.signedIn) {
          throw new Error(
            "LinkedIn session is signed out. Sign into LinkedIn in Ditto Desktop."
          )
        }
        const rows = await evaluate<LinkedInConversationRow[]>(
          LIST_LINKEDIN_CONVERSATIONS_EXPRESSION
        )
        return Array.isArray(rows) ? rows : []
      },
      { activate: false, navigate: true }
    )
  }

  async readMessages(
    _accountId: string,
    channelId: string,
    limit = 50,
    _beforeId = ""
  ): Promise<LinkedInMessageRow[]> {
    const safeId = assertSafeThreadId(channelId)
    const threadUrl = `${LINKEDIN_MESSAGING_URL}thread/${encodeURIComponent(safeId)}/`
    return this.withLinkedInPage(
      threadUrl,
      async (evaluate) => {
        const probe = await evaluate<LinkedInSessionProbe>(
          PROBE_LINKEDIN_SESSION_EXPRESSION
        )
        if (!probe?.signedIn) {
          throw new Error(
            "LinkedIn session is signed out. Sign into LinkedIn in Ditto Desktop."
          )
        }
        const rows = await evaluate<LinkedInMessageRow[]>(
          buildReadMessagesExpression(limit)
        )
        return Array.isArray(rows) ? rows : []
      },
      { activate: false, navigate: true }
    )
  }

  async sendMessage(
    _accountId: string,
    channelId: string,
    content: string,
    _actionId: string
  ): Promise<LinkedInSendReceipt> {
    const safeId = assertSafeThreadId(channelId)
    const threadUrl = `${LINKEDIN_MESSAGING_URL}thread/${encodeURIComponent(safeId)}/`
    return this.withLinkedInPage(
      threadUrl,
      async (evaluate) => {
        const probe = await evaluate<LinkedInSessionProbe>(
          PROBE_LINKEDIN_SESSION_EXPRESSION
        )
        if (!probe?.signedIn) {
          throw new Error(
            "LinkedIn session is signed out. Sign into LinkedIn in Ditto Desktop."
          )
        }
        const res = await evaluate<{
          ok?: boolean
          id?: string
          timestamp?: string
          reason?: string
        }>(buildSendMessageExpression(content))
        if (!res?.ok) {
          throw new Error(
            `LinkedIn composer could not send message (${res?.reason || "unknown"}).`
          )
        }
        return {
          id: String(res.id || ""),
          timestamp: String(res.timestamp || new Date().toISOString()),
        }
      },
      { activate: false, navigate: true }
    )
  }

  async clearOriginData(origin = LINKEDIN_WEB_ORIGIN): Promise<void> {
    return this.serialize(async () => {
      const safeOrigin = assertAllowedLinkedInWebUrl(origin).origin
      const runtime = this.getRuntime()
      if (!runtime || typeof runtime.sendCdp !== "function") {
        throw new Error(
          "Ditto Desktop's local Chrome browser runtime is unavailable."
        )
      }
      await runtime.sendCdp("Storage.clearDataForOrigin", {
        origin: safeOrigin,
        storageTypes: "all",
      })
    })
  }
}
