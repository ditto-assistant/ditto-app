import { describe, expect, it } from "vitest"
import { formatReleaseNotesBlurb } from "./releaseNotesBlurb"
import type { VersionNotes } from "./versions/schema"
import sampleSingle from "./versions/3.128.5.json"
import sampleMulti from "./versions/3.100.0.json"

describe("formatReleaseNotesBlurb", () => {
  it("combines title and first sentence for a single-feature release", () => {
    const blurb = formatReleaseNotesBlurb(sampleSingle as VersionNotes)
    expect(blurb).toBe(
      "See what happens to encryption before a merge: Ditto keeps encrypted Spaces encrypted through a merge."
    )
  })

  it("joins highlights for a multi-feature release", () => {
    const blurb = formatReleaseNotesBlurb(sampleMulti as VersionNotes)
    expect(blurb).toContain("See clearer plan and refill details")
    expect(blurb).toContain(" · ")
    expect(blurb!.length).toBeLessThanOrEqual(180)
  })

  it("clips a very long single-feature blurb cleanly at a word boundary", () => {
    const notes: VersionNotes = {
      sections: [
        {
          title: "Long update",
          features: [
            {
              type: "improved",
              title: "Faster workspace sync across devices",
              description:
                "Synchronization across desktop, mobile, and browser sessions now batches incremental updates automatically so very large workspaces stay responsive even on high-latency cellular connections without dropping unsaved edits.",
            },
          ],
        },
      ],
    }
    const blurb = formatReleaseNotesBlurb(notes)
    expect(blurb).not.toBeNull()
    expect(blurb!.length).toBeLessThanOrEqual(180)
    expect(blurb!.endsWith("…")).toBe(true)
    expect(blurb).toMatch(/^Faster workspace sync across devices: /)
  })

  it("does not split a sentence on abbreviations like e.g. or version numbers", () => {
    const notes: VersionNotes = {
      sections: [
        {
          title: "Formatting",
          features: [
            {
              type: "fixed",
              title: "Preserve links",
              description:
                "Links (e.g. release v3.128.5 notes) stay intact in summaries. Second sentence stays out.",
            },
          ],
        },
      ],
    }
    expect(formatReleaseNotesBlurb(notes)).toBe(
      "Preserve links: Links (e.g. release v3.128.5 notes) stay intact in summaries."
    )
  })

  it("translates titles and descriptions through the provided translator", () => {
    const notes: VersionNotes = {
      sections: [
        {
          title: "Section",
          features: [
            {
              type: "new",
              title: "Dark mode",
              description: "Switch themes anytime.",
            },
          ],
        },
      ],
    }
    const dict: Record<string, string> = {
      "Dark mode": "Modo oscuro",
      "Switch themes anytime.": "Cambia de tema cuando quieras.",
    }
    expect(formatReleaseNotesBlurb(notes, (key) => dict[key] ?? key)).toBe(
      "Modo oscuro: Cambia de tema cuando quieras."
    )
  })

  it("truncates multi-feature titles cleanly when there are too many to fit", () => {
    const notes: VersionNotes = {
      sections: [
        {
          title: "Big release",
          features: [
            {
              type: "new",
              title: "First feature with a reasonably descriptive title",
              description: "Details 1.",
            },
            {
              type: "improved",
              title: "Second feature with another descriptive title",
              description: "Details 2.",
            },
            {
              type: "improved",
              title: "Third feature that pushes the total over the limit",
              description: "Details 3.",
            },
            {
              type: "fixed",
              title: "Fourth feature that definitely cannot fit here",
              description: "Details 4.",
            },
          ],
        },
      ],
    }
    const blurb = formatReleaseNotesBlurb(notes)
    expect(blurb).not.toBeNull()
    expect(blurb!.length).toBeLessThanOrEqual(180)
    expect(blurb!.endsWith("…")).toBe(true)
    expect(blurb).toContain("First feature")
    expect(blurb).toContain("Second feature")
  })

  it("stops at uppercase single-letter sentence endings like Plan A.", () => {
    const notes: VersionNotes = {
      sections: [
        {
          title: "Plans",
          features: [
            {
              type: "new",
              title: "Choose your plan",
              description:
                "You can now pick Plan A. Syncing starts automatically.",
            },
          ],
        },
      ],
    }
    expect(formatReleaseNotesBlurb(notes)).toBe(
      "Choose your plan: You can now pick Plan A."
    )
  })

  it("keeps multi-feature blurbs within 180 characters when the first title is exactly 180 characters", () => {
    const firstTitle = "A".repeat(180)
    const notes: VersionNotes = {
      sections: [
        {
          title: "Release",
          features: [
            { type: "new", title: firstTitle, description: "First." },
            {
              type: "improved",
              title: "Second highlight",
              description: "More.",
            },
          ],
        },
      ],
    }
    const blurb = formatReleaseNotesBlurb(notes)
    expect(blurb).not.toBeNull()
    expect(blurb!.length).toBeLessThanOrEqual(180)
    expect(blurb!.endsWith("…")).toBe(true)
  })

  it("returns null for empty or missing notes", () => {
    expect(formatReleaseNotesBlurb(null)).toBeNull()
    expect(formatReleaseNotesBlurb(undefined)).toBeNull()
    expect(formatReleaseNotesBlurb({ sections: [] })).toBeNull()
  })
})
