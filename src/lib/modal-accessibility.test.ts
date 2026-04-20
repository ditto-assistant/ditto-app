import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateModalFocusTrap,
  restoreFocusAfterModalClose,
} from "./modal-accessibility"

function setVisibleRect(element: HTMLElement) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      width: 100,
      height: 40,
      top: 0,
      left: 0,
      right: 100,
      bottom: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  })
}

describe("modal-accessibility", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ""
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("restores focus to the explicit return target after teardown", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    const trigger = document.createElement("button")
    appRoot.appendChild(trigger)
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    const modalElement = document.createElement("div")
    modalElement.dataset.modalRoot = "true"
    modalElement.dataset.modalZIndex = "1"
    modalElement.tabIndex = -1
    modalRoot.appendChild(modalElement)

    setVisibleRect(trigger)
    setVisibleRect(modalElement)

    trigger.focus()

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement,
      onClose: vi.fn(),
      returnFocusTo: trigger,
    })

    await Promise.resolve()
    releaseFocusTrap()
    vi.runAllTimers()

    expect(document.activeElement).toBe(trigger)
  })

  it("falls back to the default return target when the active element is body", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    const menuButton = document.createElement("button")
    menuButton.dataset.modalReturnFocusDefault = "true"
    appRoot.appendChild(menuButton)
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    const modalElement = document.createElement("div")
    modalElement.dataset.modalRoot = "true"
    modalElement.dataset.modalZIndex = "1"
    modalElement.tabIndex = -1
    modalRoot.appendChild(modalElement)

    setVisibleRect(menuButton)
    setVisibleRect(modalElement)

    document.body.tabIndex = -1
    document.body.focus()

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement,
      onClose: vi.fn(),
    })

    await Promise.resolve()
    releaseFocusTrap()
    vi.runAllTimers()

    expect(document.activeElement).toBe(menuButton)
  })

  it("defers focus restoration until the next task", () => {
    const trigger = document.createElement("button")
    document.body.appendChild(trigger)

    setVisibleRect(trigger)

    document.body.tabIndex = -1
    document.body.focus()

    restoreFocusAfterModalClose(trigger)

    expect(document.activeElement).toBe(document.body)

    vi.runAllTimers()

    expect(document.activeElement).toBe(trigger)
  })
})
