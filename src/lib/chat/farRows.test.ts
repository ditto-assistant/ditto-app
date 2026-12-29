import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  FAR_ROW_MARGIN_PX,
  readableText,
  skipRowWhenFar,
  wakeRow,
} from "./farRows"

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
    row.className = "message-pair"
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
    rows.forEach((row) => skipRowWhenFar(row))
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
    rows.forEach((row) => skipRowWhenFar(row))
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

describe("parking far rows", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** One far row, given time to be parked, with what its owner was told. */
  function farRow(prepare: (row: HTMLElement) => void = () => {}) {
    const { scroller, rows } = feed(1)
    const row = rows[0]
    const told: boolean[] = []
    const stop = skipRowWhenFar(row, (parked) => told.push(parked))
    prepare(row)
    observers[0].callback([{ target: row, isIntersecting: false }])
    vi.runAllTimers()
    return { scroller, row, told, stop }
  }

  it("drops a far row's contents at its exact height, and draws it when near", () => {
    const { row, told } = farRow()
    expect(told).toEqual([true])
    expect(row.style.height).toBe("120.5px")
    expect(skipped(row)).toBe("")
    observers[0].callback([{ target: row, isIntersecting: false }])
    expect(skipped(row)).toBe("")
    observers[0].callback([{ target: row, isIntersecting: true }])
    expect(told).toEqual([true, false])
    expect(row.style.height).toBe("")
  })

  it("measures a whole batch before emptying any of it", () => {
    const { rows } = feed(3)
    const steps: string[] = []
    rows.forEach((row) => skipRowWhenFar(row, () => steps.push("empty")))
    observers[0].callback(
      rows.map((target) => ({ target, isIntersecting: false }))
    )
    const read = window.getComputedStyle
    vi.stubGlobal("getComputedStyle", (row: Element) => {
      steps.push("measure")
      return read(row)
    })
    vi.advanceTimersByTime(1000)
    // Alternating would lay the chat out once per row.
    expect(steps).toEqual([
      ...rows.map(() => "measure"),
      ...rows.map(() => "empty"),
    ])
  })

  it("draws a row again on request, once", () => {
    const { row, told } = farRow()
    wakeRow(row)
    wakeRow(row)
    expect(told).toEqual([true, false])
  })

  it("draws a parked row in view as soon as the reader jumps to it", () => {
    const { scroller, row, told } = farRow()
    const box = (top: number, bottom: number) => () =>
      ({ top, bottom }) as DOMRect
    scroller.getBoundingClientRect = box(0, 800)
    row.getBoundingClientRect = box(-900, -100)
    scroller.scrollTop = -3000
    scroller.dispatchEvent(new Event("scroll"))
    expect(told).toEqual([true])
    row.getBoundingClientRect = box(-100, 700)
    scroller.scrollTop = -6000
    scroller.dispatchEvent(new Event("scroll"))
    expect(told).toEqual([true, false])
  })

  it.each<[string, (row: HTMLElement) => void]>([
    ["was used", (row) => row.click()],
    [
      "holds focus",
      (row) => {
        row.tabIndex = -1
        row.focus()
      },
    ],
    [
      "has something open",
      (row) => {
        row.innerHTML = '<button aria-expanded="true"></button>'
      },
    ],
    [
      "plays media",
      (row) => {
        row.innerHTML = "<audio></audio>"
      },
    ],
    [
      "has selected text",
      (row) => {
        row.textContent = "words"
        document.getSelection()!.selectAllChildren(row)
      },
    ],
  ])("keeps a row that %s", (_, prepare) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "performance"] })
    const { scroller, rows } = feed(1)
    const told: boolean[] = []
    const stop = skipRowWhenFar(rows[0], (parked) => told.push(parked))
    prepare(rows[0])
    observers[0].callback([{ target: rows[0], isIntersecting: false }])
    vi.advanceTimersByTime(5000)
    expect(told).toEqual([])
    stop()
    document.getSelection()?.removeAllRanges()
    scroller.remove()
  })

  it("tells nothing to a row that is gone", () => {
    const { rows } = feed(1)
    const told: boolean[] = []
    const stop = skipRowWhenFar(rows[0], (parked) => told.push(parked))
    observers[0].callback([{ target: rows[0], isIntersecting: false }])
    stop()
    vi.runAllTimers()
    expect(told).toEqual([])
  })

  it("ignores queued IntersectionObserver entries for an unmounted row while siblings remain watched", () => {
    const { rows } = feed(2)
    const stop0 = skipRowWhenFar(rows[0], () => {})
    const stop1 = skipRowWhenFar(rows[1], () => {})

    // Unmount row 0 while row 1 keeps the shared scroller watch active.
    stop0()

    // Deliver a stale IntersectionObserver entry that was queued before unobserve.
    observers[0].callback([{ target: rows[0], isIntersecting: false }])
    expect(skipped(rows[0])).toBe("")
    expect(size(rows[0])).toBe("")

    stop1()
  })

  it("clears inline parked height on cleanup without invoking setParked(false)", () => {
    const { row, told, stop } = farRow()
    expect(row.style.height).toBe("120.5px")
    stop()
    expect(row.style.height).toBe("")
    expect(told).toEqual([true])
  })
})

it("reads a row's words without its icons and styles", () => {
  const row = document.createElement("div")
  row.innerHTML =
    "<style>.a{}</style><p>One\n two</p><svg><title>icon</title></svg><p>three</p>"
  expect(readableText(row)).toBe("One two three")
})
