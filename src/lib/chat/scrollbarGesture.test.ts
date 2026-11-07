import { describe, expect, it, vi } from "vitest"
import { isScrollbarPointerDown } from "./scrollbarGesture"

describe("isScrollbarPointerDown", () => {
  it("accepts a primary scrollbar press and rejects blank-area and secondary clicks", () => {
    const scroller = document.createElement("div")
    document.body.append(scroller)
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1200 },
      clientHeight: { value: 400 },
      offsetWidth: { value: 400 },
      clientWidth: { value: 390 },
    })
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 400,
      top: 0,
      bottom: 400,
      width: 400,
      height: 400,
    } as DOMRect)
    const test = (x: number, button: number) => {
      const event = new MouseEvent("pointerdown", {
        bubbles: true,
        button,
        clientX: x,
        clientY: 200,
      })
      let result = false
      scroller.addEventListener(
        "pointerdown",
        () => {
          result = isScrollbarPointerDown(event, scroller)
        },
        { once: true }
      )
      scroller.dispatchEvent(event)
      return result
    }
    expect(test(396, 0)).toBe(true)
    expect(test(200, 0)).toBe(false)
    expect(test(396, 1)).toBe(false)
    expect(test(396, 2)).toBe(false)
    scroller.remove()
  })
})
