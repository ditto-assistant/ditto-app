import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createMobileLongPress,
  MOBILE_LONG_PRESS_MS,
  MOBILE_LONG_PRESS_SLOP_PX,
} from "./mobileLongPress"

const hapticsMock = vi.hoisted(() => ({
  triggerGestureHaptic: vi.fn(),
}))

vi.mock("@/lib/haptics", () => ({
  triggerGestureHaptic: hapticsMock.triggerGestureHaptic,
}))

function pointerEvent(
  type: string,
  init: {
    pointerId?: number
    pointerType?: string
    isPrimary?: boolean
    clientX?: number
    clientY?: number
  } = {}
): PointerEvent {
  const event = new Event(type, {
    bubbles: true,
    cancelable: true,
  }) as PointerEvent
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId ?? 1 },
    pointerType: { value: init.pointerType ?? "touch" },
    isPrimary: { value: init.isPrimary ?? true },
    clientX: { value: init.clientX ?? 120 },
    clientY: { value: init.clientY ?? 240 },
  })
  return event
}

function attachRow(
  controller: ReturnType<typeof createMobileLongPress>,
  rowOptions?: { enabled?: () => boolean }
) {
  const button = document.createElement("button")
  button.type = "button"
  button.textContent = "Ditto"
  document.body.appendChild(button)

  const open = vi.fn()
  const onClick = vi.fn()
  const handlers = controller.rowHandlers(open, rowOptions)

  button.addEventListener("pointerdown", handlers.onPointerDown)
  button.addEventListener("pointermove", handlers.onPointerMove)
  button.addEventListener("pointerup", handlers.onPointerUp)
  button.addEventListener("pointercancel", handlers.onPointerCancel)
  button.addEventListener("contextmenu", handlers.onContextMenu)
  button.addEventListener("keydown", handlers.onKeyDown)
  button.addEventListener("click", (event) => {
    if (controller.consumeSuppressedClick(event)) return
    onClick(event)
  })

  return { button, open, onClick }
}

