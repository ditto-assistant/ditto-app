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
  mcpOAuthPasteRequest,
  startMCPServerOAuthWithRelay,
} from "./mcpOAuthLoopback"

type DesktopWindow = { dittoDesktop?: unknown }

function installDesktopRelay(start: ReturnType<typeof vi.fn>) {
  const stop = vi.fn().mockResolvedValue({ ok: true })
  ;(window as unknown as DesktopWindow).dittoDesktop = {
    oauthLoopback: { start, stop },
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
        authorization_url: "https://as.example/authorize",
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
})
