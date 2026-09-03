import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  clearFirstPartySession,
  syncFirstPartySession,
} from "./firstPartySession"

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://api.heyditto.ai",
}))

describe("first-party browser session", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("exchanges a Firebase token with credentialed fetch", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }))
    await syncFirstPartySession({
      getIdToken: vi.fn().mockResolvedValue("id-token"),
    } as never)

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.heyditto.ai/api/v5/auth/session",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        headers: { Authorization: "Bearer id-token" },
      })
    )
  })

  it("clears the shared domain cookie", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }))
    await clearFirstPartySession()
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.heyditto.ai/api/v5/auth/session",
      expect.objectContaining({ method: "DELETE", credentials: "include" })
    )
  })
})