describe("createMobileLongPress", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    hapticsMock.triggerGestureHaptic.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("opens the menu after holding a touch press and suppresses the trailing click even after a long hold", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open, onClick } = attachRow(controller)

    button.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 80, clientY: 160 })
    )
    expect(button.getAttribute("data-long-pressing")).toBe("true")

    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS - 1)
    expect(open).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith({
      x: 80,
      y: 160,
      returnFocusTo: button,
    })
    expect(hapticsMock.triggerGestureHaptic).toHaveBeenCalledWith("menu-open")
    expect(button.getAttribute("data-long-pressing")).toBeNull()

    // User keeps finger down for 1.5s while reading the menu, then releases.
    vi.advanceTimersByTime(1500)
    window.dispatchEvent(pointerEvent("pointerup", { pointerId: 1 }))
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )
    expect(onClick).not.toHaveBeenCalled()

    // Subsequent normal tap works immediately without waiting for any timer.
    button.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }))
    button.dispatchEvent(pointerEvent("pointerup", { pointerId: 2 }))
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )
    expect(onClick).toHaveBeenCalledTimes(1)

    controller.dispose()
  })

  it("suppresses Android's trailing capture-phase contextmenu so the freshly opened menu stays open", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open } = attachRow(controller)
    const downstreamWindowListener = vi.fn()

    button.dispatchEvent(pointerEvent("pointerdown"))
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).toHaveBeenCalledTimes(1)

    // Register a capture listener AFTER the menu opened (matching ContextMenuProvider's effect).
    window.addEventListener("contextmenu", downstreamWindowListener, true)
    try {
      const trailing = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      })
      button.dispatchEvent(trailing)
      expect(trailing.defaultPrevented).toBe(true)
      expect(downstreamWindowListener).not.toHaveBeenCalled()
      expect(open).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener("contextmenu", downstreamWindowListener, true)
      controller.dispose()
    }
  })

  it("lets a quick tap open the row normally without firing long press", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open, onClick } = attachRow(controller)

    button.dispatchEvent(pointerEvent("pointerdown"))
    vi.advanceTimersByTime(120)
    button.dispatchEvent(pointerEvent("pointerup"))
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )

    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).not.toHaveBeenCalled()
    expect(onClick).toHaveBeenCalledTimes(1)

    controller.dispose()
  })

  it("cancels long press on drag past slop, scroll, multi-touch, or mouse pointer", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open } = attachRow(controller)

    // Drag past slop
    button.dispatchEvent(
      pointerEvent("pointerdown", { clientX: 50, clientY: 100 })
    )
    button.dispatchEvent(
      pointerEvent("pointermove", {
        clientX: 50,
        clientY: 100 + MOBILE_LONG_PRESS_SLOP_PX + 2,
      })
    )
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).not.toHaveBeenCalled()
    expect(button.getAttribute("data-long-pressing")).toBeNull()

    // Scroll cancels
    button.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }))
    window.dispatchEvent(new Event("scroll"))
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).not.toHaveBeenCalled()

    // Multi-touch cancels
    button.dispatchEvent(pointerEvent("pointerdown", { pointerId: 3 }))
    button.dispatchEvent(
      pointerEvent("pointerdown", { pointerId: 4, isPrimary: false })
    )
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).not.toHaveBeenCalled()

    // Mouse pointerdown never triggers touch long press
    button.dispatchEvent(
      pointerEvent("pointerdown", { pointerId: 5, pointerType: "mouse" })
    )
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).not.toHaveBeenCalled()

    controller.dispose()
  })

  it("handles native contextmenu arriving before the long-press timer without double-opening", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open, onClick } = attachRow(controller)

    button.dispatchEvent(pointerEvent("pointerdown", { pointerId: 7 }))
    vi.advanceTimersByTime(380)
    const nativeMenu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 90,
      clientY: 180,
    })
    button.dispatchEvent(nativeMenu)

    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(nativeMenu)
    expect(hapticsMock.triggerGestureHaptic).toHaveBeenCalledWith("menu-open")

    // Original timer must have been cancelled.
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).toHaveBeenCalledTimes(1)

    // Lifting the finger must not click through to the row.
    window.dispatchEvent(pointerEvent("pointerup", { pointerId: 7 }))
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )
    expect(onClick).not.toHaveBeenCalled()

    controller.dispose()
  })

  it("opens the menu via Shift+F10 and ContextMenu keys for mobile keyboard users", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open } = attachRow(controller)

    const shiftF10 = new KeyboardEvent("keydown", {
      key: "F10",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(shiftF10)
    expect(shiftF10.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)

    const ctxKey = new KeyboardEvent("keydown", {
      key: "ContextMenu",
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(ctxKey)
    expect(ctxKey.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledTimes(2)

    controller.dispose()
  })

  it("does not suppress contextmenu on unrelated targets while a long-press pointer is still down", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open } = attachRow(controller)
    const other = document.createElement("div")
    document.body.appendChild(other)

    button.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerType: "touch",
        pointerId: 1,
        clientX: 40,
        clientY: 60,
      })
    )
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).toHaveBeenCalledTimes(1)

    // Unrelated target contextmenu must not be canceled while pointer is still down.
    const unrelatedCtx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    other.dispatchEvent(unrelatedCtx)
    expect(unrelatedCtx.defaultPrevented).toBe(false)

    // Trailing contextmenu on the long-pressed row itself remains suppressed.
    const trailingCtx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(trailingCtx)
    expect(trailingCtx.defaultPrevented).toBe(true)

    other.remove()
    controller.dispose()
  })

  it("skips long-press haptics and click suppression when rowOptions.enabled returns false", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open, onClick } = attachRow(controller, {
      enabled: () => false,
    })

    button.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerType: "touch",
        pointerId: 1,
        clientX: 40,
        clientY: 60,
      })
    )
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS + 100)
    expect(open).not.toHaveBeenCalled()
    expect(hapticsMock.triggerGestureHaptic).not.toHaveBeenCalled()
    expect(button.getAttribute("data-long-pressing")).toBeNull()

    button.dispatchEvent(pointerEvent("pointerup", { pointerId: 1 }))
    button.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true })
    )
    expect(onClick).toHaveBeenCalledTimes(1)

    const ctx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    button.dispatchEvent(ctx)
    expect(ctx.defaultPrevented).toBe(true)
    expect(open).not.toHaveBeenCalled()

    controller.dispose()
  })

  it("cancels an active long press on an enabled row when a second finger touches a disabled row", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const enabledRow = attachRow(controller)
    const disabledRow = attachRow(controller, { enabled: () => false })

    enabledRow.button.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerType: "touch",
        pointerId: 1,
        isPrimary: true,
        clientX: 40,
        clientY: 60,
      })
    )
    expect(enabledRow.button.getAttribute("data-long-pressing")).toBe("true")

    disabledRow.button.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerType: "touch",
        pointerId: 2,
        isPrimary: false,
        clientX: 80,
        clientY: 120,
      })
    )
    expect(enabledRow.button.getAttribute("data-long-pressing")).toBeNull()

    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS + 100)
    expect(enabledRow.open).not.toHaveBeenCalled()
    expect(disabledRow.open).not.toHaveBeenCalled()
    expect(hapticsMock.triggerGestureHaptic).not.toHaveBeenCalled()

    controller.dispose()
  })

  it("cancels an active long press on an enabled row when contextmenu fires on a disabled row", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const enabledRow = attachRow(controller)
    const disabledRow = attachRow(controller, { enabled: () => false })

    enabledRow.button.dispatchEvent(
      pointerEvent("pointerdown", {
        pointerType: "touch",
        pointerId: 1,
        isPrimary: true,
        clientX: 40,
        clientY: 60,
      })
    )
    expect(enabledRow.button.getAttribute("data-long-pressing")).toBe("true")

    const ctx = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    })
    disabledRow.button.dispatchEvent(ctx)
    expect(ctx.defaultPrevented).toBe(true)
    expect(enabledRow.button.getAttribute("data-long-pressing")).toBeNull()

    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS + 100)
    expect(enabledRow.open).not.toHaveBeenCalled()
    expect(disabledRow.open).not.toHaveBeenCalled()

    controller.dispose()
  })

  it("swallows the lift's click when it lands on the menu under the finger, but not the next tap", () => {
    const controller = createMobileLongPress({ enabled: () => true })
    const { button, open } = attachRow(controller)
    const item = document.createElement("button")
    const pick = vi.fn()
    item.addEventListener("click", pick)
    const click = () =>
      item.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })
      )

    button.dispatchEvent(pointerEvent("pointerdown"))
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    expect(open).toHaveBeenCalledTimes(1)
    document.body.appendChild(item)
    button.dispatchEvent(pointerEvent("pointerup"))
    click()
    expect(pick).not.toHaveBeenCalled()

    // A quick deliberate tap right after a lift that sent no click.
    button.dispatchEvent(pointerEvent("pointerdown"))
    vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
    button.dispatchEvent(pointerEvent("pointerup"))
    item.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2 }))
    click()
    expect(pick).toHaveBeenCalledTimes(1)

    controller.dispose()
  })
})
