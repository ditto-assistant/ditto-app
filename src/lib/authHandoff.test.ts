import { describe, expect, it } from "vitest"
import {
  normalizeAuthHandoffNext,
  parseAuthHandoffURL,
} from "@/lib/authHandoff"

describe("parseAuthHandoffURL", () => {
  it("reads code and next from the URL fragment", () => {
    expect(parseAuthHandoffURL("#code=abc123&next=%2Fmcp%2Fnewkey")).toEqual({
      code: "abc123",
      next: "/mcp/newkey",
    })
  })

  it("supports a bare fragment code", () => {
    expect(parseAuthHandoffURL("#abc123")).toEqual({
      code: "abc123",
      next: "/",
    })
  })

  it("falls back to search params for non-fragment test URLs", () => {
    expect(
      parseAuthHandoffURL("", "?code=abc123&next=%2Fconnect%2Fhermes")
    ).toEqual({
      code: "abc123",
      next: "/connect/hermes",
    })
  })
})

describe("normalizeAuthHandoffNext", () => {
  it("allows same-origin app paths", () => {
    expect(normalizeAuthHandoffNext("/connect/openclaw")).toBe(
      "/connect/openclaw"
    )
    expect(normalizeAuthHandoffNext("/mcp/newkey?create=1")).toBe(
      "/mcp/newkey?create=1"
    )
  })

  it("rejects external or looping destinations", () => {
    expect(normalizeAuthHandoffNext("https://evil.example")).toBe("/")
    expect(normalizeAuthHandoffNext("//evil.example")).toBe("/")
    expect(normalizeAuthHandoffNext("/auth/handoff?next=/mcp")).toBe("/")
  })
})
