import { describe, expect, it } from "vitest"
import {
  backendPreviewAPIURL,
  backendPreviewName,
  backendPreviewShareURL,
  backroomPreviewAPIURL,
  backroomPreviewLoginURL,
  backroomPreviewName,
  backroomPreviewOrigin,
  backroomPreviewShareURL,
  isValidBackendBranch,
  parseBackendSelection,
  previewAPIURL,
  stagingAppLoginURL,
} from "../../scripts/preview-backend"

describe("PR backend selection", () => {
  it("shares an existing frontend preview without selecting a backend branch", () => {
    expect(parseBackendSelection("test [backend:preview/pr-3244]")).toEqual({
      kind: "preview",
      value: "preview/pr-3244",
    })
  })
  it.each([
    "preview/pr-0",
    "preview/pr--1",
    "preview/pr-3244/extra",
    "preview/main",
  ])("rejects malformed companion target %s", (value) => {
    expect(() => parseBackendSelection("[backend:" + value + "]")).toThrow()
  })
  it("preserves branch case and slash names", () => {
    expect(
      parseBackendSelection("feat: test [backend:codex/My-Feature]")
    ).toEqual({
      kind: "branch",
      value: "codex/My-Feature",
    })
  })
  it.each(["", "[backend:prod]", "[backend=production]"])(
    "selects production with %j",
    (title) => {
      expect(parseBackendSelection(title)).toEqual({
        kind: "alias",
        value: "prod",
      })
    }
  )
  it.each(["qa", "staging", "staging-1", "STAGING-16"])(
    "rejects the retired %s alias",
    (alias) => {
      expect(() => parseBackendSelection("[backend:" + alias + "]")).toThrow(
        "Shared staging is retired"
      )
    }
  )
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

describe("backend-only previews", () => {
  it("names the be-N lane and its hosts", () => {
    expect(backendPreviewName(2443)).toBe("be-2443")
    expect(backendPreviewAPIURL(2443)).toBe("https://be-2443-api.heyditto.ai")
    expect(backendPreviewShareURL(2443)).toBe(
      "https://be-2443-share.heyditto.ai"
    )
    expect(() => backendPreviewName(0)).toThrow()
    expect(() => backendPreviewName(Number.NaN)).toThrow()
  })
  it("links QA to the staging frontend with the override on first load", () => {
    expect(stagingAppLoginURL(backendPreviewAPIURL(2443))).toBe(
      "https://staging-app.heyditto.ai/login?apiBase=https://be-2443-api.heyditto.ai"
    )
    // The unencoded value must survive a URLSearchParams round trip, which is
    // what src/lib/apiBase.ts does at boot.
    expect(
      new URL(stagingAppLoginURL(backendPreviewAPIURL(2443))).searchParams.get(
        "apiBase"
      )
    ).toBe("https://be-2443-api.heyditto.ai")
  })
  it("validates backend branch names the same way as PR title markers", () => {
    expect(isValidBackendBranch("codex/My-Feature")).toBe(true)
    expect(isValidBackendBranch("")).toBe(false)
    expect(isValidBackendBranch("a..b")).toBe(false)
    expect(isValidBackendBranch("x/.hidden")).toBe(false)
    expect(isValidBackendBranch("feat/x.lock")).toBe(false)
  })
})

describe("backroom-only preview names (br-N)", () => {
  it("derives every br-N host from the Backroom PR number", () => {
    expect(backroomPreviewName(146)).toBe("br-146")
    expect(backroomPreviewAPIURL(146)).toBe("https://br-146-api.heyditto.ai")
    expect(backroomPreviewShareURL(146)).toBe(
      "https://br-146-share.heyditto.ai"
    )
    expect(backroomPreviewOrigin(146)).toBe(
      "https://br-146-backroom.heyditto.ai"
    )
    expect(backroomPreviewLoginURL(146)).toBe(
      "https://br-146-backroom.heyditto.ai/login"
    )
    expect(() => backroomPreviewName(0)).toThrow(/PR number/)
  })
})
