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
