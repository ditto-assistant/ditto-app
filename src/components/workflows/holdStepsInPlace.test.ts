import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { holdStepsInPlace } from "./holdStepsInPlace"

// jsdom has no layout: the list sits `above` px into the form, and the form
// scrolls inside a 600px tall page.
let above = 400
let folded = false
let layoutChanged = () => {}
let stop = () => {}
let scroller: HTMLElement
let form: HTMLElement
let steps: HTMLElement
let field: HTMLTextAreaElement
let outside: HTMLInputElement

const rect = (top: number, height = 0) =>
  ({ top, bottom: top + height }) as DOMRect
const listTop = () => steps.getBoundingClientRect().top

beforeEach(() => {
  above = 400
  folded = false
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        layoutChanged = callback
      }
      observe() {}
      disconnect() {}
    }
  )
  document.body.innerHTML = `
    <div style="overflow-y: auto"><form>
      <input /><div><textarea></textarea></div>
    </form></div>`
  scroller = document.querySelector("div")!
  form = document.querySelector("form")!
  outside = document.querySelector("input")!
  steps = form.querySelector("div")!
  field = document.querySelector("textarea")!
  Object.defineProperty(scroller, "scrollHeight", { value: 3000 })
  Object.defineProperty(scroller, "clientHeight", { value: 600 })
  scroller.getBoundingClientRect = () => rect(0, 600)
  form.getBoundingClientRect = () => rect(-scroller.scrollTop)
  steps.getBoundingClientRect = () => rect(above - scroller.scrollTop)
  steps.getClientRects = () =>
    (folded ? [] : [rect(0)]) as unknown as DOMRectList
  scroller.scrollTop = 200
  stop = holdStepsInPlace(form, () => steps)
})
afterEach(() => {
  stop()
  document.body.innerHTML = ""
  vi.unstubAllGlobals()
})

describe("holdStepsInPlace", () => {
  it("keeps the list still as sections come and go above it", () => {
    field.focus()
    above = 484
    layoutChanged()
    expect(listTop()).toBe(200)
    above = 716
    layoutChanged()
    expect(listTop()).toBe(200)
    above = 400
    layoutChanged()
    expect(listTop()).toBe(200)
    expect(scroller.scrollTop).toBe(200)
  })

  it("does not correct twice when the browser scrolled to the caret first", () => {
    field.focus()
    field.dispatchEvent(new Event("beforeinput", { bubbles: true }))
    above = 716
    scroller.scrollTop = 450
    layoutChanged()
    expect(listTop()).toBe(200)
  })

  it("leaves the page alone when the person is not in the steps", () => {
    outside.focus()
    above = 484
    layoutChanged()
    expect(scroller.scrollTop).toBe(200)
  })

  it("leaves the page alone when the list is scrolled out below", () => {
    above = 1000
    field.focus()
    above = 1100
    layoutChanged()
    expect(scroller.scrollTop).toBe(200)
  })

  it("starts afresh when the list unfolds", () => {
    field.focus()
    folded = true
    layoutChanged()
    folded = false
    above = 700
    layoutChanged()
    expect(scroller.scrollTop).toBe(200)
  })
})
