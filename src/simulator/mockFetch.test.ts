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

  it.each(["user:8673243716", "chat:5152192324", "channel:4449218883"])(
    "keeps connector avatar %s inside the simulator",
    async (peer) => {
      const fetchMock = vi.fn().mockRejectedValue(new Error("Network escaped"))
      vi.stubGlobal("fetch", fetchMock)
      const user = {
        uid: "captured-user",
        email: "captured@example.com",
        getIdToken: async () => "captured-token",
      }

      for (const url of [
        `/api/v5/users/${user.uid}/connectors/telegram/avatars/${peer}`,
        (uid: string) =>
          `/api/v5/users/${uid}/connectors/telegram/avatars/${encodeURIComponent(peer)}`,
      ]) {
        const response = await fetchWithDittoHeadersForUser(user, url)
        expect(response.status).toBe(404)
        expect(await response.json()).toEqual({ error: "not found" })
      }

      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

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
})
