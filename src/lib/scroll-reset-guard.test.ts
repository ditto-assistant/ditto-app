import { afterEach, describe, expect, it, vi } from "vitest"
import { installScrollResetGuard } from "./scroll-reset-guard"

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
    state.scrollTop = 0
    element.dispatchEvent(new Event("scroll"))

    expect(state.scrollTop).toBe(0)

    element.appendChild(document.createElement("div"))
    await flushMutationsAndRaf()

    expect(state.scrollTop).toBe(240)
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
})
