import { describe, expect, it } from "vitest"

import { joinSpokenParts, spokenPreview } from "./spokenLabel"

describe("joinSpokenParts", () => {
  it("adds a period only where a part has no closing mark", () => {
    expect(joinSpokenParts(["Saved", "All done", "Open"])).toBe(
      "Saved. All done. Open"
    )
    expect(joinSpokenParts(["Saved", "All done.", "Open"])).toBe(
      "Saved. All done. Open"
    )
  })

  it.each(["Ready?", "Ready!", "Ready…", "準備完了。", 'She said "ready."'])(
    "keeps the mark that ends %s",
    (part) => {
      expect(joinSpokenParts(["Saved", part, "Open"])).toBe(
        `Saved. ${part} Open`
      )
    }
  )

  it("still separates a part that ends in a quoted name", () => {
    expect(joinSpokenParts(['Shared "report.html"', "Open"])).toBe(
      'Shared "report.html". Open'
    )
  })

  it("skips empty parts", () => {
    expect(joinSpokenParts(["Saved", "", undefined, "  ", "Open"])).toBe(
      "Saved. Open"
    )
  })
})

describe("spokenPreview", () => {
  it("leaves out the paperclip that opens a share notification", () => {
    expect(spokenPreview("📎 Sam shared a file")).toBe("Sam shared a file")
  })

  it("keeps emoji that can carry meaning", () => {
    expect(spokenPreview("⚠️ Build failed")).toBe("⚠️ Build failed")
    expect(spokenPreview("See 📎 below")).toBe("See 📎 below")
  })
})
