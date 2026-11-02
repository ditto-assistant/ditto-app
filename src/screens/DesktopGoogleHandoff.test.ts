import { describe, expect, it } from "vitest"
import { parseDesktopHandoffRequest } from "./DesktopGoogleHandoff"

const STATE = "a".repeat(43)

describe("parseDesktopHandoffRequest", () => {
  it("accepts the request the desktop app builds", () => {
    expect(
      parseDesktopHandoffRequest(`?port=51234&state=${STATE}&code=042137`)
    ).toEqual({ port: 51234, state: STATE, pairingCode: "042137" })
  })

  it.each([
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
