import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FAR_ROW_MARGIN_PX, skipRowWhenFar } from "./farRows"

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void

const observers: {
  callback: Callback
  options: IntersectionObserverInit
  rows: Set<Element>
}[] = []

let resize = () => {}

function feed(count: number) {
  const scroller = document.createElement("div")
  scroller.className = "chat-scroll-view"
  const rows = Array.from({ length: count }, () => {
    const row = document.createElement("div")
    row.style.height = "120.5px"
    scroller.append(row)
    return row
  })
  document.body.append(scroller)
  return { scroller, rows }
}

const skipped = (row: HTMLElement) =>
  row.style.getPropertyValue("content-visibility")
const size = (row: HTMLElement) =>
  row.style.getPropertyValue("contain-intrinsic-block-size")

beforeEach(() => {
  observers.length = 0
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      entry
      constructor(callback: Callback, options: IntersectionObserverInit) {
        this.entry = { callback, options, rows: new Set<Element>() }
        observers.push(this.entry)
      }
      observe(row: Element) {
        this.entry.rows.add(row)
      }
      unobserve(row: Element) {
        this.entry.rows.delete(row)
      }
      disconnect() {
        this.entry.rows.clear()
      }
    }
  )
  resize = () => {}
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect() {
        resize = () => {}
      }
    }
  )
  vi.stubGlobal("CSS", { supports: () => true })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe("skipRowWhenFar", () => {
  it("shares one observer per scroller", () => {
    const { scroller, rows } = feed(3)
    rows.forEach(skipRowWhenFar)
    expect(observers).toHaveLength(1)
    expect(observers[0].options).toEqual({
      root: scroller,
      rootMargin: `${FAR_ROW_MARGIN_PX}px 0px`,
    })
    expect(observers[0].rows.size).toBe(3)
  })

  it("holds a far row at its exact height and frees it when near", () => {
    const { rows } = feed(1)
    skipRowWhenFar(rows[0])
    const { callback } = observers[0]
    callback([{ target: rows[0], isIntersecting: false }])
    expect(skipped(rows[0])).toBe("auto")
    expect(size(rows[0])).toBe("auto 120.5px")
    callback([{ target: rows[0], isIntersecting: true }])
    expect(skipped(rows[0])).toBe("")
    expect(size(rows[0])).toBe("")
  })

  it("leaves live, latest and hidden rows alone", () => {
    const { rows } = feed(3)
    rows.forEach(skipRowWhenFar)
    rows[0].setAttribute("data-streaming", "true")
    rows[1].setAttribute("data-latest-turn", "")
    rows[2].style.height = "auto"
    observers[0].callback(
      rows.map((target) => ({ target, isIntersecting: false }))
    )
    expect(rows.map(skipped)).toEqual(["", "", ""])
  })

  it("stops watching and clears the row on cleanup", () => {
    const { rows } = feed(1)
    const stop = skipRowWhenFar(rows[0])
    observers[0].callback([{ target: rows[0], isIntersecting: false }])
    stop()
    expect(observers[0].rows.size).toBe(0)
    expect(skipped(rows[0])).toBe("")
  })

  it("measures a skipped row again when its content changes", async () => {
    const { rows } = feed(1)
    const stop = skipRowWhenFar(rows[0])
    const { callback } = observers[0]
    const far = [{ target: rows[0], isIntersecting: false }]
    callback(far)
    rows[0].append("more")
    rows[0].style.height = "300px"
    await Promise.resolve()
    expect(skipped(rows[0])).toBe("")
    callback(far)
    expect(size(rows[0])).toBe("auto 300px")
    stop()
    rows[0].append("after cleanup")
    await Promise.resolve()
    expect(observers[0].rows.size).toBe(0)
  })

  it("frees skipped rows when the chat's width changes", () => {
    vi.useFakeTimers()
    const { scroller, rows } = feed(1)
    let width = 800
    Object.defineProperty(scroller, "clientWidth", { get: () => width })
    skipRowWhenFar(rows[0])
    const far = [{ target: rows[0], isIntersecting: false }]
    observers[0].callback(far)
    resize()
    expect(skipped(rows[0])).toBe("auto")
    width = 500
    resize()
    expect(skipped(rows[0])).toBe("")
    observers[0].rows.clear()
    vi.runAllTimers()
    expect(observers[0].rows.has(rows[0])).toBe(true)
    vi.useRealTimers()
  })

  it("does not read scroller.clientWidth synchronously on mount", () => {
    const { scroller, rows } = feed(1)
    let reads = 0
    Object.defineProperty(scroller, "clientWidth", {
      get: () => {
        reads += 1
        return 800
      },
    })
    skipRowWhenFar(rows[0])
    expect(reads).toBe(0)
  })

  it("does nothing outside a chat scroller or without browser support", () => {
    skipRowWhenFar(document.createElement("div"))
    vi.stubGlobal("CSS", { supports: () => false })
    skipRowWhenFar(feed(1).rows[0])
    expect(observers).toHaveLength(0)
  })
})
