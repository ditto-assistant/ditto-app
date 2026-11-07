// A streamed reply is markdown that grows at its end. Rendering it as one
// innerHTML string re-parses, re-sanitizes and rebuilds every block on every
// pass, so a long reply costs more per token the longer it gets, and every
// finished paragraph, table and code block is torn down and rebuilt while the
// reader looks at it (losing a text selection, restarting an image load).
//
// Here a source renders block by block: each top-level markdown block is
// rendered on its own (and cached by its source text), and the container's
// nodes are patched so a block whose HTML did not change keeps its DOM nodes.
// While a reply streams, only the block still being written changes.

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
    for (const node of previous?.nodes ?? []) node.remove()
    const nodes = nodesFor(html)
    const before: ChildNode | null = after
      ? after.nextSibling
      : container.firstChild
    for (const node of nodes) container.insertBefore(node, before)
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

  clear() {
    this.entries.clear()
  }
}
