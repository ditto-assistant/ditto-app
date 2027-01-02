import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DOUBLE_CLICK_MS,
  guardSharedButtonPlace,
  isSecondClick,
  movesWhatIsUnderPointer,
  removesListItem,
} from "./doubleClick"
import { guardDoubleClicks } from "./guardDoubleClicks"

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

describe("guardDoubleClicks", () => {
  // Times are later than in the tests above: their listeners are still there.
  let remove: () => void
  beforeEach(() => {
    remove = guardDoubleClicks()
  })
  afterEach(() => {
    remove()
    document.body.replaceChildren()
  })

  const button = (name: string) => {
    const el = document.createElement("button")
    el.textContent = name
    const pressed = vi.fn()
    el.addEventListener("click", pressed)
    document.body.append(el)
    return { el, pressed }
  }

  it("drops the second click on another button, and lets a later one through", () => {
    const edit = button("Edit")
    const ship = button("Ship")
    edit.el.dispatchEvent(clickAt(2_001_000, 1))
    ship.el.dispatchEvent(clickAt(2_001_100, 2))
    expect(ship.pressed).not.toHaveBeenCalled()
    ship.el.dispatchEvent(clickAt(2_001_700, 3))
    expect(ship.pressed).toHaveBeenCalledTimes(1)
  })

  it("keeps the second press from taking focus", () => {
    const edit = button("Edit")
    const field = document.createElement("input")
    document.body.append(field)
    const press = (at: number, detail: number) => {
      const event = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        detail,
      })
      Object.defineProperty(event, "timeStamp", { value: at })
      return field.dispatchEvent(event)
    }
    edit.el.dispatchEvent(clickAt(2_001_000, 1))
    expect(press(2_001_100, 2)).toBe(false)
    expect(press(2_001_700, 1)).toBe(true)
  })

  it("lets both clicks through on the same button, and on one drawn again", () => {
    const next = button("Next")
    next.el.dispatchEvent(clickAt(2_001_000, 1))
    next.el.dispatchEvent(clickAt(2_001_100, 2))
    expect(next.pressed).toHaveBeenCalledTimes(2)
    next.el.remove()
    const again = button("Next")
    again.el.dispatchEvent(clickAt(2_001_200, 3))
    expect(again.pressed).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["quick clicks in two places", 1, 1],
    ["key presses", 0, 0],
  ])("lets %s through", (_name, firstDetail, secondDetail) => {
    const one = button("One")
    const two = button("Two")
    one.el.dispatchEvent(clickAt(2_001_000, firstDetail))
    two.el.dispatchEvent(clickAt(2_001_100, secondDetail))
    expect(two.pressed).toHaveBeenCalledTimes(1)
  })

  it("leaves double-clicks that start on text or a field alone", () => {
    const text = document.createElement("p")
    document.body.append(text)
    const two = button("Two")
    text.dispatchEvent(clickAt(2_001_000, 1))
    two.el.dispatchEvent(clickAt(2_001_100, 2))
    expect(two.pressed).toHaveBeenCalledTimes(1)
  })

  describe("a menu that opens as the mouse goes down", () => {
    const menuUnderPointer = (attribute = "aria-haspopup") => {
      const menu = button("Memory")
      menu.el.setAttribute(attribute, "true")
      const opened = vi.fn()
      menu.el.addEventListener("pointerdown", opened)
      const press = (
        at: number,
        { pointerType = "mouse", clientY = 0 } = {}
      ) => {
        const event = new MouseEvent("pointerdown", { bubbles: true, clientY })
        Object.defineProperties(event, {
          timeStamp: { value: at },
          pointerType: { value: pointerType },
        })
        menu.el.dispatchEvent(event)
      }
      return { ...menu, opened, press }
    }

    it.each(["aria-haspopup", "aria-expanded"])(
      "stays closed on the second press, and opens on a later one (%s)",
      (attribute) => {
        const reply = button("Reply")
        const { opened, press } = menuUnderPointer(attribute)
        reply.el.dispatchEvent(clickAt(2_001_000, 1))
        press(2_001_100)
        expect(opened).not.toHaveBeenCalled()
        press(2_001_700)
        expect(opened).toHaveBeenCalledTimes(1)
      }
    )

    it("opens on a quick press somewhere else, a tap, or after a key press", () => {
      const reply = button("Reply")
      const { opened, press } = menuUnderPointer()
      reply.el.dispatchEvent(clickAt(2_001_000, 1))
      press(2_001_100, { clientY: 30 })
      press(2_001_100, { pointerType: "touch" })
      expect(opened).toHaveBeenCalledTimes(2)
      reply.el.dispatchEvent(clickAt(2_002_000, 0))
      press(2_002_100)
      expect(opened).toHaveBeenCalledTimes(3)
    })

    it("takes every press on its own button", () => {
      const { el, opened, press } = menuUnderPointer()
      el.dispatchEvent(clickAt(2_001_000, 1))
      press(2_001_100)
      expect(opened).toHaveBeenCalledTimes(1)
    })
  })
})
