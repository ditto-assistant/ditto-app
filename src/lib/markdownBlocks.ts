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

/** True when `live` can stand for `next`: same kind and same attributes. */
const sameShell = (live: ChildNode, next: ChildNode) => {
  if (live.nodeType !== next.nodeType || live.nodeName !== next.nodeName)
    return false
  if (live.nodeType !== ELEMENT_NODE) return true
  const liveElement = live as Element
  const nextElement = next as Element
  const names = liveElement.getAttributeNames()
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

  clear() {
    this.entries.clear()
  }
}
