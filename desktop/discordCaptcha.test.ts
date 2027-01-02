// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { FakeBrowserWindow, state } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void

  class TinyEmitter {
    private listeners = new Map<string, Set<Listener>>()

    on(event: string, listener: Listener) {
      let set = this.listeners.get(event)
      if (!set) {
        set = new Set()
        this.listeners.set(event, set)
      }
      set.add(listener)
      return this
    }

    once(event: string, listener: Listener) {
      const wrapped: Listener = (...args) => {
        this.listeners.get(event)?.delete(wrapped)
        listener(...args)
      }
      return this.on(event, wrapped)
    }

    removeListener(event: string, listener: Listener) {
      this.listeners.get(event)?.delete(listener)
      return this
    }

    emit(event: string, ...args: unknown[]) {
      for (const listener of [...(this.listeners.get(event) ?? [])]) {
        listener(...args)
      }
      return true
    }
  }

  class FakeWebContents extends TinyEmitter {
    setWindowOpenHandler = vi.fn()
  }

  const shared = {
    windows: [] as InstanceType<typeof MockBrowserWindow>[],
    windowWaiters: [] as Array<
      (win: InstanceType<typeof MockBrowserWindow>) => void
    >,
    partitions: [] as string[],
    userAgents: [] as string[],
    protocolHandler: null as null | ((req: Request) => Promise<Response>),
    unhandleProtocol: vi.fn(),
    clearStorageData: vi.fn().mockResolvedValue(undefined),
    clearCache: vi.fn().mockResolvedValue(undefined),
    sessionFetch: vi
      .fn()
      .mockResolvedValue(new Response("ok", { status: 200 })),
    permissionCheck: null as null | (() => boolean),
    permissionRequest: null as
      | null
      | ((
          _wc: unknown,
          _perm: unknown,
          cb: (allowed: boolean) => void
        ) => void),
  }

  class MockBrowserWindow extends TinyEmitter {
    webContents = new FakeWebContents()
    private destroyed = false

    constructor(_options: unknown) {
      super()
      shared.windows.push(this)
      const waiter = shared.windowWaiters.shift()
      waiter?.(this)
    }

    loadURL = vi.fn().mockResolvedValue(undefined)
    isDestroyed = () => this.destroyed
    close = vi.fn(() => {
      this.destroyed = true
      this.emit("closed")
    })
  }

  return { FakeBrowserWindow: MockBrowserWindow, state: shared }
})

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
  },
  BrowserWindow: FakeBrowserWindow,
  session: {
    fromPartition: vi.fn((partition: string) => {
      state.partitions.push(partition)
      return {
        getUserAgent: vi.fn(
          () =>
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Ditto/3.209.1 Chrome/136.0.0.0 Electron/35.0.0 Safari/537.36"
        ),
        setUserAgent: vi.fn((ua: string) => {
          state.userAgents.push(ua)
        }),
        setPermissionCheckHandler: vi.fn((handler: () => boolean) => {
          state.permissionCheck = handler
        }),
        setPermissionRequestHandler: vi.fn((handler) => {
          state.permissionRequest = handler
        }),
        protocol: {
          handle: vi.fn(
            (scheme: string, handler: (req: Request) => Promise<Response>) => {
              if (scheme === "https") state.protocolHandler = handler
            }
          ),
          unhandle: state.unhandleProtocol,
        },
        fetch: state.sessionFetch,
        clearStorageData: state.clearStorageData,
        clearCache: state.clearCache,
      }
    }),
  },
}))

import {
  buildDiscordCaptchaHTML,
  cancelDiscordCaptcha,
  DISCORD_CAPTCHA_DONE_PREFIX,
  DISCORD_CAPTCHA_PAGE_URL,
  extractDiscordCaptchaTokenFromDoneURL,
  isDiscordCaptchaResourceURL,
  isSupportedDiscordCaptchaChallenge,
  solveDiscordCaptcha,
} from "./discordCaptcha"

