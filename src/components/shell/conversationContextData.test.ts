import { describe, expect, it } from "vitest"
import type { ContentV2, Memory } from "@/types/memory"
import {
  conversationContext,
  conversationModel,
  safeContextUrl,
} from "./conversationContextData"
const memory = (extra: Partial<Memory>): Memory => ({
  id: "m1",
  timestamp: new Date(0),
  ...extra,
})
describe("real conversation context", () => {
  it("separates attached files from cited sources and retains real names", () => {
    const context = conversationContext([
      memory({
        input: [
          { type: "text", content: "[Reference](https://example.com/report)" },
          { type: "text", content: "[Draft](ditto://artifact/main/doc-1)" },
        ],
        output: [
          {
            type: "text",
            content: "See [Reference](https://example.com/report)",
          },
        ],
      }),
    ])
    expect(context.files).toEqual([
      { id: "doc-1", agentId: "main", title: "Draft", origin: "attached" },
    ])
    expect(context.sources).toEqual([
      { url: "https://example.com/report", title: "Reference" },
    ])
  })
  it("does not mistake an arbitrary tool result id for a document", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "c1", name: "web_search", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "c1",
          output: JSON.stringify({ id: "search-1", title: "Search" }),
        },
      },
    ]
    expect(conversationContext([memory({ output: parts })]).files).toEqual([])
  })
  it("keeps authoritative artifact namespaces and ignores failed tool results", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "c1", name: "artifacts", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "c1",
          output: JSON.stringify({
            operation: "create",
            artifact: { id: "a1", agentId: "agent-1", title: "Decision memo" },
          }),
        },
      },
    ]
    expect(conversationContext([memory({ output: parts })]).files).toEqual([
      {
        id: "a1",
        agentId: "agent-1",
        title: "Decision memo",
        origin: "created",
      },
    ])
    parts[1].toolCallResponse!.output = JSON.stringify({
      error: "Permission denied",
      artifact: { id: "a1" },
    })
    expect(conversationContext([memory({ output: parts })]).files).toEqual([])
  })
  it("rejects unsafe URLs and deduplicates recalled memory ids", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,hello",
      "file:///tmp/secret",
      "https://name:password@example.com",
    ])
      expect(safeContextUrl(url)).toBeNull()
    const seed = { pairID: "recall-1", preview: "Existing evidence" }
    expect(
      conversationContext([
        memory({ seedMemories: [seed] }),
        memory({ seedMemories: [seed] }),
      ]).recalled
    ).toEqual([{ id: "recall-1", preview: "Existing evidence" }])
  })
  it("reports the persisted model and never invents one for old turns", () => {
    expect(
      conversationModel([
        {
          type: "token_usage",
          content: '{"model":"anthropic/claude-sonnet-4"}',
        },
      ])
    ).toBe("anthropic/claude-sonnet-4")
    expect(
      conversationModel([{ type: "token_usage", content: "malformed" }])
    ).toBeNull()
    expect(conversationModel()).toBeNull()
  })
  it("includes generated image artifacts persisted as image results without a matching tool call", () => {
    const output: ContentV2[] = [
      {
        type: "tool_result_image",
        content: "https://images.example/final.png",
        toolCallResponse: {
          id: "image-call",
          output: JSON.stringify({
            title: "Launch artwork",
            artifactURI: "ditto://artifact/agent-1/image-1",
          }),
        },
      },
    ]
    expect(conversationContext([memory({ output })]).files).toEqual([
      {
        id: "image-1",
        agentId: "agent-1",
        title: "Launch artwork",
        origin: "created",
        image: true,
      },
    ])
  })
  it("knows an attached picture without an extension, also where a reply links to it", () => {
    const files = conversationContext([
      memory({
        input: [
          {
            type: "image",
            content: "https://cdn.example/1",
            artifactId: "img-1",
            alt: "QA Test on Green",
          },
        ],
        output: [
          {
            type: "text",
            content: "[The picture](ditto://artifact/thread-1/img-1)",
          },
        ],
      }),
    ]).files
    expect(files).toHaveLength(2)
    expect(files.every((file) => file.image)).toBe(true)
  })
  it("excludes failed image results and browser-session ids", () => {
    const output: ContentV2[] = [
      {
        type: "tool_result_image",
        content: "",
        toolCallResponse: {
          id: "failed",
          output: JSON.stringify({
            title: "Failed image",
            artifactId: "unavailable",
            error: "Generation failed",
          }),
        },
      },
      {
        type: "tool_result_image",
        content: "https://images.example/screenshot.png",
        toolCallResponse: {
          id: "browser",
          output: JSON.stringify({
            id: "browser-session",
            title: "Screenshot",
            viewUrl: "/browser",
          }),
        },
      },
    ]
    expect(conversationContext([memory({ output })]).files).toEqual([])
  })
  it("gets artifact creation provenance from its tool arguments when the result omits operation", () => {
    const output: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "create",
          name: "artifacts",
          args: '{"operation":"create","path":"memo.md"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "create",
          output: '{"id":"memo","title":"memo.md","revision":1}',
        },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "present",
          name: "artifacts",
          args: '{"operation":"present","artifact_id":"memo"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "present",
          output: '{"id":"memo","title":"memo.md","revision":1}',
        },
      },
    ]
    expect(conversationContext([memory({ output })]).files).toEqual([
      { id: "memo", agentId: null, title: "memo.md", origin: "created" },
    ])
  })
  it("includes plain and autolinked URLs without dropping useful Markdown titles", () => {
    const context = conversationContext([
      memory({
        input: [
          {
            type: "text",
            content:
              "Read https://example.com/report. Also <https://example.com/reference>. [Useful report](https://example.com/report)",
          },
        ],
      }),
      memory({
        output: [
          { type: "text", content: "Revisit https://example.com/report." },
        ],
      }),
    ])
    expect(context.sources).toEqual([
      { url: "https://example.com/report", title: "Useful report" },
      { url: "https://example.com/reference", title: "example.com" },
    ])
  })
})

