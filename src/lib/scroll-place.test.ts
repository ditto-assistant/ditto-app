/// <reference lib="dom" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readScrollPlace, returnToScrollPlace } from "./scroll-place"

/** A scroller that, like a real one, can't go past its content. */
function scroller(max: number) {
  const element = document.createElement("div")
  const size = { max }
  let top = 0
  Object.defineProperty(element, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = Math.min(value, size.max)
    },
  })
  document.body.append(element)
  return { element, size }
}
const frames = (n: number) => vi.advanceTimersByTime(n * 17)

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"],
  })
})
afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe("scroll place", () => {
  it("returns once the page has filled in, then lets go", () => {
    const { element, size } = scroller(900)
    element.scrollTop = 700
    const inner = element.appendChild(document.createElement("p"))
    const place = readScrollPlace(inner)
    expect(place).toEqual([{ element, top: 700 }])

    size.max = 100
    element.scrollTop = 0
    returnToScrollPlace(place)
    frames(2)
    expect(element.scrollTop).toBe(100)
    size.max = 900
    frames(2)
    expect(element.scrollTop).toBe(700)
    element.scrollTop = 300
    frames(5)
    expect(element.scrollTop).toBe(300)
  })

  it("leaves the page alone once the reader scrolls it", () => {
    const { element, size } = scroller(100)
    returnToScrollPlace([{ element, top: 700 }])
    frames(2)
    document.dispatchEvent(new Event("wheel"))
    size.max = 900
    frames(5)
    expect(element.scrollTop).toBe(100)
  })
})
