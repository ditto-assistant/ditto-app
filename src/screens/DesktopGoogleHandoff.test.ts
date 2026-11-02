import { describe, expect, it } from "vitest"
import { parseDesktopHandoffRequest } from "./DesktopGoogleHandoff"

const STATE = "a".repeat(43)

describe("parseDesktopHandoffRequest", () => {
  it("accepts the request the desktop app builds", () => {
    expect(
      parseDesktopHandoffRequest(
        `?port=51234&state=${STATE}&prompt=select_account`
      )
    ).toEqual({ port: 51234, state: STATE, chooseAccount: true })
  })

  it.each([
    ["missing port", `?state=${STATE}`],
    ["privileged port", `?port=80&state=${STATE}`],
    ["non-numeric port", `?port=abc&state=${STATE}`],
    ["short state", "?port=51234&state=abc"],
    ["state with markup", `?port=51234&state=${STATE}%3Cscript%3E`],
  ])("rejects %s", (_name, search) => {
    expect(parseDesktopHandoffRequest(search)).toBeNull()
  })
})
