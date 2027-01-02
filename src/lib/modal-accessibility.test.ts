import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activateModalFocusTrap,
  cancelPendingModalFocusRestore,
  followFocusAfterModalClose,
  getModalReturnFocusDefault,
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

  it("focuses an explicitly targeted dialog during its offscreen entrance", async () => {
    const modal = document.createElement("div")
    modal.dataset.modalRoot = "true"
    modal.tabIndex = -1
    const logo = document.createElement("button")
    logo.textContent = "Ditto home"
    modal.appendChild(logo)
    document.body.appendChild(modal)
    setVisibleRect(modal)
    vi.spyOn(modal, "getBoundingClientRect").mockReturnValue({
      ...modal.getBoundingClientRect(),
      x: -100,
      left: -100,
      right: 0,
    })

    const release = activateModalFocusTrap({
      modalElement: modal,
      initialFocusTarget: modal,
      onClose: vi.fn(),
    })
    await Promise.resolve()
    expect(document.activeElement).toBe(modal)
    const tab = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    })
    modal.dispatchEvent(tab)
    expect(tab.defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(logo)
    release()

    // Return-focus targets still need to be onscreen: the entrance exception
    // must not send focus back to a hidden or departing surface.
    logo.focus()
    restoreFocusAfterModalClose(modal)
    vi.runAllTimers()
    expect(document.activeElement).toBe(logo)
  })

  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])("leaves Escape to the input method ($keyCode)", (keys) => {
    const modal = document.createElement("div")
    modal.dataset.modalRoot = "true"
    const input = document.createElement("input")
    modal.appendChild(input)
    document.body.appendChild(modal)
    const close = vi.fn()
    const release = activateModalFocusTrap({
      modalElement: modal,
      onClose: close,
    })
    try {
      input.focus()
      const escape = { key: "Escape", bubbles: true, cancelable: true }
      const composing = new KeyboardEvent("keydown", { ...escape, ...keys })
      input.dispatchEvent(composing)
      expect(composing.defaultPrevented).toBe(false)
      expect(close).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(input)

      const plain = new KeyboardEvent("keydown", escape)
      input.dispatchEvent(plain)
      expect(plain.defaultPrevented).toBe(true)
      expect(close).toHaveBeenCalledOnce()
    } finally {
      release()
    }
  })

  it("respects an Escape already handled by a child overlay", () => {
    const modal = document.createElement("div")
    modal.dataset.modalRoot = "true"
    modal.tabIndex = -1
    document.body.appendChild(modal)
    const close = vi.fn()
    const release = activateModalFocusTrap({
      modalElement: modal,
      onClose: close,
    })
    const consumed = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    consumed.preventDefault()
    modal.dispatchEvent(consumed)
    expect(close).not.toHaveBeenCalled()
    modal.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
    )
    expect(close).toHaveBeenCalledOnce()
    release()
  })

  it("ignores a stale return when the same child trap resumes before cleanup runs", async () => {
    const outer = document.createElement("div")
    outer.dataset.modalRoot = "true"
    const trigger = document.createElement("button")
    outer.append(trigger)
    const child = document.createElement("div")
    child.dataset.modalRoot = "true"
    const input = document.createElement("input")
    child.append(input)
    document.body.append(outer, child)
    for (const element of [outer, trigger, child, input])
      setVisibleRect(element)

    const activate = () =>
      activateModalFocusTrap({
        modalElement: child,
        initialFocusTarget: input,
        returnFocusTo: trigger,
        onClose: vi.fn(),
      })
    trigger.focus()
    const suspend = activate()
    await Promise.resolve()
    suspend()
    const close = activate()
    await Promise.resolve()
    try {
      vi.runAllTimers()
      expect(document.activeElement).toBe(input)
    } finally {
      close()
      child.remove()
      vi.runAllTimers()
    }
    expect(document.activeElement).toBe(trigger)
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

  it("falls back to the first visible default target when the opener unmounted", async () => {
    // DITTO-3830: the phone app menu closes as its New agent dialog opens,
    // so the opener is gone by the time the dialog closes.
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    const hiddenDefault = document.createElement("button")
    hiddenDefault.dataset.modalReturnFocusDefault = "true"
    const menuButton = document.createElement("button")
    menuButton.dataset.modalReturnFocusDefault = "true"
    const menu = document.createElement("nav")
    const opener = document.createElement("button")
    menu.appendChild(opener)
    appRoot.append(hiddenDefault, menuButton, menu)
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)
    const modalElement = document.createElement("div")
    modalElement.dataset.modalRoot = "true"
    modalElement.tabIndex = -1
    modalRoot.appendChild(modalElement)

    setVisibleRect(menuButton)
    setVisibleRect(opener)
    setVisibleRect(modalElement)
    opener.focus()

    const releaseFocusTrap = activateModalFocusTrap({
      modalElement,
      onClose: vi.fn(),
    })
    await Promise.resolve()
    menu.remove()
    releaseFocusTrap()
    modalRoot.remove()
    vi.runAllTimers()

    expect(document.activeElement).toBe(menuButton)
  })

  it("picks the visible default target, then a laid-out one while the background is inert", () => {
    const hidden = document.createElement("button")
    hidden.dataset.modalReturnFocusDefault = "true"
    const shown = document.createElement("button")
    shown.dataset.modalReturnFocusDefault = "true"
    const appRoot = document.createElement("div")
    appRoot.append(hidden, shown)
    document.body.appendChild(appRoot)
    setVisibleRect(shown)

    expect(getModalReturnFocusDefault()).toBe(shown)

    appRoot.inert = true
    expect(getModalReturnFocusDefault()).toBe(shown)

    shown.remove()
    expect(getModalReturnFocusDefault()).toBeNull()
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

  it("stops focus restoration after its document is torn down", () => {
    const trigger = document.createElement("button")
    document.body.appendChild(trigger)
    setVisibleRect(trigger)

    restoreFocusAfterModalClose(trigger)

    vi.stubGlobal("document", undefined)
    expect(() => vi.runAllTimers()).not.toThrow()
    vi.unstubAllGlobals()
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

  it("cancels automatic deferred restore when focus moves to another control during retries", () => {
    const trigger = document.createElement("button")
    document.body.appendChild(trigger)
    setVisibleRect(trigger)

    const closingDialog = document.createElement("div")
    closingDialog.dataset.modalRoot = "true"
    document.body.appendChild(closingDialog)

    const overlayButton = document.createElement("button")
    document.body.appendChild(overlayButton)
    setVisibleRect(overlayButton)

    document.body.tabIndex = -1
    document.body.focus()

    restoreFocusAfterModalClose(trigger, {
      explicit: false,
      closingRoot: closingDialog,
    })
    // First attempt sees active modalRoot and schedules a retry.
    vi.runOnlyPendingTimers()
    expect(document.activeElement).toBe(document.body)

    // Before the retry fires, a non-modal overlay takes focus.
    closingDialog.remove()
    overlayButton.focus()
    expect(document.activeElement).toBe(overlayButton)

    vi.runAllTimers()
    expect(document.activeElement).toBe(overlayButton)
  })

  it("ignores Escape from a foreground modal root", async () => {
    const modalPortal = document.createElement("div")
    modalPortal.id = "modal-root"
    document.body.appendChild(modalPortal)

    const backgroundModal = document.createElement("div")
    backgroundModal.dataset.modalRoot = "true"
    backgroundModal.dataset.modalZIndex = "1"
    backgroundModal.tabIndex = -1
    modalPortal.appendChild(backgroundModal)

    const foregroundModal = document.createElement("div")
    foregroundModal.dataset.modalRoot = "true"
    foregroundModal.dataset.modalZIndex = "50"
    foregroundModal.tabIndex = -1
    modalPortal.appendChild(foregroundModal)

    const foregroundButton = document.createElement("button")
    foregroundModal.appendChild(foregroundButton)

    setVisibleRect(backgroundModal)
    setVisibleRect(foregroundModal)
    setVisibleRect(foregroundButton)

    const backgroundClose = vi.fn()
    const releaseFocusTrap = activateModalFocusTrap({
      modalElement: backgroundModal,
      onClose: backgroundClose,
    })

    await Promise.resolve()
    foregroundButton.focus()
    foregroundButton.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      })
    )

    expect(backgroundClose).not.toHaveBeenCalled()

    releaseFocusTrap()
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

  it("keeps background isolation until the last overlapping modal releases it", () => {
    const appRoot = document.createElement("div")
    document.body.appendChild(appRoot)
    const first = lockAppRootForModal()
    const second = lockAppRootForModal()
    first()
    expect(appRoot).toHaveAttribute("aria-hidden", "true")
    expect(appRoot.inert).toBe(true)
    expect(document.body).toHaveAttribute("data-modal-root-lock-count", "1")
    second()
    expect(appRoot).not.toHaveAttribute("aria-hidden")
    expect(appRoot.inert).toBe(false)
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
  })

  it("restores every owned root, including a late root removed before closing", async () => {
    const appRoot = document.createElement("div")
    document.body.appendChild(appRoot)
    const release = lockAppRootForModal()
    const lateRoot = document.createElement("div")
    document.body.appendChild(lateRoot)
    await Promise.resolve()
    expect(lateRoot).toHaveAttribute("aria-hidden", "true")
    expect(lateRoot.inert).toBe(true)
    lateRoot.remove()
    release()
    expect(lateRoot).not.toHaveAttribute("aria-hidden")
    expect(lateRoot.inert).toBe(false)
    document.body.appendChild(lateRoot)
    await Promise.resolve()
    expect(lateRoot).not.toHaveAttribute("aria-hidden")
  })

  it("preserves independently hidden and inert background content", () => {
    const appRoot = document.createElement("div")
    appRoot.setAttribute("aria-hidden", "true")
    appRoot.inert = true
    document.body.appendChild(appRoot)
    const release = lockAppRootForModal()
    release()
    expect(appRoot).toHaveAttribute("aria-hidden", "true")
    expect(appRoot.inert).toBe(true)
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
    scrollable.className = "settings-surface-scroll overflow-y-auto"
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

  // DITTO-5385: a renamed file's row moved up while its dialog closed, and the
  // list was scrolled back to where the row used to be.
  it.each([
    ["out of view", -900, 0],
    ["still in view", 200, 320],
  ])(
    "follows a focused target that is %s after the modal closes",
    (_, top, expected) => {
      vi.spyOn(window, "requestAnimationFrame").mockImplementation(
        (callback) => {
          setTimeout(() => callback(performance.now()), 0)
          return 1
        }
      )
      const appRoot = document.createElement("div")
      const scrollable = document.createElement("div")
      scrollable.className = "settings-surface-scroll overflow-y-auto"
      const row = document.createElement("button")
      scrollable.append(row)
      appRoot.append(scrollable)
      document.body.append(appRoot)
      scrollable.scrollTop = 320
      vi.spyOn(scrollable, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 400, 600)
      )
      vi.spyOn(row, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, top, 40, 40)
      )
      row.scrollIntoView = vi.fn(() => {
        scrollable.scrollTop = 0
      })

      const releaseBackgroundLock = lockAppRootForModal()
      followFocusAfterModalClose(() => row)
      releaseBackgroundLock()
      // Nothing to follow until the row has focus.
      expect(scrollable.scrollTop).toBe(320)

      row.focus()
      for (let frame = 0; frame < 8; frame++) vi.runOnlyPendingTimers()
      expect(scrollable.scrollTop).toBe(expected)
      expect(row.scrollIntoView).toHaveBeenCalledTimes(expected ? 0 : 1)
    }
  )

  it("leaves the chat feed to its own scroll controller", () => {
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

    scrollState.scrollTop = 0
    vi.runOnlyPendingTimers()

    // DITTO-2108: scrollController.ts is the feed's only scroll writer.
    expect(scrollState.scrollTop).toBe(0)
  })

  it("defers background inert lock until after first paint and cancels return focus on override", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      setTimeout(() => callback(performance.now()), 0)
      return 1
    })

    const appRoot = document.createElement("div")
    appRoot.id = "root"
    const opener = document.createElement("button")
    const composer = document.createElement("textarea")
    appRoot.append(opener, composer)
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    const modalElement = document.createElement("div")
    modalElement.dataset.modalRoot = "true"
    modalElement.tabIndex = -1
    modalRoot.appendChild(modalElement)
    document.body.appendChild(modalRoot)

    setVisibleRect(opener)
    setVisibleRect(composer)
    setVisibleRect(modalElement)

    opener.focus()
    const release = activateModalFocusTrap({
      modalElement,
      onClose: vi.fn(),
    })

    // Background lock is deferred past first paint so opening does not force
    // a synchronous full-document style recalc before the dialog renders.
    expect(appRoot.inert).toBeFalsy()
    await Promise.resolve()
    expect(document.activeElement).toBe(modalElement)

    // After the post-paint task runs, background isolation is applied.
    vi.runAllTimers()
    expect(appRoot.inert).toBe(true)

    // Closing lifts inert; an explicit focus transfer (e.g. composer focus)
    // cancels pending modal return-focus so it never steals focus back.
    release()
    modalRoot.remove()
    expect(appRoot.inert).toBe(false)
    cancelPendingModalFocusRestore()
    composer.focus()
    vi.runAllTimers()
    expect(document.activeElement).toBe(composer)
  })
})
