import { Marked, marked, type Token, type TokenizerExtension } from "marked"
import { describe, expect, it } from "vitest"
import {
  BlockHtmlCache,
  lexBlocks,
  patchMarkdownBlocks,
  type PlacedBlock,
  spliceTableRows,
} from "./markdownBlocks"

const render = (
  container: HTMLElement,
  placed: PlacedBlock[],
  next: string[]
) => patchMarkdownBlocks(container, placed, next)

describe("patchMarkdownBlocks", () => {
  it("renders the concatenation of the blocks", () => {
    const container = document.createElement("div")
    render(container, [], ["<p>a</p>\n", "<ul><li>b</li></ul>\n"])
    expect(container.innerHTML).toBe("<p>a</p>\n<ul><li>b</li></ul>\n")
  })

  it("keeps the nodes of every unchanged block while the last one grows", () => {
    const container = document.createElement("div")
    let placed = render(container, [], ["<p>one</p>", "<p>tw</p>"])
    const first = container.firstChild
    placed = render(container, placed, ["<p>one</p>", "<p>two</p>"])
    expect(container.firstChild).toBe(first)
    placed = render(container, placed, [
      "<p>one</p>",
      "<p>two</p>",
      "<h2>three</h2>",
    ])
    expect(container.firstChild).toBe(first)
    expect(container.innerHTML).toBe("<p>one</p><p>two</p><h2>three</h2>")
    const second = container.childNodes[1]
    render(container, placed, ["<p>one</p>", "<p>two</p>", "<h2>three!</h2>"])
    expect(container.childNodes[1]).toBe(second)
  })

  it("replaces a changed block in place and drops removed blocks", () => {
    const container = document.createElement("div")
    let placed = render(container, [], ["<p>a</p>", "<p>b</p>", "<p>c</p>"])
    const [a, , c] = Array.from(container.childNodes)
    placed = render(container, placed, ["<p>a</p>", "<p>B</p>", "<p>c</p>"])
    expect(container.innerHTML).toBe("<p>a</p><p>B</p><p>c</p>")
    expect(container.childNodes[0]).toBe(a)
    expect(container.childNodes[2]).toBe(c)
    render(container, placed, ["<p>a</p>"])
    expect(container.innerHTML).toBe("<p>a</p>")
  })

  it("places blocks that render no nodes without losing order", () => {
    const container = document.createElement("div")
    let placed = render(container, [], ["", "<p>a</p>", "", "<p>b</p>"])
    expect(container.innerHTML).toBe("<p>a</p><p>b</p>")
    placed = render(container, placed, ["<hr>", "<p>a</p>", "<p>x</p>", ""])
    expect(container.innerHTML).toBe("<hr><p>a</p><p>x</p>")
  })

  it("rebuilds when someone else replaced the children", () => {
    const container = document.createElement("div")
    const placed = render(container, [], ["<p>a</p>"])
    container.innerHTML = "<p>stale</p>"
    render(container, placed, ["<p>a</p>", "<p>b</p>"])
    expect(container.innerHTML).toBe("<p>a</p><p>b</p>")
  })
})

