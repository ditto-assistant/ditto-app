import { describe, expect, it } from "vitest"
import {
  buildMemoryResultPreview,
  formatMemoryDate,
  formatMemorySource,
} from "./memory-result-preview"

describe("buildMemoryResultPreview", () => {
  it("turns a conversation preview into a title and supporting excerpt", () => {
    expect(
      buildMemoryResultPreview({
        preview:
          "User: We decided to ship the new onboarding on Tuesday.\n\nDitto: The remaining work is the empty state and analytics event.",
      })
    ).toEqual({
      title: "We decided to ship the new onboarding on Tuesday.",
      detail: "The remaining work is the empty state and analytics event.",
    })
  })

  it("uses readable content instead of a generic or identifier-like title", () => {
    expect(
      buildMemoryResultPreview({
        title: "Memory a96d63c0",
        summary:
          "Peyton prefers compact result cards. The action should stay discoverable without a View label.",
      })
    ).toEqual({
      title: "Peyton prefers compact result cards.",
      detail: "The action should stay discoverable without a View label.",
    })
  })

  it("falls back without exposing an identifier", () => {
    expect(buildMemoryResultPreview({ title: "33ab82d8" })).toEqual({
      title: "Past conversation",
    })
  })
})

describe("memory result metadata", () => {
  it("formats raw backend timestamps as a readable date", () => {
    expect(formatMemoryDate("2026-05-21 3:05AM CEST")).toBe("May 21, 2026")
    expect(formatMemoryDate("2026-04-12 3:57PM -0400")).toBe("Apr 12, 2026")
  })

  it("humanizes sources and hides identifier-like values", () => {
    expect(formatMemorySource("claude-code")).toBe("Claude Code")
    expect(formatMemorySource("a96d63c0ef9b")).toBe("Conversation")
  })
})
