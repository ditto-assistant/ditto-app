import { afterEach, describe, expect, it, vi } from "vitest"
import {
  installScrollResetGuard,
  scrollGuardedTo,
  scrollPageToTop,
} from "./scroll-reset-guard"

function createScrollElement(initialScrollTop = 0) {
  const state = { scrollTop: initialScrollTop }
  const element = document.createElement("div")
  Object.defineProperty(element, "scrollTop", {
    get: () => state.scrollTop,
    set: (value: number) => {
      state.scrollTop = value
    },
    configurable: true,
  })
  document.body.appendChild(element)
  return { element, state }
}

function flushRaf() {
  vi.runOnlyPendingTimers()
}

async function flushMutationsAndRaf() {
  await Promise.resolve()
  flushRaf()
}

describe("installScrollResetGuard", () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ""
  })

  it("restores an accidental scroll reset to the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("keeps an intended jump to the top (scrollGuardedTo)", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })
    element.dispatchEvent(new Event("scroll"))

    scrollGuardedTo(element, -12)
    element.dispatchEvent(new Event("scroll"))
    flushRaf()
    flushRaf()

    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it("allows the user to intentionally scroll to the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    flushRaf()

    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it("restores a top reset during active scroll input moving away from the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: 120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("restores a layout reset that happens during recent user scroll input", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 120
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(120)

    state.scrollTop = 0
    element.appendChild(document.createElement("div"))
    await flushMutationsAndRaf()

    expect(state.scrollTop).toBe(120)
    guard.dispose()
  })

  it("keeps an intentional top arrival through drawer resize and content mutation", async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    let resize = () => {}
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = () => callback([], {} as ResizeObserver)
        }
        observe() {}
        disconnect() {}
      }
    )
    const { element, state } = createScrollElement(240)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      restoreWindowFrames: 4,
      userInputGraceMs: 100,
      onMemoryChange,
    })
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    resize()
    element.appendChild(document.createElement("div"))
    await Promise.resolve()
    vi.advanceTimersByTime(20)
    expect(state.scrollTop).toBe(0)
    expect(onMemoryChange).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    expect(onMemoryChange).toHaveBeenCalledWith(0)
    resize()
    element.appendChild(document.createElement("div"))
    await flushMutationsAndRaf()
    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it("keeps top-arrival protection when upward input renews the grace period", async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      restoreWindowFrames: 4,
      userInputGraceMs: 100,
      onMemoryChange,
    })
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    vi.advanceTimersByTime(75)
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    vi.advanceTimersByTime(30)
    element.appendChild(document.createElement("div"))
    await Promise.resolve()
    vi.advanceTimersByTime(10)
    expect(state.scrollTop).toBe(0)
    expect(onMemoryChange).not.toHaveBeenCalled()

    vi.advanceTimersByTime(100)
    expect(state.scrollTop).toBe(0)
    expect(onMemoryChange).toHaveBeenCalledExactlyOnceWith(0)
    guard.dispose()
  })

  it("restores a delayed layout reset after the first mutation frame", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      restoreWindowFrames: 4,
    })

    element.dispatchEvent(new Event("scroll"))
    element.appendChild(document.createElement("div"))
    await Promise.resolve()
    flushRaf()

    expect(state.scrollTop).toBe(240)

    state.scrollTop = 0
    flushRaf()

    expect(state.scrollTop).toBe(240)

    state.scrollTop = 0
    flushRaf()

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("restores a delayed reset after streamed text content changes", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const text = document.createTextNode("Ditto is")
    element.appendChild(text)
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      restoreWindowFrames: 4,
    })

    element.dispatchEvent(new Event("scroll"))
    text.data = "Ditto is responding"
    await Promise.resolve()
    flushRaf()

    state.scrollTop = 0
    flushRaf()

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("restores a delayed reset after a modal-root mutation", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      restoreWindowFrames: 8,
    })

    element.dispatchEvent(new Event("scroll"))
    modalRoot.appendChild(document.createElement("div"))
    await Promise.resolve()
    flushRaf()

    state.scrollTop = 0
    flushRaf()

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("does not restore a settled intentional user scroll to the top", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      userInputGraceMs: 100,
    })

    element.dispatchEvent(new Event("scroll"))
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    vi.advanceTimersByTime(101)
    element.appendChild(document.createElement("div"))
    await flushMutationsAndRaf()

    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it.each([false, true])(
    "keeps native Tab focus scrolling to the top after queued restores (shift=%s)",
    async (shiftKey) => {
      vi.useFakeTimers()
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(
        (callback) => {
          setTimeout(() => callback(performance.now()), 0)
          return 1
        }
      )
      const { element, state } = createScrollElement(240)
      const button = document.createElement("button")
      element.appendChild(button)
      const onMemoryChange = vi.fn()
      const guard = installScrollResetGuard(element, {
        restoreFrames: 1,
        userInputGraceMs: 100,
        onMemoryChange,
      })

      // A pending mutation probe must yield to the browser's focus reveal too.
      element.appendChild(document.createElement("div"))
      await Promise.resolve()
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true })
      )
      state.scrollTop = 0
      element.dispatchEvent(new Event("scroll"))
      element.appendChild(document.createElement("div"))
      await flushMutationsAndRaf()

      expect(state.scrollTop).toBe(0)
      expect(onMemoryChange).toHaveBeenLastCalledWith(0)
      vi.advanceTimersByTime(101)
      element.appendChild(document.createElement("div"))
      await flushMutationsAndRaf()
      expect(state.scrollTop).toBe(0)
      guard.dispose()
    }
  )

  it("keeps reset protection at the position reached by Tab", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const button = document.createElement("button")
    element.appendChild(button)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    state.scrollTop = 120
    element.dispatchEvent(new Event("scroll"))
    flushRaf()
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(120)
    guard.dispose()
  })

  it("does not let Tab inside a nested guard release the parent guard", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const nestedScroller = document.createElement("div")
    nestedScroller.setAttribute("data-scroll-reset-guard", "")
    const button = document.createElement("button")
    nestedScroller.appendChild(button)
    element.appendChild(nestedScroller)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    button.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        bubbles: true,
      })
    )
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    flushRaf()

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("does not release reset protection for prevented Tab events", () => {
    const { element, state } = createScrollElement(240)
    const button = document.createElement("button")
    element.appendChild(button)
    const guard = installScrollResetGuard(element)
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    })
    event.preventDefault()
    button.dispatchEvent(event)
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("does not treat text entry as an intentional scroll to the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const input = document.createElement("input")
    element.appendChild(input)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true })
    )
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("does not treat nested pointer presses as an intentional scroll to the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const button = document.createElement("button")
    element.appendChild(button)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    button.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("does not let nested guarded scroll input suppress parent reset restoration", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const nestedScroller = document.createElement("div")
    const nestedContent = document.createElement("button")
    nestedScroller.setAttribute("data-scroll-reset-guard", "")
    nestedScroller.appendChild(nestedContent)
    element.appendChild(nestedScroller)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    nestedContent.dispatchEvent(new WheelEvent("wheel", { bubbles: true }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("can clear the saved position for intentional view changes", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    guard.reset(0)
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    flushRaf()

    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it("can remember a programmatic non-top position without suppressing reset protection", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(0)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    state.scrollTop = 240
    guard.remember()
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("notifies onMemoryChange for user scrolls but not for reverted resets", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(0)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      onMemoryChange,
    })

    state.scrollTop = 240
    element.dispatchEvent(new Event("scroll"))
    expect(onMemoryChange).toHaveBeenLastCalledWith(240)

    onMemoryChange.mockClear()
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(240)
    expect(onMemoryChange).not.toHaveBeenCalled()
    guard.dispose()
  })

  it("notifies onMemoryChange with 0 after a settled intentional scroll to the top", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      userInputGraceMs: 100,
      onMemoryChange,
    })

    element.dispatchEvent(new Event("scroll"))
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120 }))
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    vi.advanceTimersByTime(101)

    expect(onMemoryChange).toHaveBeenLastCalledWith(0)
    guard.dispose()
  })

  it("notifies onMemoryChange for remember and reset calls", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element } = createScrollElement(0)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      onMemoryChange,
    })

    guard.remember(320)
    expect(onMemoryChange).toHaveBeenLastCalledWith(320)

    guard.reset(0)
    expect(onMemoryChange).toHaveBeenLastCalledWith(0)
    expect(onMemoryChange).toHaveBeenCalledTimes(2)
    guard.dispose()
  })

  it("restores a silent reset when the tab resumes", () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    element.dispatchEvent(new Event("scroll"))
    state.scrollTop = 0
    window.dispatchEvent(new Event("focus"))
    flushRaf()

    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("lets a page inside a guarded scroller start at the top for good", async () => {
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    // A surface scroller, guarded, with a page (the workflows list) inside.
    const { element, state } = createScrollElement(1645)
    const page = document.createElement("div")
    element.appendChild(page)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })
    element.dispatchEvent(new Event("scroll"))

    scrollPageToTop(page)
    expect(state.scrollTop).toBe(0)
    // Taller content mounting afterwards does not bring the old offset back.
    page.appendChild(document.createElement("p"))
    await flushMutationsAndRaf()
    flushRaf()
    expect(state.scrollTop).toBe(0)
    guard.dispose()
  })

  it("keeps reset protection immediately after scrollGuardedTo moves to a non-top offset", () => {
    // Regression for TLA+ counterexample:
    // Init -> guardResetNonTop -> programmaticResetToZero
    vi.useFakeTimers()
    vi.spyOn(performance, "now").mockImplementation(() => Date.now())
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(0)
    const onMemoryChange = vi.fn()
    const guard = installScrollResetGuard(element, {
      restoreFrames: 1,
      userInputGraceMs: 700,
      onMemoryChange,
    })

    scrollGuardedTo(element, 240)
    expect(state.scrollTop).toBe(240)

    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))
    expect(state.scrollTop).toBe(240)
    guard.dispose()
  })

  it("cancels a pending Tab focus RAF when remember() records a new position", () => {
    // Regression for TLA+ counterexample:
    // Init -> tabKeyPress -> guardRemember400 -> programmaticResetToZero -> runTabFocusRaf
    vi.useFakeTimers()
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })
    const { element, state } = createScrollElement(240)
    const button = document.createElement("button")
    element.appendChild(button)
    const guard = installScrollResetGuard(element, { restoreFrames: 1 })

    button.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
    )
    guard.remember(400)
    state.scrollTop = 0
    flushRaf()
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(400)
    guard.dispose()
  })
})
