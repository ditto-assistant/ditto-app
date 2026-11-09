import { afterEach, describe, expect, it, vi } from "vitest"
import { createLazyTurnMount } from "./lazyTurnMount"

afterEach(() => vi.unstubAllGlobals())

describe("lazy turn mount experiment", () => {
  it("observes pre-existing rows and mounts each at most once", () => {
    let callback!: IntersectionObserverCallback
    const observed = new Set<Element>()
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: IntersectionObserverCallback) {
          callback = cb
        }
        observe(el: Element) {
          observed.add(el)
        }
        unobserve(el: Element) {
          observed.delete(el)
        }
        disconnect() {
          observed.clear()
        }
      }
    )
    const registry = createLazyTurnMount()
    const row = document.createElement("div")
    const mount = vi.fn()
    registry.watch(row, mount)
    const cleanup = registry.attach(document.createElement("div"))
    expect(observed.has(row)).toBe(true)
    callback(
      [
        {
          target: row,
          isIntersecting: false,
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver
    )
    expect(mount).not.toHaveBeenCalled()
    callback(
      [
        {
          target: row,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver
    )
    callback(
      [
        {
          target: row,
          isIntersecting: true,
        } as unknown as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver
    )
    expect(mount).toHaveBeenCalledTimes(1)
    expect(observed.has(row)).toBe(false)
    cleanup()
  })

  it("mounts pending and later rows if the observer is unavailable", () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    const registry = createLazyTurnMount()
    const first = vi.fn()
    registry.watch(document.createElement("div"), first)
    registry.attach(document.createElement("div"))
    const second = vi.fn()
    registry.watch(document.createElement("div"), second)
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
  })

  it("fails open if the scroller cannot be found", () => {
    const registry = createLazyTurnMount()
    const first = vi.fn()
    registry.watch(document.createElement("div"), first)
    registry.failOpen()
    const second = vi.fn()
    registry.watch(document.createElement("div"), second)
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()
  })
})
