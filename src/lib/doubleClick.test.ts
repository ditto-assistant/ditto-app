import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DOUBLE_CLICK_MS,
  guardSharedButtonPlace,
  isSecondClick,
} from "./doubleClick"

function clickAt(at: number, detail: number): MouseEvent {
  const event = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    detail,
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
