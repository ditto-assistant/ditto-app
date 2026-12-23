import { describe, expect, it } from "vitest"
import type { Memory } from "@/types/memory"
import { searchChatMessages } from "./chatSearch"

const pair = (
  id: string,
  at: string,
  prompt: string,
  response: string
): Memory =>
  ({
    id,
    timestamp: new Date(at),
    input: [{ type: "text", content: prompt }],
    output: [{ type: "text", content: response }],
  }) as Memory

const messages = [
  pair(
    "old",
    "2026-11-01T10:00:00Z",
    "Where are the seal invoices?",
    "In Drive."
  ),
  pair(
    "new",
    "2026-11-02T10:00:00Z",
    "Thanks",
    "The SEAL order ships Friday from the Ohio warehouse."
  ),
]

describe("searchChatMessages", () => {
  it("finds both sides of a pair, newest first, ignoring case", () => {
    const hits = searchChatMessages(messages, "seal")
    expect(hits.map((hit) => [hit.messageId, hit.role])).toEqual([
      ["new", "assistant"],
      ["old", "user"],
    ])
    expect(hits[0]).toMatchObject({
      before: "The ",
      match: "SEAL",
      after: " order ships Friday from the Ohio warehouse.",
    })
  })

  it("ignores queries too short to mean anything", () => {
    expect(searchChatMessages(messages, " s ")).toEqual([])
    expect(searchChatMessages(messages, "")).toEqual([])
  })

  it("trims long text around the match and flattens line breaks", () => {
    const long = `${"a".repeat(80)}\nneedle\n${"b".repeat(80)}`
    const [hit] = searchChatMessages(
      [pair("x", "2026-11-02T10:00:00Z", "", long)],
      "needle"
    )
    expect(hit.before.startsWith("…")).toBe(true)
    expect(hit.after.endsWith("…")).toBe(true)
    expect(hit.before).not.toContain("\n")
    expect(hit.match).toBe("needle")
  })

  it("returns nothing when no loaded message matches", () => {
    expect(searchChatMessages(messages, "tides")).toEqual([])
  })

  it("matches what the reader sees, not markdown link targets", () => {
    const [hit] = searchChatMessages(
      [
        pair(
          "md",
          "2026-11-02T10:00:00Z",
          "",
          "[Here's a **harbor** seal](ditto://artifact/main/seal.png)"
        ),
      ],
      "harbor"
    )
    expect(`${hit.before}${hit.match}${hit.after}`).toBe("Here's a harbor seal")
    expect(
      searchChatMessages(
        [pair("md", "2026-11-02T10:00:00Z", "", "[seal](ditto://artifact/x)")],
        "artifact"
      )
    ).toEqual([])
  })

  it("keeps the match in place when lowercasing grows the text", () => {
    const [hit] = searchChatMessages(
      [pair("tr", "2026-11-02T10:00:00Z", "", "Brief: İstanbul seal order")],
      "seal"
    )
    expect(hit.match).toBe("seal")
    expect(`${hit.before}${hit.match}${hit.after}`).toBe(
      "Brief: İstanbul seal order"
    )
  })

  it("drops single emphasis and strikethrough marks, not snake_case", () => {
    const [hit] = searchChatMessages(
      [
        pair(
          "em",
          "2026-11-02T10:00:00Z",
          "",
          "A *harbor* seal, ~~old~~ _new_ snake_case_name"
        ),
      ],
      "harbor"
    )
    expect(`${hit.before}${hit.match}${hit.after}`).toBe(
      "A harbor seal, old new snake_case_name"
    )
  })
})
