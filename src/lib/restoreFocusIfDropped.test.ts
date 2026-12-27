import { afterEach, describe, expect, it, vi } from "vitest"
import {
  holdFocusWhileDropped,
  isFocusDropped,
  moveFocusFromPressed,
  restoreFocusIfDropped,
  scheduleRestoreFocusIfDropped,
} from "./restoreFocusIfDropped"

afterEach(() => {
  document.body.innerHTML = ""
})

describe("restoreFocusIfDropped", () => {
  it("moves focus to the fallback when the focused control unmounted", () => {
    const gone = document.createElement("button")
    gone.textContent = "Clear search"
    document.body.append(gone)
    gone.focus()
    gone.remove()

    const search = document.createElement("input")
    document.body.append(search)

    expect(document.activeElement).toBe(document.body)
    expect(isFocusDropped()).toBe(true)
    expect(restoreFocusIfDropped(search)).toBe(true)
    expect(document.activeElement).toBe(search)
  })

  it("leaves focus alone when it already landed on a live control", () => {
    const current = document.createElement("button")
    const fallback = document.createElement("button")
    document.body.append(current, fallback)
    current.focus()

    expect(restoreFocusIfDropped(fallback)).toBe(false)
    expect(document.activeElement).toBe(current)
  })

  it("treats an inert control as dropped focus", () => {
    const drawer = document.createElement("div")
    drawer.setAttribute("inert", "")
    const stale = document.createElement("button")
    drawer.append(stale)
    const fallback = document.createElement("button")
    document.body.append(drawer, fallback)
    stale.focus()

    expect(isFocusDropped()).toBe(true)
    expect(restoreFocusIfDropped(fallback)).toBe(true)
    expect(document.activeElement).toBe(fallback)
  })

  it("does not treat a focused SVG element as dropped focus", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("tabindex", "0")
    const fallback = document.createElement("button")
    document.body.append(svg, fallback)
    svg.focus()

    expect(document.activeElement).toBe(svg)
    expect(isFocusDropped()).toBe(false)
    expect(restoreFocusIfDropped(fallback)).toBe(false)
    expect(document.activeElement).toBe(svg)
  })

  it("lets the browser scroll the restored control into view by default", () => {
    const fallback = document.createElement("button")
    document.body.append(fallback)
    const focus = vi.spyOn(fallback, "focus")
    restoreFocusIfDropped(fallback)
    expect(focus).toHaveBeenCalledWith(undefined)
  })

  it("schedules the restore for the next frame", async () => {
    const fallback = document.createElement("button")
    document.body.append(fallback)
    scheduleRestoreFocusIfDropped(() => fallback)
    expect(document.activeElement).toBe(document.body)
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    expect(document.activeElement).toBe(fallback)
  })
})

describe("holdFocusWhileDropped", () => {
  const frames = async (count = 3) => {
    for (let i = 0; i < count; i++)
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve())
      )
  }
  const mount = () => {
    const button = document.createElement("button")
    document.body.append(button)
    return button
  }

  it("waits for the target, and follows it through a remount", async () => {
    let target: HTMLElement | undefined
    const stop = holdFocusWhileDropped(() => target)
    await frames()
    expect(document.activeElement).toBe(document.body)

    target = mount()
    await frames()
    expect(document.activeElement).toBe(target)

    target.remove()
    target = mount()
    await frames()
    expect(document.activeElement).toBe(target)
    stop()
  })

  it.each(["keydown", "pointerdown"])("ends at the next %s", async (type) => {
    let target: HTMLElement | undefined
    holdFocusWhileDropped(() => target)
    document.body.dispatchEvent(new Event(type, { bubbles: true }))
    target = mount()
    await frames()
    expect(document.activeElement).toBe(document.body)
  })

  it("can wait through letters typed before the target mounts", async () => {
    let target: HTMLElement | undefined
    const press = (key: string) =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true })
      )
    const stop = holdFocusWhileDropped(() => target, {
      waitThroughTyping: true,
    })
    press("Shift")
    press("H")
    target = mount()
    await frames()
    expect(document.activeElement).toBe(target)
    stop()

    target.remove()
    target = undefined
    holdFocusWhileDropped(() => target, { waitThroughTyping: true })
    press("Tab")
    target = mount()
    await frames()
    expect(document.activeElement).toBe(document.body)
  })

  it("keeps waiting when a letter lands just before focus does", async () => {
    let target: HTMLElement | undefined
    const press = () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "h", bubbles: true })
      )
    holdFocusWhileDropped(() => target, { waitThroughTyping: true })
    target = mount()
    press()
    await frames()
    expect(document.activeElement).toBe(target)

    press()
    target.remove()
    target = mount()
    await frames()
    expect(document.activeElement).toBe(document.body)
  })

  it("ends when its window runs out", async () => {
    let target: HTMLElement | undefined
    holdFocusWhileDropped(() => target, { windowMs: 0 })
    await frames()
    target = mount()
    await frames()
    expect(document.activeElement).toBe(document.body)
  })
})

describe("moveFocusFromPressed", () => {
  const mount = (tag: string) => {
    const element = document.createElement(tag)
    document.body.append(element)
    return element
  }
  const keyboard = new MouseEvent("click", { detail: 0 })
  const tap = new MouseEvent("click", { detail: 1 })

  it("prefers the control over the text field", () => {
    const control = mount("button")
    moveFocusFromPressed(keyboard, { control, field: mount("input") })
    expect(document.activeElement).toBe(control)
  })

  it("focuses the text field for a keyboard press but not a tap", () => {
    const field = mount("input")
    moveFocusFromPressed(tap, { field })
    expect(document.activeElement).toBe(document.body)
    moveFocusFromPressed(keyboard, { field })
    expect(document.activeElement).toBe(field)
  })
})
