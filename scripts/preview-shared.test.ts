import { describe, expect, it } from "bun:test"
import { parseBackendSelection } from "./preview-backend"
describe("explicit shared preview selection", () => {
  it("distinguishes a companion from a backend branch", () => {
    expect(parseBackendSelection("UX [backend:preview/pr-2631]")).toEqual({
      kind: "preview",
      value: "preview/pr-2631",
    })
    expect(
      parseBackendSelection("UX [backend:feat/memory-encryption]").kind
    ).toBe("branch")
  })
  it.each([
    "preview/pr-0",
    "preview/pr-1/../../prod",
    "preview/be-1",
    "preview/pr-999999999",
  ])("rejects %s", (value) => {
    expect(() => parseBackendSelection("[backend:" + value + "]")).toThrow()
  })
})