describe("patchMarkdownBlocks in-place updates", () => {
  it("keeps a table whose hidden columns are marked while it grows", () => {
    const table = (rows: string) =>
      `<table><tbody><tr><td>1</td></tr>${rows}</tbody></table>`
    const container = document.createElement("div")
    const placed = render(container, [], [table("")])
    const live = container.querySelector("table")!
    live.setAttribute("data-scroll-start", "")
    live.setAttribute("data-scroll-end", "")
    render(container, placed, [table("<tr><td>2</td></tr>")])
    expect(container.querySelector("table")).toBe(live)
    expect(live.rows.length).toBe(2)
    expect(live.hasAttribute("data-scroll-end")).toBe(true)
  })

  it("grows a streaming code block's text without replacing its elements", () => {
    const container = document.createElement("div")
    const code = (text: string) =>
      `<div class="code-block-wrapper"><button class="copy-button">c</button><pre><code class="language-ts">${text}</code></pre></div>`
    let placed = render(container, [], ["<p>intro</p>", code("const a")])
    const wrapper = container.querySelector(".code-block-wrapper")
    const text = container.querySelector("code")!.firstChild
    placed = render(container, placed, ["<p>intro</p>", code("const a = 1\n")])
    render(container, placed, ["<p>intro</p>", code("const a = 1\nconst b")])
    expect(container.querySelector(".code-block-wrapper")).toBe(wrapper)
    expect(container.querySelector("code")!.firstChild).toBe(text)
    expect(text!.textContent).toBe("const a = 1\nconst b")
    expect(container.innerHTML).toBe(
      "<p>intro</p>" + code("const a = 1\nconst b")
    )
  })

  it("replaces only the elements whose kind or attributes changed", () => {
    const container = document.createElement("div")
    let placed = render(
      container,
      [],
      ['<p>see <a href="https://a.example">a</a> and <em>b</em></p>']
    )
    const paragraph = container.querySelector("p")
    const emphasis = container.querySelector("em")
    const link = container.querySelector("a")
    placed = render(container, placed, [
      '<p>see <a href="https://b.example">a</a> and <em>bc</em> d</p>',
    ])
    expect(container.querySelector("p")).toBe(paragraph)
    expect(container.querySelector("em")).toBe(emphasis)
    expect(container.querySelector("a")).not.toBe(link)
    render(container, placed, ["<h2>see</h2>"])
    expect(container.innerHTML).toBe("<h2>see</h2>")
  })

  it("keeps a loaded image visible while the paragraph around it grows", () => {
    const container = document.createElement("div")
    const html = (tail: string) =>
      `<p><img src="https://example.com/a.png" class="markdown-image"> ${tail}</p>`
    const placed = render(container, [], [html("one")])
    const image = container.querySelector("img")!
    image.classList.add("loaded")
    render(container, placed, [html("one two")])
    expect(container.querySelector("img")).toBe(image)
    expect(image.className).toBe("markdown-image loaded")
    expect(container.querySelector("p")!.textContent).toBe(" one two")
  })

  it("matches the joined HTML after every pass of a growing reply", () => {
    const reply = [
      "<h1>Plan</h1>",
      "<p>First <strong>bold</strong> line<br>second</p>",
      "<ul><li>one</li><li>two <code>x</code></li></ul>",
      "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>",
      "<pre><code>let a = 1\nlet b = 2\n</code></pre>",
      "<blockquote><p>quoted</p></blockquote>",
    ]
    const container = document.createElement("div")
    let placed: PlacedBlock[] = []
    for (let block = 0; block < reply.length; block += 1) {
      const full = reply[block]!
      for (let cut = 1; cut <= full.length; cut += 7) {
        const template = document.createElement("template")
        template.innerHTML = full.slice(0, cut)
        const next = [...reply.slice(0, block), template.innerHTML]
        placed = render(container, placed, next)
        expect(container.innerHTML).toBe(next.join(""))
      }
    }
  })
})

describe("BlockHtmlCache", () => {
  it("renders a key once and evicts the least recently used", () => {
    const cache = new BlockHtmlCache(2)
    let renders = 0
    const html = (key: string) =>
      cache.get(key, () => {
        renders += 1
        return key.toUpperCase()
      })
    expect(html("a")).toBe("A")
    expect(html("a")).toBe("A")
    html("b")
    html("a")
    html("c")
    expect(renders).toBe(3)
    html("b")
    expect(renders).toBe(4)
  })
})

describe("lexBlocks", () => {
  // Every block construct whose lexing touches the inline queue in its own
  // way: paragraph continuation, a definition merged into a paragraph, task
  // lists (their source is rewritten in the queue), nested lists, table cells.
  const corpus = [
    "# Title\n\nA *para*\ncontinued **here** and `code`.\n\nAnother https://example.com",
    "Setext\n===\n\n---\n\n> quote with _em_\n> > nested [link](https://a.b)",
    "- one\n- two\n  - nested **b**\n\n- loose\n\n1. first\n2. second",
    "- [ ] task *a*\n- [x] done ~~b~~\n\n  more text",
    "| a | b |\n| :-- | --: |\n| *1* | `2` |\n| [3](https://c.d) | 4 |",
    "```ts\nconst a = 1\n```\n\n    indented\n    code\n\n<div>\nblock html\n</div>\n\ninline <b>html</b> here",
    'Uses [ref][r] and [r].\n[r]: https://example.com\n\n[s]: https://s.t "Title"\n\nAnd [s].',
    "line one\r\nline two\r\n\r\nthird",
  ]

  it("lexes the same tokens as marked.lexer once every block is lexed", () => {
    for (const options of [
      marked.defaults,
      { ...marked.defaults, breaks: true },
    ])
      for (const source of corpus) {
        const { blocks, lexInline } = lexBlocks(source, options)
        blocks.forEach((_, index) => lexInline(index))
        expect(blocks).toEqual(marked.lexer(source, options))
        expect(blocks.links).toEqual(marked.lexer(source, options).links)
      }
  })

  it("lexes inline work an inline extension queues while it runs", () => {
    // [[text]] wraps inline markdown, lexed through the inline queue.
    const wrap: TokenizerExtension = {
      name: "wrap",
      level: "inline",
      start: (src) => src.indexOf("[["),
      tokenizer(src) {
        const match = /^\[\[([^\]]+)\]\]/.exec(src)
        if (!match) return undefined
        return {
          type: "wrap",
          raw: match[0],
          tokens: this.lexer.inline(match[1]!),
        }
      },
    }
    const options = new Marked({ extensions: [wrap] }).defaults
    const source = "A [[**bold** wrap]] here.\n\n- [[*item*]]"
    const { blocks, lexInline } = lexBlocks(source, options)
    blocks.forEach((_, index) => lexInline(index))
    expect(blocks).toEqual(new Marked({ extensions: [wrap] }).lexer(source))
  })

  it("lexes inline work queued around the wrapped inline call", () => {
    // [[text]] queues nested inline work; ::: blocks put their text on the
    // queue directly, so that entry has no recorded owner.
    const wrap: TokenizerExtension = {
      name: "wrap",
      level: "inline",
      start: (src) => src.indexOf("[["),
      tokenizer(src) {
        const match = /^\[\[([^\]]+)\]\]/.exec(src)
        if (!match) return undefined
        return {
          type: "wrap",
          raw: match[0],
          tokens: this.lexer.inline(match[1]!),
        }
      },
    }
    const note: TokenizerExtension = {
      name: "note",
      level: "block",
      tokenizer(src) {
        const match = /^:::(.+)(?:\n|$)/.exec(src)
        if (!match) return undefined
        const tokens: Token[] = []
        this.lexer.inlineQueue.push({ src: match[1]!, tokens })
        return { type: "note", raw: match[0], tokens }
      },
    }
    const source = "Before.\n\n:::A [[*nested* note]] here\n\nAfter **bold**."
    const lexed = lexBlocks(
      source,
      new Marked({ extensions: [wrap, note] }).defaults
    )
    lexed.blocks.forEach((_, index) => lexed.lexInline(index))
    expect(lexed.blocks).toEqual(
      new Marked({ extensions: [wrap, note] }).lexer(source)
    )
  })

  it("leaves a block's inline tokens unlexed until it is asked for", () => {
    const source = "First **one**.\n\n| a |\n| - |\n| *b* |\n\n- item _c_"
    const { blocks, lexInline } = lexBlocks(source, marked.defaults)
    const full = marked.lexer(source)
    const types = blocks.map((block) => block.type)
    expect(types).toEqual(full.map((block) => block.type))
    const table = types.indexOf("table")
    lexInline(table)
    expect(blocks[table]).toEqual(full[table])
    expect(blocks[0]).not.toEqual(full[0])
    expect(blocks.at(-1)).not.toEqual(full.at(-1))
    // Asking twice lexes once.
    lexInline(table)
    expect(blocks[table]).toEqual(full[table])
  })

  it("starts each block from a clean inline state", () => {
    // marked lexes "a < b" after an unclosed <code> as raw, unescaped text.
    const source = "Opens <code>here\n\na < b and www.example.com"
    const { blocks, lexInline } = lexBlocks(source, marked.defaults)
    lexInline(0)
    lexInline(2)
    expect(blocks[2]).toEqual(marked.lexer("a < b and www.example.com")[0])
  })
})