describe("desktop Discord interactive CAPTCHA window", () => {
  const waitForNextWindow = () =>
    new Promise<InstanceType<typeof FakeBrowserWindow>>((resolve) => {
      state.windowWaiters.push(resolve)
    })

  beforeEach(() => {
    cancelDiscordCaptcha("closed")
    state.windows = []
    state.windowWaiters = []
    state.partitions = []
    state.userAgents = []
    state.protocolHandler = null
    state.permissionCheck = null
    state.permissionRequest = null
    state.unhandleProtocol.mockClear()
    state.clearStorageData.mockClear()
    state.clearCache.mockClear()
    state.sessionFetch.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("validates supported challenge shapes and rejects malformed inputs", () => {
    expect(
      isSupportedDiscordCaptchaChallenge({
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        rqdata: "opaque-rqdata",
      })
    ).toBe(true)
    expect(
      isSupportedDiscordCaptchaChallenge({
        service: "turnstile",
        sitekey: "0x4AAAAAAA_valid_key",
      })
    ).toBe(true)
    expect(
      isSupportedDiscordCaptchaChallenge({
        service: "recaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
      })
    ).toBe(false)
    expect(
      isSupportedDiscordCaptchaChallenge({
        service: "hcaptcha",
        sitekey: "bad sitekey <script>",
      })
    ).toBe(false)
    expect(
      isSupportedDiscordCaptchaChallenge({
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        rqdata: "x".repeat(9000),
      })
    ).toBe(false)
  })

  it("restricts proxied resource URLs to HTTPS hCaptcha and Cloudflare Turnstile hosts", () => {
    expect(
      isDiscordCaptchaResourceURL("https://js.hcaptcha.com/1/api.js")
    ).toBe(true)
    expect(
      isDiscordCaptchaResourceURL("https://newassets.hcaptcha.com/c/abc/hsw.js")
    ).toBe(true)
    expect(
      isDiscordCaptchaResourceURL(
        "https://challenges.cloudflare.com/turnstile/v0/api.js"
      )
    ).toBe(true)
    expect(
      isDiscordCaptchaResourceURL("https://discord.com/api/v9/users")
    ).toBe(false)
    expect(isDiscordCaptchaResourceURL("https://evil.example/script.js")).toBe(
      false
    )
    expect(isDiscordCaptchaResourceURL("http://js.hcaptcha.com/1/api.js")).toBe(
      false
    )
    expect(
      isDiscordCaptchaResourceURL("https://user:pass@js.hcaptcha.com/1/api.js")
    ).toBe(false)
  })

  it("extracts encoded tokens only from the synthetic completion prefix", () => {
    expect(
      extractDiscordCaptchaTokenFromDoneURL(
        `${DISCORD_CAPTCHA_DONE_PREFIX}${encodeURIComponent("P1_abc+123/==")}`
      )
    ).toBe("P1_abc+123/==")
    expect(
      extractDiscordCaptchaTokenFromDoneURL(DISCORD_CAPTCHA_DONE_PREFIX)
    ).toBeNull()
    expect(
      extractDiscordCaptchaTokenFromDoneURL("https://discord.com/login#token")
    ).toBeNull()
  })

  it("escapes inline JSON config and selects the matching widget script", () => {
    const hcaptchaHTML = buildDiscordCaptchaHTML({
      service: "hcaptcha",
      sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
      rqdata: "</script><img src=x onerror=alert(1)>",
    })
    expect(hcaptchaHTML).not.toContain("</script><img")
    expect(hcaptchaHTML).toContain("\\u003c/script\\u003e")
    expect(hcaptchaHTML).toContain("https://js.hcaptcha.com/1/api.js")

    const turnstileHTML = buildDiscordCaptchaHTML({
      service: "turnstile",
      sitekey: "0x4AAAAAAA_valid_key",
      rqdata: "turnstile-cdata",
    })
    expect(turnstileHTML).toContain(
      "https://challenges.cloudflare.com/turnstile/v0/api.js"
    )
    expect(turnstileHTML).toContain("turnstileOpts.cData = cfg.rqdata")
    expect(turnstileHTML).toContain("turnstile-cdata")
  })

  it("opens an isolated window, serves the challenge on discord.com, blocks other hosts, and returns the solved token", async () => {
    const registerWebContents = vi.fn()
    const nextWindow = waitForNextWindow()
    const promise = solveDiscordCaptcha(
      {
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
        rqdata: "rq-payload",
      },
      { registerWebContents }
    )

    const win = await nextWindow
    expect(registerWebContents).toHaveBeenCalledWith(win.webContents)
    expect(state.partitions[0]).toMatch(/^ditto-discord-captcha-/)
    expect(state.userAgents[0]).toContain("Chrome/136.0.0.0")
    expect(state.userAgents[0]).not.toContain("Electron/")
    expect(state.userAgents[0]).not.toContain("Ditto/")
    expect(state.permissionCheck?.()).toBe(false)
    let granted = true
    state.permissionRequest?.(win.webContents, "media", (allowed) => {
      granted = allowed
    })
    expect(granted).toBe(false)
    expect(win.loadURL).toHaveBeenCalledWith(DISCORD_CAPTCHA_PAGE_URL)

    // Verify protocol handler behavior: serves challenge HTML, proxies hCaptcha, blocks arbitrary hosts.
    expect(state.protocolHandler).not.toBeNull()
    const pageResp = await state.protocolHandler!(
      new Request(DISCORD_CAPTCHA_PAGE_URL)
    )
    expect(pageResp.status).toBe(200)
    expect(pageResp.headers.get("content-security-policy")).toContain(
      "default-src 'none'"
    )
    expect(await pageResp.text()).toContain(
      "a9b5fb07-92ff-493f-86fe-352a2803b3df"
    )

    const hcaptchaReq = new Request("https://js.hcaptcha.com/1/api.js")
    const proxyResp = await state.protocolHandler!(hcaptchaReq)
    expect(proxyResp.status).toBe(200)
    expect(state.sessionFetch).toHaveBeenCalledWith(hcaptchaReq, {
      bypassCustomProtocolHandlers: true,
    })

    const blockedResp = await state.protocolHandler!(
      new Request("https://evil.example/exfil")
    )
    expect(blockedResp.status).toBe(403)

    // Simulate user completing the human check and navigating to the completion URL.
    const preventDefault = vi.fn()
    win.webContents.emit(
      "will-navigate",
      { preventDefault },
      `${DISCORD_CAPTCHA_DONE_PREFIX}${encodeURIComponent("P1_human_solved_token")}`
    )

    await expect(promise).resolves.toEqual({
      ok: true,
      captchaKey: "P1_human_solved_token",
    })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(win.close).toHaveBeenCalledTimes(1)
    expect(state.unhandleProtocol).toHaveBeenCalledWith("https")
    expect(state.clearStorageData).toHaveBeenCalledTimes(1)
    expect(state.clearCache).toHaveBeenCalledTimes(1)
  })

  it("finishes when the completion URL arrives as a redirect", async () => {
    const nextWindow = waitForNextWindow()
    const promise = solveDiscordCaptcha({
      service: "hcaptcha",
      sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
    })
    const win = await nextWindow
    const preventDefault = vi.fn()
    win.webContents.emit(
      "will-redirect",
      { preventDefault },
      `${DISCORD_CAPTCHA_DONE_PREFIX}redirected_token`
    )
    await expect(promise).resolves.toEqual({
      ok: true,
      captchaKey: "redirected_token",
    })
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it("settles as closed when the user closes or cancels the verification window", async () => {
    const nextWindow = waitForNextWindow()
    const promise = solveDiscordCaptcha({
      service: "hcaptcha",
      sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
    })
    const win = await nextWindow
    win.emit("closed")
    await expect(promise).resolves.toEqual({ ok: false, code: "closed" })

    const secondWindow = waitForNextWindow()
    const secondPromise = solveDiscordCaptcha({
      service: "hcaptcha",
      sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
    })
    await secondWindow
    cancelDiscordCaptcha("closed")
    await expect(secondPromise).resolves.toEqual({ ok: false, code: "closed" })
  })

  it("times out cleanly when the user leaves the verification window open", async () => {
    vi.useFakeTimers()
    const nextWindow = waitForNextWindow()
    const promise = solveDiscordCaptcha(
      {
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
      },
      { timeoutMs: 5000 }
    )
    await nextWindow
    await vi.advanceTimersByTimeAsync(5000)
    await expect(promise).resolves.toEqual({ ok: false, code: "timeout" })
  })

  it("rejects unsupported challenges without creating a window", async () => {
    await expect(
      solveDiscordCaptcha({ service: "unknown", sitekey: "bad" })
    ).resolves.toEqual({ ok: false, code: "unsupported" })
    expect(state.windows).toHaveLength(0)
  })

  it("settles as failed and cleans up promptly when the CAPTCHA renderer crashes", async () => {
    const logError = vi.fn()
    const nextWindow = waitForNextWindow()
    const promise = solveDiscordCaptcha(
      {
        service: "hcaptcha",
        sitekey: "a9b5fb07-92ff-493f-86fe-352a2803b3df",
      },
      { logError }
    )
    const win = await nextWindow
    win.webContents.emit(
      "render-process-gone",
      {},
      {
        reason: "crashed",
        exitCode: 11,
      }
    )
    await expect(promise).resolves.toEqual({ ok: false, code: "failed" })
    expect(logError).toHaveBeenCalledWith(
      "Discord verification renderer exited: crashed (11)"
    )
    expect(win.close).toHaveBeenCalledTimes(1)
    expect(state.unhandleProtocol).toHaveBeenCalledWith("https")
    expect(state.clearStorageData).toHaveBeenCalledTimes(1)
    expect(state.clearCache).toHaveBeenCalledTimes(1)
  })
})
