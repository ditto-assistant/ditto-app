// A streamed reply is markdown that grows at its end. Rendering it as one
// innerHTML string re-parses, re-sanitizes and rebuilds every block on every
// pass, so a long reply costs more per token the longer it gets, and every
// finished paragraph, table and code block is torn down and rebuilt while the
// reader looks at it (losing a text selection, restarting an image load).
//
// Here a source renders block by block: each top-level markdown block is
// rendered on its own (and cached by its source text), and the container's
// nodes are patched so a block whose HTML did not change keeps its DOM nodes.
// While a reply streams, only the block still being written changes, and even
// that block is updated in place: the code block or paragraph that grows keeps
// its elements and only its text grows, instead of the whole block being
// rebuilt (and laid out again) on every pass.

import { Lexer, type MarkedOptions, type Token } from "marked"

import { SCROLL_END_ATTRIBUTE, SCROLL_START_ATTRIBUTE } from "./scrollEdges"

/** The inline state marked carries from one inline run to the next. */
export interface InlineLexState {
  inLink: boolean
  inRawBlock: boolean
}
const cleanInlineState: InlineLexState = { inLink: false, inRawBlock: false }

/**
 * marked's lexer, except that a top-level block's inline tokens are lexed
 * only when `lexInline(index)` asks for them. The block structure still comes
 * from the whole source, but a block whose HTML is already cached never needs
 * its inline tokens, and lexing those for every block was the largest cost of
 * a streaming pass over a long reply.
 *
 * With every block's inline tokens lexed, the tokens equal marked.lexer's,
 * with one difference: each block starts from a clean inline state. marked
 * carries an unclosed raw <a>, <pre>, <code>, <kbd> or <script> tag's state
 * into every later block, which a cache keyed by one block's source cannot
 * follow. `options` must have no hooks or walkTokens: marked.lexer applies
 * those and this does not.
 */
export function lexBlocks(source: string, options: MarkedOptions) {
  const lexer = new Lexer({ ...options })
  const blocks = lexer.tokens
  // Inline work is queued while blocks are lexed. An entry belongs to the
  // top-level block being lexed when it is queued, which is not pushed yet.
  const owners = new Map<Token[], number>()
  const queue = lexer.inline.bind(lexer)
  lexer.inline = (src: string, tokens: Token[] = []) => {
    owners.set(tokens, blocks.length)
    return queue(src, tokens)
  }
  lexer.blockTokens(source.replace(/\r\n|\r/g, "\n"), blocks)
  type Entry = { src: string; tokens: Token[] }
  // An inline extension can queue more inline work while it runs; marked's
  // lex() drains that too, so it is lexed along with what queued it.
  const lexAll = (work: Entry[]) => {
    for (let at = 0; at < work.length; at += 1) {
      lexer.inlineTokens(work[at]!.src, work[at]!.tokens)
      work.push(...lexer.inlineQueue)
      lexer.inlineQueue = []
    }
  }
  const pending = new Map<number, Entry[]>()
  const queued = lexer.inlineQueue
  lexer.inlineQueue = []
  for (const entry of queued) {
    const owner = owners.get(entry.tokens)
    // Not queued through `inline`: lex it now rather than lose its text.
    if (owner === undefined) lexAll([entry])
    else {
      const entries = pending.get(owner)
      if (entries) entries.push(entry)
      else pending.set(owner, [entry])
    }
  }
  /**
   * Lex block `index`'s inline tokens, or only the token lists in `only`,
   * starting from `from` (a clean state by default). Returns the state the
   * last of them left, which the block's next token lists start from.
   */
  const lexInline = (
    index: number,
    only?: ReadonlySet<Token[]>,
    from: InlineLexState = cleanInlineState
  ): InlineLexState => {
    const entries = pending.get(index)
    if (!entries) return { ...from }
    const now = only
      ? entries.filter(({ tokens }) => only.has(tokens))
      : entries
    if (now.length === entries.length) pending.delete(index)
    else
      pending.set(
        index,
        entries.filter((entry) => !now.includes(entry))
      )
    lexer.state.inLink = from.inLink
    lexer.state.inRawBlock = from.inRawBlock
    lexAll([...now])
    return { inLink: lexer.state.inLink, inRawBlock: lexer.state.inRawBlock }
  }
  return { blocks, lexInline }
}

