import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isFocusDropped,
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
