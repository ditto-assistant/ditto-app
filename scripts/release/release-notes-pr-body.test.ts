import { describe, expect, it } from "vitest"
import { renderReleaseNotesMarkdown } from "./release-notes-pr-body"

describe("renderReleaseNotesMarkdown", () => {
  it("renders each section as a heading with a bullet per feature", () => {
    expect(
      renderReleaseNotesMarkdown({
        sections: [
          {
            title: "Faster chats",
            features: [
              {
                type: "new",
                title: "Streaming",
                description: "Replies stream.",
              },
              { type: "fixed", title: "Scroll", description: "Stays put." },
            ],
          },
          {
            title: "Settings",
            features: [
              { type: "improved", title: "Search", description: "Finds more." },
            ],
          },
        ],
      })
    ).toBe(
      [
        "### Faster chats",
        "- **Streaming** — Replies stream.",
        "- **Scroll** — Stays put.",
        "",
        "### Settings",
        "- **Search** — Finds more.",
      ].join("\n")
    )
  })
})
