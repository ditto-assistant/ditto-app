import { describe, expect, it, vi } from "vitest"
vi.mock("electron", () => ({}))
import { renderedProfileHandle } from "./xPublicProfile"

describe("X numeric profile navigation", () => {
  it("requires the final public profile and title to agree", () => {
    expect(
      renderedProfileHandle("https://x.com/Selected", "Name (@selected) / X")
    ).toBe("Selected")
  })
  it("accepts a retained numeric title only for the original profile navigation", () => {
    const url = "https://x.com/selected"
    const title = "x.com/i/user/111"
    expect(renderedProfileHandle(url, title, "111")).toBe("selected")
    expect(renderedProfileHandle(url, title, "222")).toBeUndefined()
    expect(renderedProfileHandle(url, title)).toBeUndefined()
    expect(
      renderedProfileHandle("https://x.com/login", title, "111")
    ).toBeUndefined()
    expect(
      renderedProfileHandle(url, "Other (@other) / X", "111")
    ).toBeUndefined()
  })
  it.each([
    ["https://x.com/home", "Name (@home) / X"],
    ["https://x.com/i/user/111", "Name (@user) / X"],
    ["https://x.com/selected", "Name (@other) / X"],
    ["https://x.com/selected", "X"],
    ["https://x.com/selected/status/123", "Name (@selected) / X"],
    ["https://x.com.example.org/selected", "Name (@selected) / X"],
    ["https://x.com/selected?next=x", "Name (@selected) / X"],
    ["/selected", "Name (@selected) / X"],
  ])("rejects mismatched or non-profile destinations %s", (url, title) => {
    expect(renderedProfileHandle(url, title)).toBeUndefined()
  })
})
