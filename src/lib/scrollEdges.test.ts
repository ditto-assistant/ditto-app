import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { watchBottomEdge, watchSideEdges, watchTableEdges } from "./scrollEdges"

let observed: Element[] = []
let resize: (targets: Element[]) => void = () => {}
const disconnect = vi.fn()

beforeEach(() => {
  observed = []
  disconnect.mockClear()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: { target: Element }[]) => void) {
        resize = (targets) => callback(targets.map((target) => ({ target })))
      }
      observe = (element: Element) => observed.push(element)
      disconnect = disconnect
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

const setup = (scrollWidth: number) => {
  const container = document.createElement("div")
  container.innerHTML =
    "<table><thead><tr><th>a</th></tr></thead><tbody></tbody></table>"
  const table = container.querySelector("table")!
  // jsdom has no layout.
  Object.defineProperty(table, "clientWidth", { value: 400 })
  Object.defineProperty(table, "scrollWidth", {
    value: scrollWidth,
    writable: true,
  })
  return { container, table, edges: watchTableEdges(container) }
}
const marks = (table: Element) => [
  table.hasAttribute("data-scroll-start"),
  table.hasAttribute("data-scroll-end"),
]

describe("watchTableEdges", () => {
  it("marks the edges with more columns past them, following the scroll", () => {
    const { table, edges } = setup(1000)
    edges.sync()
    resize([table])
    expect(marks(table)).toEqual([false, true])

    table.scrollLeft = 300
    table.dispatchEvent(new Event("scroll"))
    expect(marks(table)).toEqual([true, true])

    table.scrollLeft = 600
    table.dispatchEvent(new Event("scroll"))
    expect(marks(table)).toEqual([true, false])
  })

  it("leaves a table that fits alone, and marks it once its columns grow", () => {
    const { table, edges } = setup(400)
    edges.sync()
    resize([table])
    expect(marks(table)).toEqual([false, false])

    Object.assign(table, { scrollWidth: 900 })
    resize([table.rows[0]!])
    expect(marks(table)).toEqual([false, true])
  })

  it("observes each table once, and stops with its container", () => {
    const { table, edges } = setup(1000)
    edges.sync()
    edges.sync()
    expect(observed).toEqual([table, table.rows[0]])

    edges.stop()
    table.dispatchEvent(new Event("scroll"))
    expect(disconnect).toHaveBeenCalled()
    expect(marks(table)).toEqual([false, false])
  })
})

describe("watchSideEdges", () => {
  it("marks the edges a row goes on past, as it scrolls and gains items", async () => {
    const row = document.createElement("div")
    // jsdom has no layout.
    Object.defineProperty(row, "clientWidth", { value: 340 })
    Object.defineProperty(row, "scrollWidth", { value: 340, writable: true })
    const stop = watchSideEdges(row)
    expect(marks(row)).toEqual([false, false])

    Object.assign(row, { scrollWidth: 476 })
    row.append(document.createElement("button"))
    await Promise.resolve()
    expect(marks(row)).toEqual([false, true])

    row.scrollLeft = 136
    row.dispatchEvent(new Event("scroll"))
    expect(marks(row)).toEqual([true, false])

    stop()
    row.scrollLeft = 0
    row.dispatchEvent(new Event("scroll"))
    expect(marks(row)).toEqual([true, false])
  })
})

describe("watchBottomEdge", () => {
  it("marks a box while its content goes on below, until stopped", () => {
    const box = document.createElement("div")
    const content = box.appendChild(document.createElement("div"))
    // jsdom has no layout.
    Object.assign(box, { scrollTop: 0 })
    Object.defineProperty(box, "clientHeight", { value: 288 })
    Object.defineProperty(box, "scrollHeight", { value: 288, writable: true })
    const stop = watchBottomEdge(box, content)
    const marked = () => box.hasAttribute("data-scroll-end")
    expect(marked()).toBe(false)
    expect(observed).toEqual([box, content])

    Object.assign(box, { scrollHeight: 500 })
    resize([content])
    expect(marked()).toBe(true)

    box.scrollTop = 212
    box.dispatchEvent(new Event("scroll"))
    expect(marked()).toBe(false)

    stop()
    box.scrollTop = 0
    box.dispatchEvent(new Event("scroll"))
    expect(marked()).toBe(false)
    expect(disconnect).toHaveBeenCalled()
  })

  it("watches rows coming and going when nothing wraps them", async () => {
    const box = document.createElement("div")
    Object.defineProperty(box, "clientHeight", { value: 288 })
    Object.defineProperty(box, "scrollHeight", { value: 288, writable: true })
    const stop = watchBottomEdge(box)
    expect(observed).toEqual([box])

    Object.assign(box, { scrollHeight: 500 })
    box.append(document.createElement("div"))
    await Promise.resolve()
    expect(box.hasAttribute("data-scroll-end")).toBe(true)
    stop()
  })
})