const TABLE_BODY_END = "</tbody></table>\n"
const TABLE_LEVEL_TAG =
  /<\/?(?:table|thead|tbody|tfoot|caption|colgroup|col)\b/i
// What marked and DOMPurify make of a table with no header cells, up to the
// first body row.
const EMPTY_TABLE_HEAD = "<table>\n<thead>\n<tr>\n</tr>\n</thead>\n<tbody>"

/**
 * A rendered table with more body rows: `previous` (a whole rendered table)
 * with `added` (a table of only the new rows, no header cells) spliced in
 * before its end. Undefined when either is not shaped as expected, so the
 * caller renders the whole table instead.
 */
export function spliceTableRows(previous: string, added: string) {
  if (
    !previous.endsWith(TABLE_BODY_END) ||
    !added.startsWith(EMPTY_TABLE_HEAD) ||
    !added.endsWith(TABLE_BODY_END)
  )
    return undefined
  const rows = added.slice(EMPTY_TABLE_HEAD.length, -TABLE_BODY_END.length)
  // Only rows: a table-level tag here means a cell's content was lifted out
  // of its row (or a table nested), and appending rows would lose it.
  if (TABLE_LEVEL_TAG.test(rows)) return undefined
  const html = previous.slice(0, -TABLE_BODY_END.length) + rows + TABLE_BODY_END
  addedTableRows.set(html, { base: previous, rows })
  if (addedTableRows.size > 8) {
    const oldest = addedTableRows.keys().next().value
    if (oldest !== undefined) addedTableRows.delete(oldest)
  }
  return html
}

// Tables spliceTableRows made: an earlier rendering (`base`) plus body rows.
// Where `base` is on screen, patchMarkdownBlocks parses and appends only
// those rows instead of parsing the whole table and comparing every row.
const addedTableRows = new Map<string, { base: string; rows: string }>()

/** Append `rows` to the table among `nodes`; false if there is none. */
const appendTableRows = (nodes: readonly ChildNode[], rows: string) => {
  const tables = nodes.filter((node) => node.nodeName === "TABLE")
  const body = (tables[0] as HTMLTableElement | undefined)?.tBodies[0]
  if (tables.length !== 1 || !body) return false
  const template = document.createElement("template")
  template.innerHTML = `<table><tbody>${rows}</tbody></table>`
  // The rows must parse as rows of one table body and nothing else.
  const parsed = template.content.firstChild
  if (
    template.content.childNodes.length !== 1 ||
    !(parsed instanceof HTMLTableElement) ||
    parsed.children.length !== 1 ||
    parsed.tBodies.length !== 1
  )
    return false
  body.append(...Array.from(parsed.tBodies[0]!.childNodes))
  return true
}

/** One rendered block and the container nodes it owns, in document order. */
export interface PlacedBlock {
  html: string
  nodes: ChildNode[]
}

const nodesFor = (html: string): ChildNode[] => {
  const template = document.createElement("template")
  template.innerHTML = html
  return Array.from(template.content.childNodes)
}

const ELEMENT_NODE = 1

// The image load listener adds this class to the live <img>; the rendered
// HTML never has it, and an image rebuilt without it stays invisible until it
// loads again.
const liveOnlyClass = (node: Element, value: string) =>
  node.nodeName === "IMG"
    ? value
        .split(/\s+/)
        .filter((name) => name && name !== "loaded")
        .join(" ")
    : value

// Set on the live <table> by watchTableEdges; the rendered HTML never has them,
// and a table rebuilt for them would lose the reader's place in it.
const isLiveOnlyAttribute = (name: string) =>
  name === SCROLL_START_ATTRIBUTE || name === SCROLL_END_ATTRIBUTE

