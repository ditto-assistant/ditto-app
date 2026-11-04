import { afterEach, describe, expect, it, vi } from "vitest"
import { parseDesktopHandoffRequest } from "./DesktopSignInHandoff"

const STATE = "a".repeat(43)

describe("parseDesktopHandoffRequest", () => {
  it.each(["google", "apple", "github", "twitter"] as const)(
    "accepts a %s request the desktop app builds",
    (provider) => {
      expect(
        parseDesktopHandoffRequest(
          `?provider=${provider}&port=51234&state=${STATE}&code=042137`
        )
      ).toEqual({ provider, port: 51234, state: STATE, pairingCode: "042137" })
    }
  )

  describe("microsoft", () => {
    afterEach(() => vi.unstubAllEnvs())
    const search = `?provider=microsoft&port=51234&state=${STATE}&code=042137`

    it("is refused while Microsoft sign-in is off", () => {
      expect(parseDesktopHandoffRequest(search)).toBeNull()
    })

    it("is accepted once Microsoft sign-in is on", () => {
      vi.stubEnv("VITE_MICROSOFT_SIGN_IN", "true")
      expect(parseDesktopHandoffRequest(search)?.provider).toBe("microsoft")
    })
  })

  it("treats desktop 3.5.3's provider-less link as Google", () => {
    expect(
      parseDesktopHandoffRequest(`?port=51234&state=${STATE}&code=042137`)
    ).toEqual({
      provider: "google",
      port: 51234,
      state: STATE,
      pairingCode: "042137",
    })
  })

  it.each([
    [
      "unknown provider",
      `?provider=facebook&port=51234&state=${STATE}&code=042137`,
    ],
    [
      "inherited key as provider",
      `?provider=toString&port=51234&state=${STATE}&code=042137`,
    ],
    ["missing port", `?state=${STATE}&code=042137`],
    ["missing pairing code", `?port=51234&state=${STATE}`],
    ["non-numeric pairing code", `?port=51234&state=${STATE}&code=04213a`],
    ["privileged port", `?port=80&state=${STATE}&code=042137`],
    ["non-numeric port", `?port=abc&state=${STATE}&code=042137`],
    ["short state", "?port=51234&state=abc&code=042137"],
    ["state with markup", `?port=51234&state=${STATE}%3Cscript%3E&code=042137`],
  ])("rejects %s", (_name, search) => {
    expect(parseDesktopHandoffRequest(search)).toBeNull()
  })
})
