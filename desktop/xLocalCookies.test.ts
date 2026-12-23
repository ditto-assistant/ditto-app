import { describe, expect, it } from "vitest"
import {
  buildXCookieHeader,
  extractUserIdFromTwid,
  selectXSessionCookies,
} from "./xLocalCookies"

describe("xLocalCookies", () => {
  it("selects required auth_token + ct0 cookies on x.com and drops unrelated domains and cookies", () => {
    const selection = selectXSessionCookies([
      { name: "auth_token", domain: ".x.com", value: "auth_tok_x_1" },
      { name: "ct0", domain: ".x.com", value: "ct0_csrf_x_1" },
      { name: "twid", domain: ".x.com", value: "u%3D424242" },
      { name: "personalization_id", domain: ".x.com", value: "ignore_me" },
      { name: "auth_token", domain: ".evil.com", value: "stolen" },
      { name: "SID", domain: ".google.com", value: "google_cookie" },
    ])

    expect(selection.ready).toBe(true)
    expect(selection.missing).toEqual([])
    expect(selection.cookies).toEqual({
      auth_token: "auth_tok_x_1",
      ct0: "ct0_csrf_x_1",
      twid: "u%3D424242",
    })
  })

  it("prefers .x.com over legacy .twitter.com when both exist", () => {
    const selection = selectXSessionCookies([
      { name: "auth_token", domain: ".twitter.com", value: "legacy_auth" },
      { name: "ct0", domain: ".twitter.com", value: "legacy_ct0" },
      { name: "auth_token", domain: ".x.com", value: "primary_auth" },
      { name: "ct0", domain: ".x.com", value: "primary_ct0" },
    ])

    expect(selection.ready).toBe(true)
    expect(selection.cookies.auth_token).toBe("primary_auth")
    expect(selection.cookies.ct0).toBe("primary_ct0")
  })

  it("rejects cookies containing control chars or semicolons and reports missing required cookies", () => {
    const selection = selectXSessionCookies([
      { name: "auth_token", domain: ".x.com", value: "bad;injected=1" },
      { name: "ct0", domain: ".x.com", value: "valid_ct0" },
    ])

    expect(selection.ready).toBe(false)
    expect(selection.missing).toEqual(["auth_token"])
  })

  it("extracts numeric user id from twid and builds safe Cookie header", () => {
    expect(extractUserIdFromTwid("u%3D987654321")).toBe("987654321")
    expect(extractUserIdFromTwid("u=12345")).toBe("12345")
    expect(extractUserIdFromTwid("invalid")).toBeNull()

    expect(
      buildXCookieHeader({
        auth_token: "tok1",
        ct0: "csrf1",
        unwanted: "skip",
      })
    ).toBe("auth_token=tok1; ct0=csrf1")
  })
})
