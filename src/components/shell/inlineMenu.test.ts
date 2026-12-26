import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAgentRowFitting } from "./inlineMenu"

const FULL = 60
const COMPACT = 34
const ABOVE = 200
const CARD = 50

/** A home pane with ten agent rows, laid out by hand: jsdom has no layout. */
function mountHome({ rowsEnd = true } = {}) {
  document.body.innerHTML = `
    <div class="studio-panel-home">
      <div class="studio-sidebar-scroll">
        <div class="bot-primary__sticky"></div>
        ${'<div class="bot-row"></div>'.repeat(10)}
        ${rowsEnd ? '<div class="bot-rows-end"></div>' : ""}
      </div>
    </div>`
  const home = document.querySelector<HTMLElement>(".studio-panel-home")!
  const list = home.querySelector<HTMLElement>(".studio-sidebar-scroll")!
  const card = home.querySelector<HTMLElement>(".bot-primary__sticky")!
  Object.defineProperty(card, "offsetHeight", { value: CARD })
  list.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
  const rows = [...home.querySelectorAll<HTMLElement>(".bot-row")]
  const topOf = (index: number) =>
    ABOVE +
    index * (home.hasAttribute("data-compact-agents") ? COMPACT : FULL) -
    list.scrollTop
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => ({ top: topOf(index) }) as DOMRect
  })
  return { home, list, topOf }
}

describe("createAgentRowFitting", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ""
  })

  it("keeps what is above the agents in view", () => {
    const { home, list } = mountHome()
    const fit = createAgentRowFitting(() => home)
    fit(true)
    expect(home.hasAttribute("data-compact-agents")).toBe(true)
    expect(list.scrollTop).toBe(0)
    fit(false)
    expect(home.hasAttribute("data-compact-agents")).toBe(false)
    expect(list.scrollTop).toBe(0)
  })

  it("holds the first agent in view and returns a scrolled list to its place", () => {
    const { home, list, topOf } = mountHome()
    const fit = createAgentRowFitting(() => home)
    list.scrollTop = 380
    const before = topOf(4)
    fit(true)
    expect(topOf(4)).toBe(before)
    fit(false)
    expect(list.scrollTop).toBe(380)
  })

  it("stays where the person scrolled to while the menu was open", () => {
    const { home, list, topOf } = mountHome()
    const fit = createAgentRowFitting(() => home)
    list.scrollTop = 380
    fit(true)
    list.scrollTop += COMPACT * 2
    const before = topOf(6)
    fit(false)
    expect(topOf(6)).toBe(before)
  })

  it("leaves a pane without the agents list alone", () => {
    const { home } = mountHome({ rowsEnd: false })
    createAgentRowFitting(() => home)(true)
    expect(home.hasAttribute("data-compact-agents")).toBe(false)
  })
})
