import { describe, expect, it } from "vitest"
import {
  csvColumnCount,
  extractCsvBody,
  parseCsv,
  stringifyCsv,
} from "./csvUtils"

describe("parseCsv", () => {
  it("parses simple rows", () => {
    expect(parseCsv("a,b,c\n1,2,3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ])
  })

  it("returns no rows for empty input", () => {
    expect(parseCsv("")).toEqual([])
  })

  it("does not emit a trailing empty row for a final newline", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ])
  })

  it("handles CRLF and lone CR record separators", () => {
    expect(parseCsv("a,b\r\n1,2\r3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ])
  })

  it("parses quoted fields with commas, newlines, and escaped quotes", () => {
    const text = '"Smith, Jane","line1\nline2","said ""hi"""\n'
    expect(parseCsv(text)).toEqual([
      ["Smith, Jane", "line1\nline2", 'said "hi"'],
    ])
  })

  it("keeps empty fields", () => {
    expect(parseCsv("a,,c\n,,")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ])
  })

  it("keeps a mid-field quote literally (lenient mode)", () => {
    expect(parseCsv('5" pipe,ok')).toEqual([['5" pipe', "ok"]])
  })

  it("flushes an unterminated quoted field at EOF", () => {
    expect(parseCsv('"unclosed')).toEqual([["unclosed"]])
  })
})

describe("stringifyCsv", () => {
  it("round-trips values that need quoting", () => {
    const rows = [
      ["Smith, Jane", 'said "hi"', "line1\nline2"],
      ["plain", "", "3"],
    ]
    expect(parseCsv(stringifyCsv(rows))).toEqual(rows)
  })

  it("leaves plain fields unquoted", () => {
    expect(stringifyCsv([["a", "b"]])).toBe("a,b")
  })
})

describe("extractCsvBody", () => {
  it("unwraps a single csv code fence", () => {
    expect(extractCsvBody("```csv\na,b\n1,2\n```")).toBe("a,b\n1,2")
  })

  it("unwraps a bare fence with no language tag", () => {
    expect(extractCsvBody("```\na,b\n```")).toBe("a,b")
  })

  it("passes raw CSV through untouched", () => {
    expect(extractCsvBody("a,b\n1,2\n")).toBe("a,b\n1,2\n")
  })

  it("leaves content with an embedded (non-wrapping) fence alone", () => {
    const mixed = "intro\n```csv\na,b\n```"
    expect(extractCsvBody(mixed)).toBe(mixed)
  })
})

describe("csvColumnCount", () => {
  it("returns the widest row length", () => {
    expect(csvColumnCount([["a"], ["a", "b", "c"], ["a", "b"]])).toBe(3)
  })

  it("returns 0 for no rows", () => {
    expect(csvColumnCount([])).toBe(0)
  })
})
