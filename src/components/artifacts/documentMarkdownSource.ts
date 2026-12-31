import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { lexer, type Token, type Tokens } from "marked"
import {
  documentTokens,
  type FrontMatterToken,
  startsWithFrontMatter,
} from "./documentFrontMatter"

/** One block of the opened file: its text and the editor blocks it became. */
interface SourceBlock {
  index: number
  text: string
  nodes: ProseMirrorNode[]
  /** Text between the previous block and this one. */
  gap: string
  /** Something after it would become part of it, e.g. a fence left open. */
  openEnded: boolean
  /** Starts with spaces, so a list before it would take it in. */
  indented: boolean
  /** A later line of the paragraph the block before it belongs to. */
  row: boolean
  /** A paragraph's later line that needs a line above it to stay the same. */
  continues: boolean
}

/** The opened file, split so that blocks nobody edited can be saved as is. */
export interface DocumentMarkdownSource {
  blocks: SourceBlock[]
  tail: string
  byNode: WeakMap<ProseMirrorNode, SourceBlock>
  byText: Map<string, SourceBlock[]>
}

/** How one list marks its items. */
export interface ListMarkers {
  depth: number
  bullet?: string
  ordered?: string
}

/** The markers of every list in `text`, in order, so an edit can keep them. */
export function listMarkers(text = ""): ListMarkers[] {
  const markers: ListMarkers[] = []
  const read = (tokens: Token[], depth: number) => {
    for (const token of tokens) {
      if (token.type !== "list") continue
      const list = token as Tokens.List
      const marker = /^\s*(?:\d+([.)])|([-+*]))/.exec(list.raw)
      markers.push({ depth, ordered: marker?.[1], bullet: marker?.[2] })
      for (const item of list.items) read(item.tokens, depth + 1)
    }
  }
  read(lexer(text), 0)
  return markers
}

const isOpenEnded = (text: string): boolean => {
  const tokens = documentTokens(`${text}\n\nx`).filter(
    (token) => token.type !== "space"
  )
  return tokens.length !== 2 || tokens[1]!.raw !== "x"
}

const isHtmlBlock = (text: string): boolean =>
  /^<(?:p|h[1-6]|ul|ol|blockquote|table)\b/i.test(text)

const isParagraph = (text: string): boolean => {
  const tokens = lexer(text)
  return tokens.length === 1 && tokens[0]!.type === "paragraph"
}

/**
 * Pair every block of `markdown` with the editor blocks it became. Returns
 * null unless the parts, parsed one by one, give exactly `doc`: only then does
 * a block's text mean the same wherever it ends up. `parse` gives the lines of
 * a paragraph one by one, so that editing one line leaves the others alone.
 */
export function readDocumentMarkdownSource(
  markdown: string,
  doc: ProseMirrorNode,
  parse: (
    token: Token | FrontMatterToken
  ) => Array<{ text: string; nodes: ProseMirrorNode[] }>
): DocumentMarkdownSource | null {
  const normalized = markdown.replace(/\r\n?/g, "\n")
  const tokens = documentTokens(normalized)
  if (tokens.map((token) => token.raw).join("") !== normalized) return null

  const source: DocumentMarkdownSource = {
    blocks: [],
    tail: "",
    byNode: new WeakMap(),
    byText: new Map(),
  }
  let gap = ""
  let child = 0
  for (const token of tokens) {
    const parts = token.type === "space" ? [] : parse(token)
    if (!parts[0]?.nodes.length) {
      gap += token.raw
      continue
    }
    for (const [row, { text, nodes }] of parts.entries()) {
      if (!nodes.length) return null
      const block: SourceBlock = {
        index: source.blocks.length,
        text,
        nodes: [],
        gap: row ? "\n" : gap,
        openEnded: parts.length === 1 && isOpenEnded(text),
        indented: /^[ \t]/.test(text),
        row: row > 0,
        continues: row > 0 && (/^[ \t]/.test(text) || !isParagraph(text)),
      }
      for (const node of nodes) {
        const current = child < doc.childCount ? doc.child(child) : undefined
        if (!current?.eq(node)) return null
        block.nodes.push(current)
        child += 1
      }
      source.blocks.push(block)
      source.byNode.set(block.nodes[0]!, block)
      const key = block.nodes[0]!.textContent
      const sameText = source.byText.get(key)
      if (sameText) sameText.push(block)
      else source.byText.set(key, [block])
    }
    gap = /\n*$/.exec(token.raw)![0]
  }
  if (child !== doc.childCount) return null
  source.tail = gap
  return source
}

