import { describe, expect, it } from "vitest"
import { PassportVendorIDSchema } from "@/api/passport"
import { fileMatchesAccept } from "./accept"
import { NOTE_EXTENSIONS } from "@/lib/noteExtensions"
import { isVendorEnabled, orderVendors, VENDOR_DETAILS } from "./vendorDetails"

describe("vendorDetails", () => {
  // Derive from the schema so adding a vendor in one place forces the other to
  // keep up — the dropdown indexes VENDOR_DETAILS[selectedVendor()] directly,
  // so a server-advertised vendor missing an entry would crash the panel.
  it("has a detail entry for every vendor in the schema", () => {
    expect(Object.keys(VENDOR_DETAILS).sort()).toEqual(
      [...PassportVendorIDSchema.options].sort()
    )
  })

  it.each(["obsidian", "joplin", "apple_notes", "markdown"] as const)(
    "offers the same text formats for single %s notes as for folders",
    (id) => {
      for (const ext of NOTE_EXTENSIONS)
        expect(
          fileMatchesAccept(
            new File(["body"], "note" + ext),
            VENDOR_DETAILS[id].accept
          )
        ).toBe(true)
      expect(
        fileMatchesAccept(new File([""], "file.pdf"), VENDOR_DETAILS[id].accept)
      ).toBe(false)
    }
  )
  it("keeps extensionless Apple Notes text exports selectable", () => {
    const { accept } = VENDOR_DETAILS.apple_notes
    expect(
      fileMatchesAccept(
        new File(["memo"], "Note", { type: "text/plain" }),
        accept
      )
    ).toBe(true)
    expect(
      fileMatchesAccept(
        new File([], "Note", { type: "application/pdf" }),
        accept
      )
    ).toBe(false)
  })
  it("accepts extracted Gemini activity JSON and the Takeout ZIP, not standalone HTML", () => {
    const { accept } = VENDOR_DETAILS.gemini
    expect(fileMatchesAccept(new File([], "MyActivity.json"), accept)).toBe(
      true
    )
    expect(fileMatchesAccept(new File([], "Takeout.zip"), accept)).toBe(true)
    expect(fileMatchesAccept(new File([], "MyActivity.html"), accept)).toBe(
      false
    )
  })
  it("enables every declared adapter", () => {
    for (const id of PassportVendorIDSchema.options) {
      expect(isVendorEnabled(id)).toBe(true)
    }
  })
  it("shows one Claude option for both export formats without changing other vendors", () => {
    const vendors = [
      { id: "claude_code" as const, label: "Claude Code (.jsonl)" },
      { id: "chatgpt" as const, label: "ChatGPT export (.zip)" },
      { id: "claude" as const, label: "Claude export (.zip)" },
    ]
    expect(orderVendors(vendors)).toEqual([
      { id: "chatgpt", label: "ChatGPT export (.zip)" },
      { id: "claude", label: "Claude / Claude Code" },
    ])
    expect(vendors).toHaveLength(3)
    expect(VENDOR_DETAILS.claude.accept.split(",")).toEqual(
      expect.arrayContaining([".json", "application/json", ".jsonl", ".zip"])
    )
    expect(VENDOR_DETAILS.claude.supportsFolder).toBe(true)
  })
})
