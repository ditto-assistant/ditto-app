import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { foldInlineMenu } from "./inlineMenu"

/** Runs observers by hand: jsdom has no layout. */
let resize: () => void

function mountPane() {
  document.body.innerHTML = `
    <section class="studio-panel">
      <div class="studio-sidebar-scroll">
        <div class="bot-sidebar">
          <div class="bot-primary__sticky"></div>
          <div class="bot-chat-apps"></div>
          <div class="bot-heading"></div>
          <section><div class="bot-heading"></div></section>
        </div>
      </div>
      <div class="host"></div>
    </section>`
  const list = document.querySelector<HTMLElement>(".studio-sidebar-scroll")!
  Object.defineProperty(list, "clientHeight", { value: 500 })
  list.getBoundingClientRect = () => ({ top: 60 }) as DOMRect
  const above = [
    ...document.querySelectorAll<HTMLElement>(".bot-sidebar > div"),
  ]
  above.forEach((element, index) => {
    Object.defineProperty(element, "offsetHeight", { value: 40 })
    element.getBoundingClientRect = () => ({ top: 70 + index * 50 }) as DOMRect
  })
  const host = document.querySelector<HTMLElement>(".host")!
  host.animate = () => ({ cancel() {} }) as Animation
  let height = 0
  Object.defineProperty(host, "offsetHeight", { get: () => height })
  foldInlineMenu({ pushUp: true })(host)
  return {
    list,
    above,
    grow: (to: number) => {
      if (to > height) host.innerHTML = "<div></div>"
      else host.innerHTML = ""
      height = to
      resize()
    },
  }
}

const held = () =>
  [...document.querySelectorAll<HTMLElement>("[data-held]")].map((element) =>
    element.style.getPropertyValue("--held-top")
  )

describe("foldInlineMenu with pushUp", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback
        }
        observe() {}
      }
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ""
  })

  it("slides the agents up while Ditto, Chat apps and the heading stay put", () => {
    const { list, above, grow } = mountPane()
    list.scrollTop = 30
    grow(100)
    expect(list.scrollTop).toBe(130)
    expect(held()).toEqual(["10px", "60px", "110px"])
    grow(259)
    expect(list.scrollTop).toBe(289)
    expect(above.every((element) => element.hasAttribute("data-held"))).toBe(
      true
    )
  })

  it("lets go once the menu has closed and the list is back", () => {
    const { list, grow } = mountPane()
    list.scrollTop = 30
    grow(259)
    grow(100)
    expect(held()).toHaveLength(3)
    grow(0)
    expect(list.scrollTop).toBe(30)
    expect(held()).toEqual([])
  })

  it("eases to where a list scrolled meanwhile ends up", async () => {
    const { list, grow } = mountPane()
    // The pane starts listening for scrolls once it is attached.
    await Promise.resolve()
    grow(200)
    list.scrollTop += 90
    list.dispatchEvent(new Event("scroll", { bubbles: true }))
    grow(100)
    // Halfway: 45 of the 90 px, except Ditto's row, which sticks to the top.
    expect(held()).toEqual(["0px", "15px", "65px"])
    grow(0)
    expect(list.scrollTop).toBe(90)
    expect(held()).toEqual([])
  })
})