/** True when `live` can stand for `next`: same kind and same attributes. */
const sameShell = (live: ChildNode, next: ChildNode) => {
  if (live.nodeType !== next.nodeType || live.nodeName !== next.nodeName)
    return false
  if (live.nodeType !== ELEMENT_NODE) return true
  const liveElement = live as Element
  const nextElement = next as Element
  const names = liveElement
    .getAttributeNames()
    .filter((name) => !isLiveOnlyAttribute(name))
  if (names.length !== nextElement.attributes.length) return false
  return names.every((name) => {
    const value = nextElement.getAttribute(name)
    if (value === null) return false
    const current = liveElement.getAttribute(name)!
    return name === "class"
      ? liveOnlyClass(liveElement, current) ===
          liveOnlyClass(liveElement, value)
      : current === value
  })
}

/** Turn `live` into `next`'s content, keeping every node that still fits. */
const morph = (live: ChildNode, next: ChildNode) => {
  if (live.nodeType === ELEMENT_NODE) {
    morphChildren(live, Array.from(next.childNodes))
    return
  }
  const current = live as CharacterData
  const data = (next as CharacterData).data
  if (current.data === data) return
  // Appending keeps a reader's selection inside the text that was there.
  if (data.startsWith(current.data))
    current.appendData(data.slice(current.data.length))
  else current.data = data
}

const morphChildren = (parent: ChildNode, next: readonly ChildNode[]) => {
  const live = Array.from(parent.childNodes)
  next.forEach((node, index) => {
    const current = live[index]
    if (!current) parent.appendChild(node)
    else if (sameShell(current, node)) morph(current, node)
    else current.replaceWith(node)
  })
  for (const node of live.slice(next.length)) node.remove()
}

/**
 * Make `container`'s children the concatenation of `next` blocks' HTML,
 * reusing the nodes of every block whose HTML is unchanged at its index.
 * Returns the placement to pass back on the next call. The container must
 * not be written by anyone else in between.
 */
export function patchMarkdownBlocks(
  container: HTMLElement,
  placed: readonly PlacedBlock[],
  next: readonly string[]
): PlacedBlock[] {
  // A placement that no longer matches the container (first call, or someone
  // replaced its children) is rebuilt from scratch.
  const intact = placed.every((block) =>
    block.nodes.every((node) => node.parentNode === container)
  )
  if (!intact) {
    container.replaceChildren()
    placed = []
  }
  const result: PlacedBlock[] = []
  // The last node of the blocks already placed; new nodes go right after it.
  let after: ChildNode | null = null
  for (let index = 0; index < next.length; index += 1) {
    const html = next[index]!
    const previous = placed[index]
    if (previous && previous.html === html) {
      result.push(previous)
      after = previous.nodes.at(-1) ?? after
      continue
    }
    const rows = previous && addedTableRows.get(html)
    if (
      previous &&
      rows &&
      rows.base === previous.html &&
      appendTableRows(previous.nodes, rows.rows)
    ) {
      result.push({ html, nodes: previous.nodes })
      after = previous.nodes.at(-1) ?? after
      continue
    }
    const fresh = nodesFor(html)
    const old = previous?.nodes ?? []
    const nodes = fresh.map((node, at) => {
      const current = old[at]
      if (current && sameShell(current, node)) {
        morph(current, node)
        return current
      }
      return node
    })
    // Every old node that was not kept leaves; the block's nodes then go in
    // order after the previous block's (a kept node is moved only if a new
    // node now comes before it).
    for (const node of old) if (!nodes.includes(node)) node.remove()
    let before: ChildNode | null = after
      ? after.nextSibling
      : container.firstChild
    for (const node of nodes) {
      if (node !== before) container.insertBefore(node, before)
      before = node.nextSibling
    }
    result.push({ html, nodes })
    after = nodes.at(-1) ?? after
  }
  for (const block of placed.slice(next.length))
    for (const node of block.nodes) node.remove()
  return result
}

/** A small LRU for rendered block HTML, keyed by whatever decides it. */
export class BlockHtmlCache {
  private readonly entries = new Map<string, string>()
  constructor(private readonly limit = 2000) {}

  get(key: string, render: () => string): string {
    const hit = this.entries.get(key)
    if (hit !== undefined) {
      this.entries.delete(key)
      this.entries.set(key, hit)
      return hit
    }
    const html = render()
    this.entries.set(key, html)
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    return html
  }

  /** The cached HTML for `key`, if any, without rendering or reordering. */
  peek(key: string): string | undefined {
    return this.entries.get(key)
  }

  clear() {
    this.entries.clear()
  }
}
