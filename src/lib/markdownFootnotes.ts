import { marked, type MarkedExtension, type Token, type Tokens } from "marked"

// Footnotes in rendered markdown (DITTO-5278). Models write "steeped[^1]" and,
// further down, "[^1]: Times are a guide." marked has no footnotes: it shows
// both as source, or reads "[^1]: https://…" as a link definition and drops it.
//
// As on GitHub, notes are numbered by their first reference and go at the end,
// whatever their labels are and wherever they were written. A reference whose
// note does not exist stays text, so "[^a-z]" in prose is left alone.
//
// Footnotes are opt-in per parse (withFootnotes): the document editor reads the
// same marked instance and must keep them as source.

export interface Footnotes {
  /** Labels with a note, filled while blocks are lexed. */
  defined: Set<string>
  /** Each label's number, filled by numberFootnotes. */
  numbers: Map<string, number>
  /** The source is still arriving, and its notes come last. */
  streaming: boolean
}

export interface FootnoteToken extends Tokens.Generic {
  type: "footnote"
  label: string
  tokens: Token[]
}

interface FootnoteReferencesToken extends Tokens.Generic {
  type: "footnoteReferences"
  labels: string[]
}

let current: Footnotes | undefined

/** Run a marked parse with footnotes switched on. */
export const withFootnotes = <T>(
  run: (footnotes: Footnotes) => T,
  streaming = false
): T => {
  const previous = current
  current = { defined: new Set(), numbers: new Map(), streaming }
  try {
    return run(current)
  } finally {
    current = previous
  }
}

const REFERENCE = /^\[\^([^\]\s]+)\]/
const DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*/
const INDENT = /^(?: {4}|\t)/
// A line that starts a block of its own instead of continuing the note's text.
const NEW_BLOCK =
  /^ {0,3}(?:#{1,6}(?:\s|$)|>|`{3}|~{3}|\||(?:[-*+]|\d{1,9}[.)])\s|(?:[-*_][ \t]*){3,}$|\[\^[^\]\s]+\]:)/

// Labels match whatever their case, as link labels do.
const normalize = (label: string) => label.toLowerCase()

const isFootnote = (label: string, after: string) =>
  current!.defined.has(label) ||
  // While a reply streams its notes have not arrived yet: a numbered reference
  // is drawn as one from the start rather than as source until the end.
  (current!.streaming && /^\d+$/.test(label) && !after.startsWith("("))

/** marked extensions that read footnotes, inert outside withFootnotes. */
export const markdownFootnotes = (): MarkedExtension => ({
  extensions: [
    {
      name: "footnote",
      level: "block",
      // A note may directly follow a line of text. `src` can start mid-line, so
      // only a position after a line break counts.
      start: (src) => {
        const at = current ? src.search(/\n {0,3}\[\^[^\]\s]+\]:/) : -1
        return at === -1 ? undefined : at + 1
      },
      tokenizer(src): FootnoteToken | undefined {
        const opening = current && DEFINITION.exec(src)
        if (!opening) return undefined
        const lines = src.slice(opening[0].length).split("\n")
        const body = [lines[0]!]
        let end = 1
        while (end < lines.length) {
          const line = lines[end]!
          if (!line.trim()) {
            // Past a blank line, only indented text still belongs to the note.
            let next = end
            while (next < lines.length && !lines[next]!.trim()) next += 1
            if (!INDENT.test(lines[next] ?? "")) break
            body.push(...lines.slice(end, next).map(() => ""))
            end = next
            continue
          }
          const indented = INDENT.test(line)
          if (!indented && (!body.at(-1)!.trim() || NEW_BLOCK.test(line))) break
          body.push(indented ? line.replace(INDENT, "") : line)
          end += 1
        }
        const label = normalize(opening[1]!)
        current!.defined.add(label)
        const rest = end < lines.length ? "\n" : ""
        const { state } = this.lexer
        const top = state.top
        state.top = true
        const tokens = this.lexer.blockTokens(body.join("\n"), [])
        state.top = top
        return {
          type: "footnote",
          raw: opening[0] + lines.slice(0, end).join("\n") + rest,
          label,
          tokens,
        }
      },
      // Notes are drawn together at the end, from numberFootnotes.
      renderer: () => "",
    },
    {
      name: "footnoteReferences",
      level: "inline",
      start: (src) => {
        const at = current ? src.indexOf("[^") : -1
        return at === -1 ? undefined : at
      },
      tokenizer(src): FootnoteReferencesToken | undefined {
        if (!current) return undefined
        // Neighbours are read together, or "[^1][^2]" would look like "12".
        const labels: string[] = []
        let rest = src
        for (;;) {
          const match = REFERENCE.exec(rest)
          if (!match) break
          const label = normalize(match[1]!)
          const after = rest.slice(match[0].length)
          if (!isFootnote(label, after)) break
          labels.push(label)
          rest = after
        }
        if (!labels.length) return undefined
        const raw = src.slice(0, src.length - rest.length)
        return { type: "footnoteReferences", raw, labels }
      },
      renderer: (token) => {
        const numbers = (token as FootnoteReferencesToken).labels.map((label) =>
          current?.numbers.get(label)
        )
        return `<sup class="footnote-ref">${numbers.join(", ")}</sup>`
      },
    },
  ],
})

/**
 * Number the references in `tokens` (inline-lexed) and return the notes in that
 * order. A note nothing refers to is kept, after the others.
 */
export const numberFootnotes = (
  tokens: Token[],
  { numbers }: Footnotes
): FootnoteToken[] => {
  const notes: FootnoteToken[] = []
  const number = (label: string) => {
    if (!numbers.has(label)) numbers.set(label, numbers.size + 1)
  }
  marked.walkTokens(tokens, (token) => {
    if (token.type === "footnote") notes.push(token as FootnoteToken)
    else if (token.type === "footnoteReferences")
      (token as FootnoteReferencesToken).labels.forEach(number)
  })
  for (const note of notes) number(note.label)
  return notes.sort((a, b) => numbers.get(a.label)! - numbers.get(b.label)!)
}

/** The notes as the numbered list that ends the text. */
export const renderFootnotes = (
  notes: FootnoteToken[],
  { numbers }: Footnotes
): string => {
  if (!notes.length) return ""
  const items = notes.map(
    (note) =>
      `<li value="${numbers.get(note.label)}">${marked.parser(note.tokens)}</li>`
  )
  return `<ol class="footnotes">${items.join("")}</ol>`
}

/** marked.parse with footnotes, for copies; nothing here is sanitized. */
export const parseWithFootnotes = (source: string): string =>
  withFootnotes((footnotes) => {
    const tokens = marked.lexer(source)
    const notes = numberFootnotes(tokens, footnotes)
    return marked.parser(tokens) + renderFootnotes(notes, footnotes)
  })

/** Write footnote numbers out as "[1]", for plain-text copies. */
export const writeOutFootnotes = (root: ParentNode) => {
  root
    .querySelectorAll("sup.footnote-ref")
    .forEach((reference) => reference.replaceWith(`[${reference.textContent}]`))
  root
    .querySelectorAll("ol.footnotes > li")
    .forEach((note) =>
      (note.querySelector(":scope > p") ?? note).prepend(
        `[${note.getAttribute("value")}] `
      )
    )
}
