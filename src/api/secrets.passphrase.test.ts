import { beforeEach, describe, expect, it, vi } from "vitest"
import { recoverPassphrase, rotatePassphrase } from "./secrets"
import { ResponseValidationError } from "@/types/errors"

const fetchHeaders = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: fetchHeaders }))

beforeEach(() => fetchHeaders.mockReset())

describe("vault passphrase mutation response contracts", () => {
  it.each([
    ["recover", "recovered"],
    ["rotate", "rotated"],
  ] as const)(
    "accepts the backend %s success through the real parser",
    async (route, status) => {
      fetchHeaders.mockResolvedValue(new Response(JSON.stringify({ status })))
      const result =
        route === "recover"
          ? await recoverPassphrase(
              "synthetic-recovery-code",
              "synthetic new passphrase"
            )
          : await rotatePassphrase(
              "synthetic current passphrase",
              "synthetic new passphrase"
            )
      expect(result.err).toBeUndefined()
      expect(result.ok).toEqual({ status })
      expect(fetchHeaders).toHaveBeenCalledOnce()
      expect(fetchHeaders.mock.calls[0][0]).toContain(
        `/secrets/keyring/${route}`
      )
    }
  )

  it("does not treat an unknown success body as a completed reset", async () => {
    fetchHeaders.mockResolvedValue(new Response(JSON.stringify({})))
    expect(
      (await recoverPassphrase("synthetic-code", "synthetic passphrase")).err
    ).toBeInstanceOf(ResponseValidationError)
  })
})
