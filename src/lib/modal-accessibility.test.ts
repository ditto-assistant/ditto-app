import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateModalFocusTrap,
  lockAppRootForModal,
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
    vi.restoreAllMocks()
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
    modalRoot.remove()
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
    modalRoot.remove()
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

  it("waits to restore background focus until active modal roots are gone", () => {
    const trigger = document.createElement("button")
    document.body.appendChild(trigger)
    setVisibleRect(trigger)

    const modalRoot = document.createElement("div")
    modalRoot.dataset.modalRoot = "true"
    modalRoot.tabIndex = -1
    document.body.appendChild(modalRoot)
    setVisibleRect(modalRoot)

    document.body.tabIndex = -1
    document.body.focus()

    restoreFocusAfterModalClose(trigger)
    vi.runOnlyPendingTimers()

    expect(document.activeElement).toBe(document.body)

    modalRoot.remove()
    vi.runAllTimers()

    expect(document.activeElement).toBe(trigger)
  })

  it("keeps the interactive overlay root available while a modal is open", () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    const toastRoot = document.createElement("div")
    toastRoot.id = "toast-root"
    document.body.appendChild(toastRoot)

    const releaseBackgroundLock = lockAppRootForModal()

    expect(appRoot).toHaveAttribute("aria-hidden", "true")
    expect((appRoot as HTMLElement & { inert?: boolean }).inert).toBe(true)
    expect(toastRoot).not.toHaveAttribute("aria-hidden")
    expect((toastRoot as HTMLElement & { inert?: boolean }).inert).not.toBe(
      true
    )

    releaseBackgroundLock()
  })

  it("continues restoring background scroll after modal inert teardown", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })

    const appRoot = document.createElement("div")
    appRoot.id = "root"
    const scrollState = { scrollTop: 320 }
    const scrollable = document.createElement("div")
    scrollable.className = "messages-scroll-view overflow-y-auto"
    Object.defineProperty(scrollable, "scrollTop", {
      get: () => scrollState.scrollTop,
      set: (value: number) => {
        scrollState.scrollTop = value
      },
      configurable: true,
    })
    appRoot.appendChild(scrollable)
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    const releaseBackgroundLock = lockAppRootForModal()
    releaseBackgroundLock()

    expect(scrollState.scrollTop).toBe(320)

    scrollState.scrollTop = 0
    vi.runOnlyPendingTimers()

    expect(scrollState.scrollTop).toBe(320)
  })
})
