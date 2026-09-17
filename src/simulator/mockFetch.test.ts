import { afterEach, describe, expect, it, vi } from "vitest"
import { fetchWithDittoHeadersForUser } from "./mockFetch"

describe("simulator account-pinned fetch", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("uses the captured principal for URL and auth headers", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetchMock)

    await fetchWithDittoHeadersForUser(
      {
        uid: "captured-user",
        email: "captured@example.com",
        getIdToken: async () => "captured-token",
      },
      (uid) => `/api/v5/users/${uid}/content`
    )

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit]
    const headers = options.headers as Headers
    expect(url).toContain("/api/v5/users/captured-user/content")
    expect(headers.get("Authorization")).toBe("Bearer captured-token")
    expect(headers.get("X-Email")).toBe("captured@example.com")
  })

  it("fails closed when a user-scoped URL has no captured principal", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const response = await fetchWithDittoHeadersForUser(
      null,
      (uid) => `/api/v5/users/${uid}/content`
    )

    expect(response.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("serves connector avatars without falling through to the backend", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)

    const response = await fetchWithDittoHeadersForUser(
      {
        uid: "sim-user-001",
        email: "simulator@example.com",
        getIdToken: async () => "simulator-token",
      },
      "/api/v5/users/sim-user-001/connectors/telegram/avatars/user:8057484319"
    )

    expect(response.status).toBe(200)
    expect(response.headers.get("Content-Type")).toBe("image/svg+xml")
    expect(await response.text()).toContain("<svg")
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
