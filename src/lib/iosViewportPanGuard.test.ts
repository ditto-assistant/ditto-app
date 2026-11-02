import { afterEach, describe, expect, it } from "vitest"

import { canScrollFor, touchCanScroll } from "./iosViewportPanGuard"

const scroller = (opts: {
  scrollTop: number
  scrollHeight: number
  clientHeight: number
  reversed?: boolean
}) => {
  const el = document.createElement("div")
  el.style.overflowY = "auto"
  if (opts.reversed) {
    el.style.display = "flex"
    el.style.flexDirection = "column-reverse"
  }
  Object.defineProperty(el, "scrollHeight", { value: opts.scrollHeight })
  Object.defineProperty(el, "clientHeight", { value: opts.clientHeight })
  Object.defineProperty(el, "scrollTop", { value: opts.scrollTop })
  document.body.appendChild(el)
  return el
}

afterEach(() => {
  document.body.innerHTML = ""
})

describe("canScrollFor", () => {
  it("normal scroller: blocks at its top and bottom edges only", () => {
    const atTop = scroller({
      scrollTop: 0,
      scrollHeight: 1000,
      clientHeight: 400,
    })
    expect(canScrollFor(atTop, "down")).toBe(false)
    expect(canScrollFor(atTop, "up")).toBe(true)
    const atBottom = scroller({
      scrollTop: 600,
      scrollHeight: 1000,
      clientHeight: 400,
    })
    expect(canScrollFor(atBottom, "up")).toBe(false)
    expect(canScrollFor(atBottom, "down")).toBe(true)
  })

  it("column-reverse scroller: 0 is the bottom, -max the top", () => {
    const atLatest = scroller({
      scrollTop: 0,
      scrollHeight: 1000,
      clientHeight: 400,
      reversed: true,
    })
    expect(canScrollFor(atLatest, "up")).toBe(false)
    expect(canScrollFor(atLatest, "down")).toBe(true)
    const atOldest = scroller({
      scrollTop: -600,
      scrollHeight: 1000,
      clientHeight: 400,
      reversed: true,
    })
    expect(canScrollFor(atOldest, "down")).toBe(false)
    expect(canScrollFor(atOldest, "up")).toBe(true)
  })
})

describe("touchCanScroll", () => {
  it("finds a scrollable ancestor that can take the drag", () => {
    const feed = scroller({
      scrollTop: 300,
      scrollHeight: 1000,
      clientHeight: 400,
    })
    const row = document.createElement("p")
    feed.appendChild(row)
    expect(touchCanScroll(row, "down")).toBe(true)
    expect(touchCanScroll(row, "up")).toBe(true)
  })

  it("refuses a drag on chrome with no scroller under it", () => {
    const header = document.createElement("header")
    document.body.appendChild(header)
    expect(touchCanScroll(header, "down")).toBe(false)
  })
})
