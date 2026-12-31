import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  recoverPassphrase,
  reissueRecoveryKit,
  rotatePassphrase,
} from "./secrets"
import { ResponseValidationError } from "@/types/errors"

const fetchHeaders = vi.hoisted(() => vi.fn())
const user = { uid: "synthetic-user" }
vi.mock("@/lib/fetch", () => ({
  // A request that carries a passphrase first asks whether this account may
  // still send one, then goes out as the account that was asked about.
  fetchWithDittoHeadersForUser: async (
    asked: typeof user,
    url: string,
    init: RequestInit
  ) => {
    expect(asked).toBe(user)
    if (init.method === "GET" && url.endsWith("/api/v5/secrets/keyring"))
      return Response.json({ legacyPasswordAllowed })
    return fetchHeaders(url, init)
  },
  waitForAuthReady: async () => user,
}))

let legacyPasswordAllowed = true
beforeEach(() => {
  legacyPasswordAllowed = true
  fetchHeaders.mockReset()
})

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

  it("posts currentPassphrase to /secrets/keyring/recovery-kit and parses the reissued kit", async () => {
    const body = {
      recoveryCode: `ditto_rec_${"b".repeat(64)}`,
      issuedAt: "2026-11-26T00:00:00Z",
    }
    fetchHeaders.mockResolvedValue(new Response(JSON.stringify(body)))
    const result = await reissueRecoveryKit("synthetic current passphrase")
    expect(result.err).toBeUndefined()
    expect(result.ok).toEqual(body)
    expect(fetchHeaders).toHaveBeenCalledOnce()
    const [url, init] = fetchHeaders.mock.calls[0]
    expect(url).toContain("/api/v5/secrets/keyring/recovery-kit")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({
      currentPassphrase: "synthetic current passphrase",
    })
  })

  it("rejects a malformed recovery-kit reissue response", async () => {
    fetchHeaders.mockResolvedValue(new Response(JSON.stringify({})))
    expect(
      (await reissueRecoveryKit("synthetic current passphrase")).err
    ).toBeInstanceOf(ResponseValidationError)
  })

  it("never sends a passphrase once the account may not use one", async () => {
    legacyPasswordAllowed = false
    expect(
      (await reissueRecoveryKit("synthetic current passphrase")).err
    ).toBeInstanceOf(Error)
    expect(fetchHeaders).not.toHaveBeenCalled()
  })
})