describe("spliceTableRows", () => {
  const table = (rows: string) =>
    `<table>\n<thead>\n<tr>\n<th>a</th>\n</tr>\n</thead>\n<tbody>${rows}</tbody></table>\n`
  const added = (rows: string) =>
    `<table>\n<thead>\n<tr>\n</tr>\n</thead>\n<tbody>${rows}</tbody></table>\n`
  const row = (text: string) => `<tr>\n<td>${text}</td>\n</tr>\n`

  it("puts the new rows at the end of the table body", () => {
    expect(spliceTableRows(table(row("1")), added(row("2") + row("3")))).toBe(
      table(row("1") + row("2") + row("3"))
    )
  })

  it("appends only the new rows to the table on screen", () => {
    const container = document.createElement("div")
    const before = table(row("1"))
    let placed = render(container, [], ["<p>intro</p>", before])
    const firstRow = container.querySelector("tbody tr")!
    // Marks the row on screen: rebuilding or morphing it would drop this.
    firstRow.setAttribute("data-live", "")
    const after = spliceTableRows(before, added(row("2") + row("3")))!
    placed = render(container, placed, ["<p>intro</p>", after])
    expect(container.querySelector("tbody tr")).toBe(firstRow)
    expect(firstRow.hasAttribute("data-live")).toBe(true)
    firstRow.removeAttribute("data-live")
    expect(container.innerHTML).toBe(`<p>intro</p>${after}`)
    // Not what is on screen: the table is patched as any other block.
    render(container, placed, [
      "<p>intro</p>",
      spliceTableRows(table(row("9")), added(row("2")))!,
    ])
    expect(container.querySelectorAll("tbody tr")).toHaveLength(2)
    expect(container.querySelector("tbody td")).toHaveTextContent("9")
  })

  it("refuses anything not shaped as a table and its new rows", () => {
    expect(spliceTableRows(table(row("1")), `<p>x</p>${added(row("2"))}`)).toBe(
      undefined
    )
    expect(spliceTableRows(table(row("1")), `${added(row("2"))}<p>x</p>`)).toBe(
      undefined
    )
    expect(spliceTableRows(`${table(row("1"))}<p>x</p>`, added(row("2")))).toBe(
      undefined
    )
    expect(
      spliceTableRows(table(row("1")), added(row(added(row("nested")))))
    ).toBe(undefined)
    for (const tag of ["<thead>", "<tfoot>", "<caption>", "</tbody>", "<col>"])
      expect(
        spliceTableRows(table(row("1")), added(row("2") + tag + row("3")))
      ).toBe(undefined)
  })
})
