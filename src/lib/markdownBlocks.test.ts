import { describe, expect, it } from "vitest"
import {
  BlockHtmlCache,
  patchMarkdownBlocks,
  type PlacedBlock,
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
