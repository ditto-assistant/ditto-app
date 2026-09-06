import { describe, expect, it } from "vitest"
import {
  parseBackendSelection,
  previewAPIURL,
} from "../../scripts/preview-backend"

describe("PR backend selection", () => {
  it("preserves branch case and slash names", () => {
    expect(
      parseBackendSelection("feat: test [backend:codex/My-Feature]")
    ).toEqual({
      kind: "branch",
      value: "codex/My-Feature",
    })
  })
  it("keeps legacy aliases and the default", () => {
    expect(parseBackendSelection("feat: test")).toEqual({
      kind: "alias",
      value: "prod",
    })
    expect(parseBackendSelection("[backend=STAGING-8]")).toEqual({
      kind: "alias",
      value: "staging-8",
    })
    expect(parseBackendSelection("[backend:staging-16]")).toEqual({
      kind: "alias",
      value: "staging-16",
    })
    // Beyond the named lanes the marker is treated as a backend branch name.
    expect(parseBackendSelection("[backend:staging-17]")).toEqual({
      kind: "branch",
      value: "staging-17",
    })
  })
  it.each([
    "",
    "../main",
    "-main",
    "a.lock",
    "a//b",
    "a/../b",
    "a.",
    "a;id",
    "a\nb",
  ])("rejects unsafe ref %s", (ref) => {
    expect(() => parseBackendSelection("[backend:" + ref + "]")).toThrow()
  })
  it("rejects ambiguous or incomplete markers", () => {
    expect(() =>
      parseBackendSelection("[backend:main] [backend:prod]")
    ).toThrow()
    expect(() => parseBackendSelection("[backend:main")).toThrow()
  })
  it("derives a first-level HTTPS hostname from a valid PR", () => {
    expect(previewAPIURL(2528)).toBe("https://pr-2528-api.heyditto.ai")
    expect(() => previewAPIURL(-1)).toThrow()
  })
})
