import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fetchWithDittoHeaders } from "./mockFetch"

describe("simulator fetchWithDittoHeaders", () => {
  const fallbackFetch = vi.fn()

  beforeEach(() => {
    fallbackFetch.mockReset()
    vi.stubGlobal("fetch", fallbackFetch)
    delete window.dittoDesktop
  })

  afterEach(() => {
    delete window.dittoDesktop
    vi.unstubAllGlobals()
  })

  it("handles GitHub connection status without hitting the network", async () => {
    const response = await fetchWithDittoHeaders(
      "/api/v2/users/sim-user/github/status"
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ connected: false })
    expect(fallbackFetch).not.toHaveBeenCalled()
  })

  it("handles GitHub repo listing without hitting the network", async () => {
    const response = await fetchWithDittoHeaders((userId) => {
      return `/api/v2/users/${userId}/github/repos`
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ repos: [] })
    expect(fallbackFetch).not.toHaveBeenCalled()
  })

  it("handles GitHub auth URL requests without hitting the network", async () => {
    const response = await fetchWithDittoHeaders(
      "/api/v2/users/sim-user/github/auth-url?redirect_uri=http%3A%2F%2Flocalhost%3A3000"
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      state: "simulator-github-state",
      url: "https://github.com/login/oauth/authorize",
    })
    expect(fallbackFetch).not.toHaveBeenCalled()
  })

  it("uses the web platform header for fallback simulator API requests", async () => {
    fallbackFetch.mockResolvedValue(new Response("{}", { status: 200 }))

    await fetchWithDittoHeaders("/api/unhandled")

    const headers = fallbackFetch.mock.calls[0]?.[1]?.headers as Headers
    expect(headers.get("X-Platform")).toBe("web")
  })

  it("uses the desktop platform header inside the Electron simulator shell", async () => {
    fallbackFetch.mockResolvedValue(new Response("{}", { status: 200 }))
    window.dittoDesktop = {
      clearAuthSession: vi.fn(),
      onCommand: vi.fn(),
      openExternal: vi.fn(),
      persistWindowStateForSmoke: vi.fn(),
      platform: "electron",
    }

    await fetchWithDittoHeaders("/api/unhandled")

    const headers = fallbackFetch.mock.calls[0]?.[1]?.headers as Headers
    expect(headers.get("X-Platform")).toBe("desktop")
  })
})
