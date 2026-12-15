import { describe, expect, it } from "vitest"
import {
  formatDeduplicatedResultDetail,
  parseDeduplicatedToolResult,
} from "./toolResultDedup"

describe("toolResultDedup", () => {
  it("parses structured deduplicated JSON string and object payloads", () => {
    const payload = JSON.stringify({
      deduplicated: true,
      reusedCallId: "call_1",
      reusedTool: "docs__get_page",
      originalChars: 4096,
      note: "Identical to earlier docs__get_page result.",
    })
    const parsed = parseDeduplicatedToolResult(payload)
    expect(parsed).toEqual({
      reusedCallId: "call_1",
      reusedTool: "docs__get_page",
      originalChars: 4096,
      note: "Identical to earlier docs__get_page result.",
    })
    expect(formatDeduplicatedResultDetail(parsed!)).toBe(
      "Matched earlier docs__get_page output · 4.1k chars saved"
    )

    expect(
      parseDeduplicatedToolResult({
        deduplicated: true,
        reusedTool: "gmail__list_messages",
        originalChars: 620,
      })
    ).toEqual({
      reusedCallId: undefined,
      reusedTool: "gmail__list_messages",
      originalChars: 620,
      note: undefined,
    })

    // Unwraps single-key {"result": ...} tool envelopes (both object and string).
    expect(
      parseDeduplicatedToolResult(
        JSON.stringify({
          result: {
            deduplicated: true,
            reusedCallId: "call_2",
            reusedTool: "slack__search",
            originalChars: 1024,
          },
        })
      )
    ).toEqual({
      reusedCallId: "call_2",
      reusedTool: "slack__search",
      originalChars: 1024,
      note: undefined,
    })

    expect(
      parseDeduplicatedToolResult({
        result: payload,
      })
    ).toEqual({
      reusedCallId: "call_1",
      reusedTool: "docs__get_page",
      originalChars: 4096,
      note: "Identical to earlier docs__get_page result.",
    })
  })

  it("recognizes plain-text ledger reuse notes and ignores normal outputs", () => {
    const reused = parseDeduplicatedToolResult(
      "Already ran search_web with identical arguments earlier in this turn; reuse that result."
    )
    expect(reused?.note).toContain("reuse that result")

    expect(parseDeduplicatedToolResult('{"items":[1,2,3]}')).toBeUndefined()
    // Substantive tool results carrying a domain `deduplicated` flag (e.g. media ingest) must not be hidden.
    expect(
      parseDeduplicatedToolResult({
        job: { id: "job-1", status: "ready" },
        deduplicated: true,
      })
    ).toBeUndefined()
    expect(parseDeduplicatedToolResult({ deduplicated: true })).toBeUndefined()
    expect(parseDeduplicatedToolResult("plain tool result")).toBeUndefined()
    expect(parseDeduplicatedToolResult("")).toBeUndefined()
    expect(parseDeduplicatedToolResult(undefined)).toBeUndefined()
  })
})
