import { beforeEach, describe, expect, it, vi } from "vitest"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { unlockPassport } from "./passport"
import { AuthRequiredError } from "@/types/errors"
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: vi.fn() }))
const fetchMock = vi.mocked(fetchWithDittoHeaders)
beforeEach(() => fetchMock.mockReset())
describe("portable passport unlock", () => {
  it.each([
    ["ditto_rec_password", "false", "ditto_rec_password"],
    ["  whitespace password  ", "false", "  whitespace password  "],
    [`  ditto_rec_${"a".repeat(64)}  `, "true", `ditto_rec_${"a".repeat(64)}`],
  ])(
    "classifies the credential without stripping password whitespace",
    async (credential, recovery, transmitted) => {
      fetchMock.mockResolvedValue(new Response("zip", { status: 200 }))
      const result = await unlockPassport(
        new File(["encrypted"], "passport.zip"),
        credential
      )
      expect(result.err).toBeUndefined()
      const body = fetchMock.mock.calls[0][1]?.body as FormData
      expect(body.get("credential")).toBe(transmitted)
      expect(body.get("recovery")).toBe(recovery)
    }
  )
  it("preserves an expired session as an authentication error", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 401 }))
    const result = await unlockPassport(
      new File(["encrypted"], "passport.zip"),
      "password"
    )
    expect(result.err).toBeInstanceOf(AuthRequiredError)
  })
})
