import { describe, expect, it } from "vitest"
import type { PromptContextMention } from "@/api/LLM"
import {
  activeComposerContextMentions,
  activeContextMentions,
  appMentionToken,
  artifactMentionToken,
  composerMentionDisplayToken,
  fuzzyFileScore,
  githubRepoMentionToken,
  mcpServerMentionToken,
  removeComposerMentionBeforeCaret,
  serializeComposerMentions,
} from "@/lib/contextMentions"

describe("context mentions", () => {
  it("creates stable readable app and MCP tokens", () => {
    expect(appMentionToken("Google Drive")).toBe("@app:google-drive")
    expect(mcpServerMentionToken("Linear Tools", "srv_a1-b2-c3-d4")).toBe(
      "@mcp:linear-tools-srva1b2c"
    )
    expect(githubRepoMentionToken("ditto-assistant/backend")).toBe(
      "@repo:ditto-assistant/backend"
    )
  })

  it("keeps only visible unique mention identities", () => {
    const mentions: PromptContextMention[] = [
      { type: "app", id: "notion", token: "@app:notion" },
      { type: "app", id: "notion", token: "@app:notion" },
      {
        type: "mcp_server",
        id: "linear",
        token: "@mcp:linear-a1b2c3d4",
      },
    ]

    expect(activeContextMentions("Use @app:notion", mentions)).toEqual([
      mentions[0],
    ])
  })

  it("keeps readable composer labels while serializing trusted tokens", () => {
    const mentions = [
      {
        mention: {
          type: "app" as const,
          id: "googledrive",
          token: "@app:googledrive",
        },
        displayToken: composerMentionDisplayToken("Google Drive"),
      },
    ]

    expect(
      activeComposerContextMentions("Use @Google Drive", mentions)
    ).toEqual(mentions)
    expect(serializeComposerMentions("Use @Google Drive", mentions)).toBe(
      "Use @app:googledrive"
    )
  })

  it("serializes a readable GitHub repository mention to its stable identity", () => {
    const mentions = [
      {
        mention: {
          type: "github_repo" as const,
          id: "ditto-assistant/backend",
          token: "@repo:ditto-assistant/backend",
        },
        displayToken: "@ditto-assistant/backend",
        iconKind: "github" as const,
      },
    ]

    expect(
      serializeComposerMentions("Review @ditto-assistant/backend ", mentions)
    ).toBe("Review @repo:ditto-assistant/backend ")
  })

  it("removes a complete composer mention with one backspace", () => {
    const message = "Ask @Google Drive "
    expect(
      removeComposerMentionBeforeCaret(message, message.length, [
        {
          mention: {
            type: "app",
            id: "googledrive",
            token: "@app:googledrive",
          },
          displayToken: "@Google Drive",
        },
      ])
    ).toEqual({ message: "Ask ", caret: 4 })
  })
})

describe("file mentions", () => {
  it("finds file names with case-insensitive fuzzy matching", () => {
    expect(
      Number.isFinite(fuzzyFileScore("OMNRPT", "Omni Aura Report.md"))
    ).toBe(true)
    expect(fuzzyFileScore("report", "Report.md")).toBeLessThan(
      fuzzyFileScore("report", "r-e-p-o-r-t.md")
    )
    expect(fuzzyFileScore("zzz", "Report.md")).toBe(Infinity)
  })
  it("keeps identical file names distinct through queue serialization", () => {
    const first = artifactMentionToken(
      "Report.md",
      "11111111-1111-1111-1111-111111111111"
    )
    const second = artifactMentionToken(
      "Report.md",
      "22222222-2222-2222-2222-222222222222"
    )
    expect(first).not.toBe(second)
    const mention: PromptContextMention = {
      type: "artifact",
      id: "file-id",
      token: first,
    }
    expect(activeContextMentions(`Read ${first}`, [mention])).toEqual([mention])
    expect(activeContextMentions("Read something else", [mention])).toEqual([])
    expect(
      serializeComposerMentions("Read @Report", [
        { mention, displayToken: "@Report" },
      ])
    ).toBe(`Read ${first}`)
  })
})
