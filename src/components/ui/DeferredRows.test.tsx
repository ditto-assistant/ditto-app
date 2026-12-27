import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render } from "@solidjs/testing-library"
import { flush, For } from "solid-js"
import { createDeferredRows } from "./DeferredRows"

const idle: (() => void)[] = []
vi.mock("@/lib/whenIdle", () => ({
  whenIdle: (run: () => void) => idle.push(run),
}))

let intersect: (rows: Element[]) => void
const disconnect = vi.fn()

function List(props: { count: number }) {
  let scroller: HTMLDivElement | undefined
  const DeferredRow = createDeferredRows({
    scroller: () => scroller,
    rowHeight: 100,
  })
  return (
    <div ref={(el) => (scroller = el)} data-testid="list">
      <For each={Array.from({ length: props.count }, (_, i) => i)}>
        {(row, index) => (
          <DeferredRow index={index()}>
            <button>{`Row ${row}`}</button>
          </DeferredRow>
        )}
      </For>
    </div>
  )
}

const drawn = (list: HTMLElement) =>
  [...list.querySelectorAll("button")].map((row) => row.textContent)

describe("createDeferredRows", () => {
  beforeEach(() => {
    idle.length = 0
    disconnect.mockClear()
    vi.stubGlobal("innerHeight", 300)
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        root: Element | null
        constructor(
          notify: (entries: object[]) => void,
          options: { root: Element | null }
        ) {
          this.root = options.root
          intersect = (rows) =>
            notify(rows.map((target) => ({ target, isIntersecting: true })))
        }
        observe() {}
        unobserve() {}
        disconnect = disconnect
      }
    )
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it("draws a screenful, holds the others' places, then fills them in when idle", () => {
    const { getByTestId } = render(() => <List count={6} />)
    const list = getByTestId("list")
    expect(drawn(list)).toEqual(["Row 0", "Row 1", "Row 2"])
    expect(list.children).toHaveLength(6)
    expect((list.children[5] as HTMLElement).style.height).toBe("100px")

    idle.shift()?.()
    flush()
    expect(drawn(list)).toHaveLength(4)
    while (idle.length > 0) {
      idle.shift()?.()
      flush()
    }
    expect(drawn(list)).toEqual([0, 1, 2, 3, 4, 5].map((n) => `Row ${n}`))
  })

  it("draws a row at once when it comes near the view", () => {
    const { getByTestId } = render(() => <List count={6} />)
    const list = getByTestId("list")
    intersect([list.children[5]])
    flush()
    expect(drawn(list)).toEqual(["Row 0", "Row 1", "Row 2", "Row 5"])
  })

  it("stops when the list goes away", () => {
    const { unmount } = render(() => <List count={6} />)
    unmount()
    expect(disconnect).toHaveBeenCalled()
    idle.shift()?.()
    expect(idle).toHaveLength(0)
  })

  it("draws everything where rows cannot be watched", () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    const { getByTestId } = render(() => <List count={6} />)
    expect(drawn(getByTestId("list"))).toHaveLength(6)
  })
})
