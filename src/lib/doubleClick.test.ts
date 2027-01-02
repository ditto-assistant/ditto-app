import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DOUBLE_CLICK_MS,
  guardSharedButtonPlace,
  isSecondClick,
  movesWhatIsUnderPointer,
  removesListItem,
} from "./doubleClick"

function clickAt(at: number, detail: number, clientY = 0): MouseEvent {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    detail,
    clientY,
  })
  Object.defineProperty(event, "timeStamp", { value: at })
  return event
}

describe("isSecondClick", () => {
  it.each([
    ["close together", 1000 + DOUBLE_CLICK_MS - 1, 2, true],
    ["close together on touch, which doesn't count up", 1200, 1, true],
    ["a slow double-click the browser counted", 1900, 2, true],
    ["a separate click", 1000 + DOUBLE_CLICK_MS, 1, false],
    ["the third of a run, later on", 1700, 3, false],
    ["a key press", 1100, 0, false],
  ])("%s", (_name, at, detail, expected) => {
    expect(isSecondClick({ at: 1000, detail: 1 }, clickAt(at, detail))).toBe(
      expected
    )
  })

  it("is false with no earlier click, or after a key press", () => {
    expect(isSecondClick(null, clickAt(10, 2))).toBe(false)
    expect(isSecondClick({ at: 0, detail: 0 }, clickAt(10, 1))).toBe(false)
  })
})

describe("guardSharedButtonPlace", () => {
  afterEach(() => document.body.replaceChildren())

  const setup = () => {
    const place = document.createElement("div")
    const button = document.createElement("button")
    place.append(button)
    document.body.append(place)
    let action = "send"
    guardSharedButtonPlace(place, () => action)
    const pressed = vi.fn()
    // The app's handlers run at the document, after the click has bubbled.
    const listener = () => pressed(action)
    document.addEventListener("click", listener)
    return {
      pressed,
      become: (next: string) => (action = next),
      click: (at: number, detail: number) =>
        button.dispatchEvent(clickAt(at, detail)),
      done: () => document.removeEventListener("click", listener),
    }
  }

  it("drops a second click that would press another action, then lets the next through", () => {
    const { pressed, become, click, done } = setup()
    click(1000, 1)
    become("stop")
    click(1210, 2)
    expect(pressed.mock.calls).toEqual([["send"]])
    click(1700, 3)
    expect(pressed.mock.calls).toEqual([["send"], ["stop"]])
    become("live")
    click(1900, 4)
    expect(pressed).toHaveBeenCalledTimes(2)
    done()
  })

  it("lets quick clicks on the same action through", () => {
    const { pressed, click, done } = setup()
    click(1000, 1)
    click(1100, 2)
    expect(pressed).toHaveBeenCalledTimes(2)
    done()
  })
})

describe("removesListItem", () => {
  let list: HTMLElement
  // A fresh start for each test: the last click is remembered for the page.
  let start = 0
  const opened = vi.fn()

  beforeEach(() => {
    start += 10_000
    opened.mockClear()
    list = document.createElement("ul")
    for (const name of ["one", "two", "three", "four"]) {
      const button = document.createElement("button")
      button.textContent = name
      button.append(document.createElement("span"))
      removesListItem(button)
      button.addEventListener("click", () => button.remove())
      list.append(button)
    }
    const open = document.createElement("a")
    open.addEventListener("click", opened)
    document.body.append(list, open)
  })
  afterEach(() => document.body.replaceChildren())

  const names = () => [...list.children].map((button) => button.textContent)
  /** Press the icon of the button that is second in the list by now. */
  const pressSecond = (at: number, detail: number, y = 0) =>
    list.children[1].firstChild!.dispatchEvent(clickAt(start + at, detail, y))

  it("removes one item on a double-click, then another on a later click", () => {
    pressSecond(0, 1)
    pressSecond(30, 2)
    expect(names()).toEqual(["one", "three", "four"])
    pressSecond(700, 3)
    expect(names()).toEqual(["one", "four"])
  })

  it("removes one item on a double tap, which doesn't count up", () => {
    pressSecond(0, 1)
    pressSecond(200, 1)
    expect(names()).toEqual(["one", "three", "four"])
  })

  it("keeps the second click from pressing something else that moved there", () => {
    pressSecond(0, 1)
    document.querySelector("a")!.dispatchEvent(clickAt(start + 100, 2))
    expect(opened).not.toHaveBeenCalled()
  })

  it("lets quick clicks in different places and key presses through", () => {
    pressSecond(0, 1)
    pressSecond(200, 1, 90)
    expect(names()).toEqual(["one", "four"])
    pressSecond(300, 0)
    expect(names()).toEqual(["one"])
  })

  it("forgets the removal once something else is pressed", () => {
    pressSecond(0, 1)
    const open = document.querySelector("a")!
    open.dispatchEvent(clickAt(start + 2000, 1))
    open.dispatchEvent(clickAt(start + 2100, 2))
    expect(opened).toHaveBeenCalledTimes(2)
  })
})

describe("movesWhatIsUnderPointer", () => {
  afterEach(() => document.body.replaceChildren())

  it("keeps the rest of the double-click from taking focus, and nothing later", () => {
    const button = document.createElement("button")
    const field = document.createElement("input")
    document.body.append(button, field)
    movesWhatIsUnderPointer(button)
    const pressField = (at: number, detail: number) => {
      const event = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        detail,
      })
      Object.defineProperty(event, "timeStamp", { value: at })
      // false when the browser was kept from moving focus.
      return field.dispatchEvent(event)
    }
    button.dispatchEvent(clickAt(900_000, 1))
    expect(pressField(900_100, 2)).toBe(false)
    expect(pressField(900_700, 1)).toBe(true)
  })
})
