import { describe, expect, it, vi } from "vitest"
import {
  findStructuredOutputRecord,
  parseStructuredRecord,
} from "./structuredToolOutput"

describe("parseStructuredRecord", () => {
  it.each([
    [{ kind: "ui_action" }],
    ['{"kind":"ui_action"}'],
    ['"{\\"kind\\":\\"ui_action\\"}"'],
    ['```json\n{"kind":"ui_action"}\n```'],
  ])("normalizes supported transport shapes", (value) => {
    expect(parseStructuredRecord(value)).toEqual({ kind: "ui_action" })
  })

  it("rejects arrays, primitives, and malformed JSON", () => {
    expect(parseStructuredRecord([])).toBeNull()
    expect(parseStructuredRecord(7)).toBeNull()
    expect(parseStructuredRecord("not-json")).toBeNull()
  })

  it("returns null for plain tool text without attempting a parse", () => {
    const parse = vi.spyOn(JSON, "parse")
    try {
      expect(parseStructuredRecord("Found 3 files in src/")).toBeNull()
      expect(parseStructuredRecord("[1, 2]")).toBeNull()
      expect(parseStructuredRecord("  true  ")).toBeNull()
      expect(parse).not.toHaveBeenCalled()
      expect(
        parseStructuredRecord('Result:\n```json\n{"kind":"ui_action"}\n```')
      ).toEqual({ kind: "ui_action" })
    } finally {
      parse.mockRestore()
    }
  })
})

describe("findStructuredOutputRecord", () => {
  const isAction = (record: Record<string, unknown>) =>
    record.kind === "ui_action"

  it.each([
    { output: { kind: "ui_action" } },
    { result: { data: { kind: "ui_action" } } },
    { toolCallResponse: { response: '{"kind":"ui_action"}' } },
    {
      content: [{ type: "text", text: '{"kind":"ui_action"}' }],
    },
    {
      structuredContent: { kind: "ui_action" },
    },
  ])("finds a domain record inside known transport wrappers", (value) => {
    expect(findStructuredOutputRecord(value, isAction)).toEqual({
      kind: "ui_action",
    })
  })

  it("does not traverse arbitrary domain fields", () => {
    expect(
      findStructuredOutputRecord({ payload: { kind: "ui_action" } }, isAction)
    ).toBeNull()
  })
})
