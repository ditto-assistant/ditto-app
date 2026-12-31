import { describe, expect, it } from "vitest"
import {
  csvColumnCount,
  detectCsvDelimiter,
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

describe("detectCsvDelimiter", () => {
  it("opens a semicolon file with decimal commas", () => {
    const text = "name;amount;date\nAnna;1,5;2026-12-31\nJosé;-3;01/02/2027\n"
    expect(parseCsv(text)).toEqual([
      ["name", "amount", "date"],
      ["Anna", "1,5", "2026-12-31"],
      ["José", "-3", "01/02/2027"],
    ])
  })

  it.each<[string, string, string]>([
    ["semicolons without a header row", "Anna;1,5\nBen;2,5", ";"],
    ["semicolons with commas in text", "id;note, long\n1;a\n2;b, c, d", ";"],
    ["a comma in the header", "Summe, Euro;Name;Datum\n1,5;Anna;2026", ";"],
    ["a large file", "name;amount\n" + "Anna;1,5\n".repeat(20_000), ";"],
    ["one very long row", "a;".repeat(100_000), ";"],
    ["quoted semicolon cells", '"a, b";"c"\n"d";"e;f"', ";"],
    ["tabs", "name\tamount\nAnna\t1,5", "\t"],
    ["a semicolon file with a shorter last row", "a;b;c\n1;2,5;3\n4;5", ";"],
    ["commas", "a,b\n1,2", ","],
    ["commas with quoted commas", '"Smith, Jane",5\n"Doe, Al",6', ","],
    ["commas with semicolon lists", "id,tags\n1,a;b;c\n2,d;e;f", ","],
    ["semicolon lists in every row", "1,a;b\n2,c;d", ","],
    ["quoted semicolons", 'name,note\nA,"x;y"\nB,"z;w"', ","],
    ["one column of prose with semicolons", "note\nfirst; second", ","],
    ["one column", "name\nAnna", ","],
    ["an empty file", "", ","],
  ])("reads %s", (_, text, delimiter) => {
    expect(detectCsvDelimiter(text)).toBe(delimiter)
  })
})

describe("stringifyCsv", () => {
  it.each([";", "\t"] as const)("keeps the separator %j", (delimiter) => {
    const rows = [
      ["name", "amount", "note"],
      ["Anna", "1,5", `a${delimiter}b`],
    ]
    const text = stringifyCsv(rows, delimiter)
    expect(text).toBe(
      ["name", "amount", "note"].join(delimiter) +
        "\n" +
        ["Anna", "1,5", `"a${delimiter}b"`].join(delimiter)
    )
    expect(parseCsv(text)).toEqual(rows)
  })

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