export interface DocumentMarkdownWriter {
  /** Markdown of an edited block. `replaced` is what the file had there. */
  serialize: (
    node: ProseMirrorNode,
    replaced: string | undefined,
    afterList: boolean
  ) => string
  /** A paragraph's text exactly as typed, or "" if it needs more than that. */
  typed: (node: ProseMirrorNode) => string
  opensAs: (markdown: string, nodes: ProseMirrorNode[]) => boolean
  /** How many lines of its own `text`, one paragraph, is shown as. */
  rowCount: (text: string) => number
}

/** Something written: `row` if it continues the paragraph before it. */
interface Piece {
  text: string
  nodes: ProseMirrorNode[]
  row: boolean
}

/** Write `doc`, using the file's own text for every block that is unchanged. */
export function writeDocumentMarkdown(
  doc: ProseMirrorNode,
  source: DocumentMarkdownSource | null,
  writer: DocumentMarkdownWriter
): string {
  const markdown =
    writeBlocks(doc, source, writer, true) ??
    writeBlocks(doc, source, writer, false)!
  // A dividing line that is now at the top must not start front matter.
  return doc.firstChild?.type.name !== "frontMatter" &&
    startsWithFrontMatter(markdown)
    ? `\n${markdown}`
    : markdown
}

/**
 * With `keepLines`, edited lines stay on the line after the one before them.
 * Returns null if the lines would then be read differently together.
 */
