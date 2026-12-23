import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockStart = vi.fn()
vi.mock("@/api/mcpServers", () => ({
  startMCPServerOAuth: (...args: unknown[]) => mockStart(...args),
}))
vi.mock("@/lib/apiBase", () => ({
  getAPIBaseURL: () => "https://api.example.test",
}))

import {
  closeMCPOAuthPaste,
  MCP_OAUTH_PASTE_TTL_MS,
  mcpOAuthPasteRequest,
  openMCPOAuthPaste,
  restoreMCPOAuthPaste,
  startMCPServerOAuthWithRelay,
} from "./mcpOAuthLoopback"

type DesktopWindow = { dittoDesktop?: unknown }

function installDesktopRelay(
  start: ReturnType<typeof vi.fn>,
  expectState: ReturnType<typeof vi.fn> | null = vi
    .fn()
    .mockResolvedValue({ ok: true })
) {
  const stop = vi.fn().mockResolvedValue({ ok: true })
  ;(window as unknown as DesktopWindow).dittoDesktop = {
    oauthLoopback: expectState
      ? { start, stop, expect: expectState }
      : { start, stop },
  }
  return stop
}

describe("startMCPServerOAuthWithRelay", () => {
  beforeEach(() => {
    mockStart.mockReset()
    closeMCPOAuthPaste()
  })
  afterEach(() => {
    delete (window as unknown as DesktopWindow).dittoDesktop
  })

  it("on web offers no port and opens the paste step for a paste flow", async () => {
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize",
        redirect_mode: "paste",
        redirect_uri: "http://127.0.0.1:53682/callback",
      },
    })
    await startMCPServerOAuthWithRelay("s1", { companyId: "co" })
    expect(mockStart).toHaveBeenCalledWith("s1", { loopbackPort: undefined })
    expect(mcpOAuthPasteRequest()).toEqual({
      redirectURI: "http://127.0.0.1:53682/callback",
      companyId: "co",
    })
  })

  it("on desktop offers the relay port and keeps it for a loopback flow", async () => {
    const start = vi.fn().mockResolvedValue({ ok: true, port: 53682 })
    const stop = installDesktopRelay(start)
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize?state=st-1",
        redirect_mode: "loopback",
        redirect_uri: "http://127.0.0.1:53682/callback",
      },
    })
    await startMCPServerOAuthWithRelay("s1")
    expect(start).toHaveBeenCalledWith("https://api.example.test")
    expect(mockStart).toHaveBeenCalledWith("s1", { loopbackPort: 53682 })
    expect(stop).not.toHaveBeenCalled()
    expect(mcpOAuthPasteRequest()).toBeUndefined()
  })

  it("on desktop releases the port when the backend keeps the web callback", async () => {
    const stop = installDesktopRelay(
      vi.fn().mockResolvedValue({ ok: true, port: 54000 })
    )
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize",
        redirect_mode: "web",
      },
    })
    await startMCPServerOAuthWithRelay("s1")
    expect(stop).toHaveBeenCalledWith(54000)
  })

  it("releases the port when starting fails", async () => {
    const stop = installDesktopRelay(
      vi.fn().mockResolvedValue({ ok: true, port: 54001 })
    )
    mockStart.mockResolvedValue({ err: new Error("nope") })
    await startMCPServerOAuthWithRelay("s1")
    expect(stop).toHaveBeenCalledWith(54001)
  })

  it("falls back to no port when the desktop relay cannot start", async () => {
    installDesktopRelay(vi.fn().mockResolvedValue({ ok: false, error: "busy" }))
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize",
        redirect_mode: "web",
      },
    })
    await startMCPServerOAuthWithRelay("s1")
    expect(mockStart).toHaveBeenCalledWith("s1", { loopbackPort: undefined })
  })

  it("arms the desktop relay with the flow's state", async () => {
    const expectState = vi.fn().mockResolvedValue({ ok: true })
    const stop = installDesktopRelay(
      vi.fn().mockResolvedValue({ ok: true, port: 53682 }),
      expectState
    )
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize?state=st-2&x=1",
        redirect_mode: "loopback",
        redirect_uri: "http://127.0.0.1:53682/callback",
      },
    })
    const result = await startMCPServerOAuthWithRelay("s1")
    expect(expectState).toHaveBeenCalledWith(53682, "st-2")
    expect(result.ok).toBeDefined()
    expect(stop).not.toHaveBeenCalled()
  })

  it("fails and releases the port when the relay cannot be armed", async () => {
    const stop = installDesktopRelay(
      vi.fn().mockResolvedValue({ ok: true, port: 53682 }),
      vi.fn().mockResolvedValue({ ok: true })
    )
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize",
        redirect_mode: "loopback",
        redirect_uri: "http://127.0.0.1:53682/callback",
      },
    })
    const result = await startMCPServerOAuthWithRelay("s1")
    expect(result.err).toBeInstanceOf(Error)
    expect(stop).toHaveBeenCalledWith(53682)
  })

  it("works with a desktop build that cannot check the state", async () => {
    const stop = installDesktopRelay(
      vi.fn().mockResolvedValue({ ok: true, port: 53682 }),
      null
    )
    mockStart.mockResolvedValue({
      ok: {
        authorization_url: "https://as.example/authorize?state=s",
        redirect_mode: "loopback",
        redirect_uri: "http://127.0.0.1:53682/callback",
      },
    })
    expect((await startMCPServerOAuthWithRelay("s1")).ok).toBeDefined()
    expect(stop).not.toHaveBeenCalled()
  })
})

describe("paste request persistence", () => {
  afterEach(() => {
    vi.useRealTimers()
    closeMCPOAuthPaste()
  })

  it("survives a full page load in this tab until closed", () => {
    openMCPOAuthPaste({
      redirectURI: "http://127.0.0.1:53682/callback",
      companyId: "co",
    })
    restoreMCPOAuthPaste()
    flush()
    expect(mcpOAuthPasteRequest()).toEqual({
      redirectURI: "http://127.0.0.1:53682/callback",
      companyId: "co",
    })
    closeMCPOAuthPaste()
    restoreMCPOAuthPaste()
    flush()
    expect(mcpOAuthPasteRequest()).toBeUndefined()
  })

  it("expires with the sign-in state", () => {
    vi.useFakeTimers()
    openMCPOAuthPaste({ redirectURI: "http://127.0.0.1:53682/callback" })
    vi.advanceTimersByTime(MCP_OAUTH_PASTE_TTL_MS + 1)
    restoreMCPOAuthPaste()
    flush()
    expect(mcpOAuthPasteRequest()).toBeUndefined()
  })

  it("ignores a corrupt stored value", () => {
    sessionStorage.setItem("ditto.mcpOAuthPasteRequest", "{not json")
    restoreMCPOAuthPaste()
    flush()
    expect(mcpOAuthPasteRequest()).toBeUndefined()
  })
})
