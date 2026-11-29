import { describe, expect, it } from "vitest"
import { parseDesktopSignInParams, safeReturnTo } from "./server"

describe("auth.heyditto.ai desktop sign-in params", () => {
  it("accepts valid loopback port, state, and 6-digit pairing code", () => {
    const valid = `/desktop-sign-in?port=54321&state=${"a".repeat(43)}&code=482910`
    expect(safeReturnTo(valid)).toBe(valid)
    const parsed = parseDesktopSignInParams(
      new URLSearchParams(`port=54321&state=${"a".repeat(43)}&code=482910`)
    )
    expect(parsed).toEqual({
      port: 54321,
      state: "a".repeat(43),
      pairingCode: "482910",
    })
  })

  it("rejects invalid ports, short state, or bad pairing code", () => {
    expect(
      safeReturnTo(
        `/desktop-sign-in?port=80&state=${"a".repeat(43)}&code=482910`
      )
    ).toBe("/")
    expect(
      safeReturnTo("/desktop-sign-in?port=54321&state=short&code=482910")
    ).toBe("/")
    expect(
      safeReturnTo(
        `/desktop-sign-in?port=54321&state=${"a".repeat(43)}&code=abc`
      )
    ).toBe("/")
  })
})
