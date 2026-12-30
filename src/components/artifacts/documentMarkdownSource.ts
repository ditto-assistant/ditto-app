import type { Node as ProseMirrorNode } from "@tiptap/pm/model"
import { lexer } from "marked"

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
}

/** The opened file, split so that blocks nobody edited can be saved as is. */
export interface DocumentMarkdownSource {
  blocks: SourceBlock[]
  tail: string
  byNode: WeakMap<ProseMirrorNode, SourceBlock>
  byText: Map<string, SourceBlock[]>
}

const isOpenEnded = (text: string): boolean => {
  const tokens = lexer(`${text}\n\nx`).filter((token) => token.type !== "space")
  return tokens.length !== 2 || tokens[1]!.raw !== "x"
}

/**
 * Pair every block of `markdown` with the editor blocks it became. Returns
 * null unless the parts, parsed one by one, give exactly `doc`: only then does
 * a block's text mean the same wherever it ends up.
 */
export function readDocumentMarkdownSource(
  markdown: string,
  doc: ProseMirrorNode,
  parseBlock: (text: string) => ProseMirrorNode[]
): DocumentMarkdownSource | null {
  const normalized = markdown.replace(/\r\n?/g, "\n")
  const tokens = lexer(normalized)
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
    const text = token.raw.replace(/\n+$/, "")
    const nodes = token.type === "space" ? [] : parseBlock(text)
    if (!nodes.length) {
      gap += token.raw
      continue
    }
    const block: SourceBlock = {
      index: source.blocks.length,
      text,
      nodes: [],
      gap,
      openEnded: isOpenEnded(text),
      indented: /^[ \t]/.test(text),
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
    gap = token.raw.slice(text.length)
  }
  if (child !== doc.childCount) return null
  source.tail = gap
  return source
}

/** Write `doc`, using the file's own text for every block that is unchanged. */
export function writeDocumentMarkdown(
  doc: ProseMirrorNode,
  source: DocumentMarkdownSource | null,
  serializeBlock: (node: ProseMirrorNode) => string
): string {
  let markdown = ""
  let previous: SourceBlock | undefined
  for (let index = 0; index < doc.childCount; ) {
    const node = doc.child(index)
    const fits = (block: SourceBlock) =>
      index + block.nodes.length <= doc.childCount &&
      block.nodes.every((original, offset) => {
        const current = doc.child(index + offset)
        return current === original || current.eq(original)
      }) &&
      (!block.openEnded || index + block.nodes.length === doc.childCount) &&
      (!block.indented || index === 0 || previous?.index === block.index - 1)
    const own = source?.byNode.get(node)
    const block =
      own && fits(own)
        ? own
        : source?.byText.get(node.textContent)?.find((other) => fits(other))

    if (block && previous && previous.index === block.index - 1)
      markdown += block.gap
    else if (index > 0) markdown += "\n\n"
    else if (block?.index === 0) markdown += block.gap
    markdown += block ? block.text : serializeBlock(node)

    previous = block
    index += block?.nodes.length ?? 1
  }
  if (!source) return markdown
  const endsAsBefore =
    previous !== undefined && previous.index === source.blocks.length - 1
  return endsAsBefore || !source.tail.trim() ? markdown + source.tail : markdown
}
