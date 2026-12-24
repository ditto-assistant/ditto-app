import { describe, expect, it } from "vitest"
import {
  renderReleaseNotesMarkdown,
  renderReleaseNotesPrBody,
} from "./release-notes-pr-body"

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

  it("caps multi-release PR bodies under the configured character limit", () => {
    const sample = {
      sections: [
        {
          title: "Chat",
          features: [
            {
              type: "new" as const,
              title: "Feature",
              description: "A".repeat(120),
            },
          ],
        },
      ],
    }
    const body = renderReleaseNotesPrBody(
      [
        { version: "1.0.0", notes: sample },
        { version: "1.1.0", notes: sample },
        { version: "1.2.0", notes: sample },
      ],
      300
    )
    expect(body.length).toBeLessThanOrEqual(300)
    expect(body).toContain("## v1.0.0")
    expect(body).toContain("more release(s) included in this PR")
  })
})