function writeBlocks(
  doc: ProseMirrorNode,
  source: DocumentMarkdownSource | null,
  writer: DocumentMarkdownWriter,
  keepLines: boolean
): string | null {
  let markdown = ""
  let previous: SourceBlock | undefined
  // Text the editor does not show, such as a comment, sits between blocks. It
  // stays next to a neighbor that is unchanged, and is never dropped.
  const between = source
    ? [...source.blocks.map((block) => block.gap), source.tail]
    : []
  const last = between.length - 1
  const written = new Set<number>()
  const separate = () => {
    if (markdown) markdown += "\n\n"
  }
  const hiddenAt = (index: number) =>
    written.has(index) ? "" : (between[index] ?? "").trim()
  const writeHidden = (index: number) => {
    const hidden = hiddenAt(index)
    if (!hidden) return
    separate()
    markdown += hidden
    written.add(index)
  }

  const find = (index: number, after?: SourceBlock) => {
    const node = doc.child(index)
    const fits = (block: SourceBlock) =>
      index + block.nodes.length <= doc.childCount &&
      block.nodes.every((original, offset) => {
        const current = doc.child(index + offset)
        return current === original || current.eq(original)
      }) &&
      (!block.openEnded || index + block.nodes.length === doc.childCount) &&
      (!block.indented ||
        block.continues ||
        index === 0 ||
        after?.index === block.index - 1)
    const own = source?.byNode.get(node)
    return own && fits(own)
      ? own
      : source?.byText.get(node.textContent)?.find((other) => fits(other))
  }

  // Where the edited blocks since the last unchanged one stood in the file.
  let slot = 0
  let slotEnd = 0
  let piece: Piece | undefined
  // The paragraph being written, while edited lines are part of it.
  let paragraph = ""
  let rows = 0
  let edited = false
  const paragraphHolds = () => !edited || writer.rowCount(paragraph) === rows

  for (let index = 0; index < doc.childCount; ) {
    const node = doc.child(index)
    let block = find(index, previous)
    const follows =
      !!block &&
      block.index === (index === 0 ? 0 : (previous?.index ?? NaN) + 1)

    if (!block && previous === undefined && index === 0) slotEnd = -1
    if (!block && source && (previous || slotEnd < 0)) {
      // The first edited block of a run: find where the run ends.
      slot = previous ? previous.index + 1 : 0
      slotEnd = source.blocks.length
      for (let next = index + 1; next < doc.childCount; next += 1) {
        const unchanged = find(next)
        if (!unchanged) continue
        slotEnd = Math.max(slot, unchanged.index)
        break
      }
    }
    const replaced =
      !block && source && slot < slotEnd ? source.blocks[slot] : undefined
    const gap = block
      ? block.gap
      : slot < (source?.blocks.length ?? 0)
        ? source!.blocks[slot]!.gap
        : // Lines added at the end of a text go on like the lines before them.
          source?.blocks.at(-1)?.gap
    if (!block && slot < slotEnd) slot += 1

    let next: Piece | undefined
    let joined = false
    if (follows && block && !written.has(block.index)) {
      markdown += block.gap
      written.add(block.index)
      next = {
        text: block.text,
        nodes: block.nodes,
        row: block.row,
      }
    } else if (keepLines && piece && gap === "\n" && !isHtmlBlock(piece.text)) {
      const hidden = block
        ? between.slice(0, block.index + 1).some((_, at) => hiddenAt(at))
        : !!previous && !!hiddenAt(previous.index + 1)
      const nodes = block?.nodes ?? [node]
      // A line that only reads as text below another one needs one above it.
      const before = piece.row ? "x\n" : ""
      const above = piece
      const text = hidden
        ? undefined
        : (block
            ? [block.text]
            : [
                writer.typed(node),
                writer.serialize(node, replaced?.text, false),
              ]
          ).find(
            (candidate) =>
              candidate &&
              !isHtmlBlock(candidate) &&
              writer.opensAs(`${before}${above.text}\n${candidate}`, [
                ...(before
                  ? [
                      doc.type.schema.nodes.paragraph!.create(
                        null,
                        doc.type.schema.text("x")
                      ),
                    ]
                  : []),
                ...above.nodes,
                ...nodes,
              ])
          )
      if (text !== undefined) {
        markdown += "\n"
        next = {
          text,
          nodes,
          row: isParagraph(`${before}${above.text}\n${text}`),
        }
        joined = true
      }
    }
    if (!next) {
      // The start of the file stays at the start, and its end at the end.
      if (index === 0 && last > 0) writeHidden(0)
      if (previous && previous.index + 1 < last) writeHidden(previous.index + 1)
      if (block?.continues) block = undefined
      if (block)
        for (let gap = 0; gap <= block.index; gap += 1) writeHidden(gap)
      separate()
      next = {
        text: block
          ? block.text
          : writer.serialize(
              node,
              replaced?.text,
              /list$/i.test(piece?.nodes.at(-1)?.type.name ?? "")
            ),
        nodes: block?.nodes ?? [node],
        row: false,
      }
    }
    markdown += next.text
    if (next.row) {
      paragraph += `\n${next.text}`
      rows += 1
      edited ||= joined
    } else {
      if (!paragraphHolds()) return null
      paragraph = next.text
      rows = 1
      edited = false
    }

    piece = next
    previous = block
    index += next.nodes.length
  }
  if (!paragraphHolds()) return null
  if (!source) return markdown

  const before = markdown.length
  for (let gap = 0; gap < last; gap += 1) writeHidden(gap)
  const endsAsBefore =
    previous?.index === last - 1 && markdown.length === before
  if (endsAsBefore || !source.tail.trim()) return markdown + source.tail
  separate()
  return markdown + source.tail.trimStart()
}
