import { describe, expect, it } from "vitest"
import {
  safeStyledHtmlCandidatePattern,
  sourceOnlyMarkdownPattern,
  unescapedSafeStyledHtmlTags,
} from "./markdownHtmlEscapes"

// The patterns these replaced, verbatim (DITTO-1089). Node can run lookbehind,
// so each rewrite is checked against the original on random inputs built from
// the characters that matter: backslashes, angle brackets, entities, tags.
const TAGS =
  "span|div|mark|b|strong|i|em|u|s|del|strike|br|p|h[1-6]|ul|ol|li|blockquote|table|thead|tbody|tr|th|td|hr|a|code|pre"
const originalCandidate = new RegExp(
  `(?<!\\\\)(?:\\\\\\\\)*(?:<|&lt;)\\/?(?:${TAGS})\\b`,
  "i"
)
const originalTag = new RegExp(
  `(?<!\\\\)(?:\\\\\\\\)*<(\\/)?(${TAGS})\\b[^>]*>`,
  "gi"
)
const originalSourceOnly =
  /(?<!\\)(?:\\\\)*<[A-Za-z/!]|&lt;[A-Za-z/!]|^\s*\||ditto:\/\/|(?<!\\)(?:\\\\)*!\[|^\s*[-*+] \[([ xX])\]/m

const PIECES = [
  "\\",
  "\\\\",
  "<",
  ">",
  "/",
  "b",
  "B",
  "i",
  "span",
  "br",
  " ",
  "&lt;",
  "!",
  "[",
  "]",
  "x",
  "\n",
  "|",
  "-",
  "ditto://",
  "h2",
  'a href="x"',
]

function randomStrings(seed: number, count: number, maxPieces = 14) {
  let state = seed >>> 0
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return Array.from({ length: count }, () => {
    const length = Math.floor(next() * maxPieces)
    let value = ""
    for (let index = 0; index < length; index += 1)
      value += PIECES[Math.floor(next() * PIECES.length)]
    return value
  })
}

const originalTags = (line: string) =>
  [...line.matchAll(originalTag)].map((match) => ({
    source: match[0],
    closing: Boolean(match[1]),
    tagName: match[2].toLowerCase(),
  }))

describe("lookbehind-free markdown HTML patterns", () => {
  const inputs = randomStrings(0x1089, 20_000)

  it("finds unescaped tag candidates exactly as the lookbehind pattern did", () => {
    for (const input of inputs)
      expect([input, safeStyledHtmlCandidatePattern.test(input)]).toEqual([
        input,
        originalCandidate.test(input),
      ])
  })

  it("lists the same unescaped tags, in order, as the lookbehind scan", () => {
    for (const input of inputs)
      expect([input, unescapedSafeStyledHtmlTags(input)]).toEqual([
        input,
        originalTags(input),
      ])
  })

  it("keeps source-only markup detection identical", () => {
    for (const input of inputs)
      expect([input, sourceOnlyMarkdownPattern.test(input)]).toEqual([
        input,
        originalSourceOnly.test(input),
      ])
  })

  it("covers the escape cases that matter", () => {
    expect(unescapedSafeStyledHtmlTags("<b><i>x</i></b>")).toHaveLength(4)
    expect(unescapedSafeStyledHtmlTags("\\<b>")).toEqual([])
    expect(unescapedSafeStyledHtmlTags("\\\\<b>")).toEqual([
      { source: "\\\\<b>", closing: false, tagName: "b" },
    ])
    expect(safeStyledHtmlCandidatePattern.test("\\<span>")).toBe(false)
    expect(sourceOnlyMarkdownPattern.test("text\n![img](x)")).toBe(true)
    expect(sourceOnlyMarkdownPattern.test("text \\![img](x)")).toBe(false)
  })
})
