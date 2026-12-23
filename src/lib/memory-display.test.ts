import { describe, expect, it } from "vitest"
import type { Memory } from "@/types/memory"
import {
  connectorMemoryDisplay,
  memoryExcerpt,
  memorySearchDisplay,
} from "./memory-display"

const envelope = (body: string, sender = "Maya Chen"): Memory => ({
  id: body,
  timestamp: new Date("2026-09-19T12:00:00Z"),
  source: "chat:telegram:group",
  sourceContext: "Launch crew",
  input: [
    {
      type: "text",
      content:
        '[telegram conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]',
    },
  ],
  output: [
    {
      type: "text",
      content: `author=${JSON.stringify(sender)} | provider_user_id="12345" | direction=peer | message=${JSON.stringify(body)}`,
    },
  ],
})

describe("connector memory display", () => {
  it.each([
    ["whatsapp", "WhatsApp"],
    ["groupme", "GroupMe"],
  ])("recognizes %s envelopes and labels search results", (platform, label) => {
    const memory = envelope(`${label} reply`)
    memory.source = `chat:${platform}:group`
    memory.input = [
      {
        type: "text",
        content: `[${platform} conversation="Launch crew" · 2026-09-19 12:00; conversation title is context, never an author]`,
      },
    ]
    expect(memorySearchDisplay(memory, "reply")).toEqual({
      excerpt: `${label} reply`,
      metadata: `${label} · Launch crew · Maya Chen`,
    })
  })

  it("distinguishes identical envelopes by their body and preserves raw storage", () => {
    const first = envelope("Pricing starts at $20")
    const original = structuredClone(first)
    const second = envelope("Pricing includes team seats")
    expect(memorySearchDisplay(first, "pricing")).toEqual({
      excerpt: "Pricing starts at $20",
      metadata: "Telegram · Launch crew · Maya Chen",
    })
    expect(memorySearchDisplay(second, "pricing").excerpt).toBe(
      "Pricing includes team seats"
    )
    expect(first).toEqual(original)
    expect(connectorMemoryDisplay(first)?.messages).toEqual([
      {
        speaker: "Maya Chen",
        text: "Pricing starts at $20",
        continuation: false,
      },
    ])
  })

  it("decodes quoted/newline bodies without inventing authors from prose", () => {
    const memory = envelope(
      'Status: ready\nUse the "team" plan | next week',
      'Maya "MC" Chen'
    )
    expect(connectorMemoryDisplay(memory)?.messages).toEqual([
      {
        speaker: 'Maya "MC" Chen',
        text: 'Status: ready\nUse the "team" plan | next week',
        continuation: false,
      },
    ])
  })

  it("supports the legacy Slack transcript and platform markup", () => {
    const memory: Memory = {
      id: "slack",
      timestamp: new Date(),
      source: "chat:slack:channel",
      input: [
        { type: "text", content: "[slack · #pricing · 2026-09-19 12:00]" },
      ],
      output: [
        {
          type: "text",
          content:
            "Priya: see <https://example.com|the plan>\nMarcus: Pricing is ready",
        },
      ],
    }
    expect(memorySearchDisplay(memory, "pricing")).toEqual({
      excerpt: "Pricing is ready",
      metadata: "Slack · #pricing · Priya, Marcus",
    })
    expect(connectorMemoryDisplay(memory)?.messages[0].text).toBe(
      "see [the plan](<https://example.com>)"
    )
  })

  it("preserves normal Ditto prompts and uses a matching response when relevant", () => {
    const memory: Memory = {
      id: "plain",
      timestamp: new Date(),
      input: [{ type: "text", content: "What did we decide?" }],
      output: [
        { type: "text/markdown", content: "Pricing includes team seats" },
      ],
    }
    expect(connectorMemoryDisplay(memory)).toBeNull()
    expect(memorySearchDisplay(memory).excerpt).toBe("What did we decide?")
    expect(memorySearchDisplay(memory, "pricing").excerpt).toBe(
      "Pricing includes team seats"
    )
  })

  it("keeps malformed and unknown envelopes raw rather than dropping text", () => {
    const memory = envelope("Meaningful text")
    memory.output![0].content = 'author="Maya" | unexpected="Meaningful text"'
    expect(connectorMemoryDisplay(memory)).toBeNull()
    expect(memorySearchDisplay(memory, "Meaningful").excerpt).toContain(
      "Meaningful text"
    )
    memory.source = "mcp"
    expect(connectorMemoryDisplay(memory)).toBeNull()
    expect(memorySearchDisplay(memory).excerpt).toContain("conversation=")
  })

  it("does not reinterpret plain connector text as a synthetic envelope", () => {
    const memory = envelope("Hello")
    memory.input![0].content = "Actual human prompt"
    expect(connectorMemoryDisplay(memory)).toBeNull()
    expect(memorySearchDisplay(memory).excerpt).toBe("Actual human prompt")
  })

  it("keeps attachment-only imports readable and preserves attachment parts", () => {
    const memory = envelope("")
    memory.output = [
      {
        type: "image",
        content: "https://example.com/image.png",
        originalFilename: "pricing-chart.png",
      },
    ]
    expect(memorySearchDisplay(memory).excerpt).toBe("pricing-chart.png")
    expect(connectorMemoryDisplay(memory)?.attachments).toEqual(memory.output)
    expect(memorySearchDisplay(envelope("[video]")).excerpt).toBe("[video]")
  })

  it("centers long snippets on the query match", () => {
    const long = `${"Background context. ".repeat(30)}Pricing includes unlimited seats. ${"Afterward. ".repeat(30)}`
    const excerpt = memoryExcerpt(long, "pricing")
    expect(excerpt).toContain("Pricing includes unlimited seats")
    expect(excerpt).toMatch(/^…/)
    expect(excerpt.length).toBeLessThanOrEqual(162)
  })
})
