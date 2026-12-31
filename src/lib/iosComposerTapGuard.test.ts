import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { armComposerTapGuard } from "./iosComposerTapGuard"

// Replays the event order recorded on the iOS 18.3 simulator for FB-29:
// pointerdown on the composer (which focuses it), then, after the keyboard
// has lifted the composer, a compatibility mousedown + click whose target is
// the empty #root left under the original tap point.
describe("armComposerTapGuard", () => {
  let root: HTMLDivElement
  let composer: HTMLDivElement
  let other: HTMLButtonElement

  beforeEach(() => {
    vi.useFakeTimers()
    root = document.createElement("div")
    root.id = "root"
    composer = document.createElement("div")
    composer.contentEditable = "true"
    composer.tabIndex = 0
    other = document.createElement("button")
    root.append(composer, other)
    document.body.append(root)
    composer.focus()
  })

  afterEach(() => {
    root.remove()
    vi.useRealTimers()
  })

  const fire = (target: Element, type: string) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }

  it("cancels the stale mousedown and click that land outside the composer", () => {
    armComposerTapGuard(composer)
    const down = fire(root, "mousedown")
    const clickSpy = vi.fn()
    root.addEventListener("click", clickSpy)
    const click = fire(root, "click")
    expect(down.defaultPrevented).toBe(true)
    expect(click.defaultPrevented).toBe(true)
    expect(clickSpy).not.toHaveBeenCalled()
  })

  it("leaves events on the composer itself alone", () => {
    armComposerTapGuard(composer)
    expect(fire(composer, "mousedown").defaultPrevented).toBe(false)
    expect(fire(composer, "click").defaultPrevented).toBe(false)
  })

  it("only guards the first mousedown/click pair", () => {
    armComposerTapGuard(composer)
    fire(root, "mousedown")
    fire(root, "click")
    expect(fire(other, "mousedown").defaultPrevented).toBe(false)
    expect(fire(other, "click").defaultPrevented).toBe(false)
  })

  it("disarms on the next pointerdown so a real second tap works", () => {
    armComposerTapGuard(composer)
    other.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    expect(fire(other, "mousedown").defaultPrevented).toBe(false)
  })

  it.each(["pointerup", "pointercancel"])(
    "disarms after the timeout that starts at %s",
    (release) => {
      armComposerTapGuard(composer, { timeoutMs: 800 })
      fire(composer, release)
      vi.advanceTimersByTime(801)
      expect(fire(root, "mousedown").defaultPrevented).toBe(false)
    }
  )

  // Recorded on the iOS 26.5 simulator: a press held for 850 ms or more got
  // its stale mousedown about 35 ms after release, past a press-based timeout.
  it.each([850, 1000, 3000])(
    "still cancels the stale mousedown after a %i ms press",
    (heldMs) => {
      armComposerTapGuard(composer, { timeoutMs: 800 })
      vi.advanceTimersByTime(heldMs)
      fire(composer, "pointerup")
      vi.advanceTimersByTime(35)
      expect(fire(root, "mousedown").defaultPrevented).toBe(true)
    }
  )

  it("lets a click through when no stale mousedown preceded it", () => {
    armComposerTapGuard(composer)
    const clickSpy = vi.fn()
    other.addEventListener("click", clickSpy)
    expect(fire(other, "click").defaultPrevented).toBe(false)
    expect(clickSpy).toHaveBeenCalledOnce()
  })

  it("does nothing once the composer has lost focus another way", () => {
    armComposerTapGuard(composer)
    other.focus()
    expect(fire(root, "mousedown").defaultPrevented).toBe(false)
  })
})