describe("recalled memory summaries", () => {
  const recall = (preview?: string, timestamp?: string) =>
    conversationContext([
      memory({
        seedMemories: [{ pairID: "original-memory-id", preview, timestamp }],
      }),
    ]).recalled[0]
  const slackHeader =
    '[slack conversation="#branding" · 2026-09-18 00:05; conversation title is context, never an author]'

  it("separates metadata-only Slack previews without inventing message content", () => {
    expect(recall(slackHeader)).toEqual({
      id: "original-memory-id",
      source: "Slack",
      title: "#branding",
      date: "2026-09-18 00:05",
      preview: "",
    })
  })

  it("retains actual plain body text after a recognized header", () => {
    expect(
      recall(`${slackHeader}\nUse the new wordmark.\nKeep its spacing.`)
    ).toEqual({
      id: "original-memory-id",
      source: "Slack",
      title: "#branding",
      date: "2026-09-18 00:05",
      preview: "Use the new wordmark. Keep its spacing.",
    })
  })

  it("decodes complete transport records using the shared connector parser", () => {
    const body =
      'Use the "new" wordmark.\nSee <https://example.com|the brand guide>.'
    const preview = `${slackHeader}\nauthor="Maya Chen" | provider_user_id="U123" | direction=peer | message=${JSON.stringify(body)}`
    expect(recall(preview)?.preview).toBe(
      'Maya Chen: Use the "new" wordmark. See the brand guide.'
    )
    expect(preview).toContain("provider_user_id")
  })

  it("keeps legacy Telegram source metadata and meaningful body punctuation", () => {
    expect(
      recall(
        "[telegram · Launch crew · 2026-09-19 12:00]\nMaya: a < b and c > d"
      )
    ).toEqual({
      id: "original-memory-id",
      source: "Telegram",
      title: "Launch crew",
      date: "2026-09-19 12:00",
      preview: "Maya: a < b and c > d",
    })
  })

  it("decodes quoted conversation names without turning them into authors", () => {
    const title = 'Launch "crew"'
    const header = `[telegram conversation=${JSON.stringify(title)} · 2026-09-19 12:00; conversation title is context, never an author]`
    expect(recall(header)).toMatchObject({
      source: "Telegram",
      title,
      preview: "",
    })
  })

  it("preserves plain memories and uses only their supplied timestamp", () => {
    expect(recall("Use the smaller logo", "2026-09-19T12:00:00Z")).toEqual({
      id: "original-memory-id",
      preview: "Use the smaller logo",
      date: "2026-09-19T12:00:00Z",
    })
    expect(recall("Use the smaller logo", "not-a-date")).toEqual({
      id: "original-memory-id",
      preview: "Use the smaller logo",
    })
    expect(recall()).toEqual({ id: "original-memory-id", preview: "" })
  })

  it("prefers the seed's explicit timestamp without assigning a timezone to headers", () => {
    expect(recall(slackHeader, "2026-09-18T00:05:00Z")?.date).toBe(
      "2026-09-18T00:05:00Z"
    )
  })

  it.each([
    '[matrix conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]\nKeep unknown platform text.',
    "[telegram] is the label we chose.",
    '[slack conversation="#branding" · not-a-date; conversation title is context, never an author]\nKeep this text.',
    '[slack conversation="#branding" · 2026-09-18 00:05; conversation title is context, never an author',
    "[slack · #branding · 2026-09-18 00:05 · important extra context]",
  ])("keeps unfamiliar or incomplete metadata intact: %s", (preview) => {
    expect(recall(preview)).toEqual({
      id: "original-memory-id",
      preview: preview.replace(/\s+/g, " ").trim(),
    })
  })

  it("preserves malformed message records after removing only the recognized header", () => {
    const body = 'author="Maya" | unexpected="Keep this text"'
    expect(recall(`${slackHeader}\n${body}`)?.preview).toBe(body)
  })
})
