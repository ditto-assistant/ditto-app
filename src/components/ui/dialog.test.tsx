import { fireEvent, render, screen } from "@solidjs/testing-library"
import { AlertDialog } from "@kobalte/core/alert-dialog"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  lockAppRootForModal,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"

import { Dialog, DialogContent } from "./dialog"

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

function TestDialog() {
  const [open, setOpen] = createSignal(false)
  let triggerRef: HTMLButtonElement | undefined

  return (
    <>
      <button
        ref={(element) => {
          triggerRef = element
        }}
        onClick={() => setOpen(true)}
      >
        Open dialog
      </button>

      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            restoreFocusAfterModalClose(triggerRef)
          }}
        >
          <button onClick={() => setOpen(false)}>Close dialog</button>
        </DialogContent>
      </Dialog>
    </>
  )
}

describe("DialogContent", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ""
    window.scrollTo = vi.fn()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("dismisses through the shared close control and releases background focus lock", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)
    render(() => <TestDialog />, { container: appRoot })
    const trigger = screen.getByRole("button", { name: "Open dialog" })
    setVisibleRect(trigger)
    fireEvent.click(trigger)
    await Promise.resolve()
    const close = screen.getByRole("button", { name: "Dismiss" })
    fireEvent.click(close)
    await Promise.resolve()
    vi.runAllTimers()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(appRoot).not.toHaveAttribute("aria-hidden")
    expect(appRoot.inert).toBe(false)
  })

  it("does not mount a page-blocking overlay for a non-modal drawer", async () => {
    render(() => (
      <Dialog defaultOpen modal={false}>
        <DialogContent>Insert link</DialogContent>
      </Dialog>
    ))

    await screen.findByRole("dialog")
    expect(document.querySelector("[data-slot='dialog-overlay']")).toBeNull()
    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
  })

  it("releases the app-root lock for controlled dialogs that stay mounted", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    render(() => <TestDialog />, { container: appRoot })

    const trigger = screen.getByRole("button", { name: "Open dialog" })
    setVisibleRect(trigger)

    fireEvent.click(trigger)
    await Promise.resolve()
    vi.runAllTimers()

    const closeButton = screen.getByRole("button", {
      name: "Close dialog",
    })
    const dialogContent = closeButton.closest(
      "[data-slot='dialog-content']"
    ) as HTMLElement | null

    expect(dialogContent).not.toBeNull()
    setVisibleRect(dialogContent!)

    expect(document.body).toHaveAttribute("data-modal-root-lock-count", "1")
    expect(appRoot).toHaveAttribute("aria-hidden", "true")
    expect((appRoot as HTMLElement & { inert?: boolean }).inert).toBe(true)

    fireEvent.click(closeButton)
    await Promise.resolve()
    vi.runAllTimers()
    await Promise.resolve()

    expect(document.body).not.toHaveAttribute("data-modal-root-lock-count")
    expect(appRoot).not.toHaveAttribute("aria-hidden")
    expect((appRoot as HTMLElement & { inert?: boolean }).inert).toBe(false)
  })

  it("keeps an ordinary dialog after the root AlertDialog namespace loads", async () => {
    // Kobalte 0.13 mutated a shared compound namespace while building
    // AlertDialog; keep loading it first so a regression would surface here.
    expect(AlertDialog.Content).toBeDefined()

    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.appendChild(modalRoot)

    render(() => <TestDialog />, { container: appRoot })
    const trigger = screen.getByRole("button", { name: "Open dialog" })
    setVisibleRect(trigger)
    fireEvent.click(trigger)

    await Promise.resolve()
    expect(screen.getByRole("dialog")).toHaveAttribute(
      "data-slot",
      "dialog-content"
    )
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }))
    await Promise.resolve()
    vi.runAllTimers()
  })

  it.each(["dialog-first", "custom-first"])(
    "shares ARIA ownership across layout reattachment and %s cleanup",
    async (order) => {
      const appRoot = document.createElement("div")
      appRoot.id = "root"
      const layout = document.createElement("main")
      const appButton = document.createElement("button")
      appButton.textContent = "App action"
      layout.appendChild(appButton)
      appRoot.appendChild(layout)
      document.body.appendChild(appRoot)
      const modalRoot = document.createElement("div")
      modalRoot.id = "modal-root"
      document.body.appendChild(modalRoot)
      const customModal = document.createElement("div")
      customModal.dataset.modalRoot = "true"
      modalRoot.appendChild(customModal)
      const releaseCustomModal = lockAppRootForModal()
      render(() => <TestDialog />, { container: customModal })
      fireEvent.click(screen.getByRole("button", { name: "Open dialog" }))
      await Promise.resolve()
      layout.remove()
      appRoot.appendChild(layout)
      await Promise.resolve()
      if (order === "dialog-first")
        fireEvent.click(screen.getByRole("button", { name: "Close dialog" }))
      else releaseCustomModal()
      await Promise.resolve()
      vi.runAllTimers()
      expect(appRoot).toHaveAttribute("aria-hidden", "true")
      expect(appRoot.inert).toBe(true)
      expect(
        screen.queryByRole("button", { name: "App action" })
      ).not.toBeInTheDocument()
      if (order === "dialog-first") releaseCustomModal()
      else fireEvent.click(screen.getByRole("button", { name: "Close dialog" }))
      await Promise.resolve()
      vi.runAllTimers()
      expect(layout).not.toHaveAttribute("aria-hidden")
      expect(appRoot).not.toHaveAttribute("aria-hidden")
      expect(appRoot.inert).toBe(false)
      expect(screen.getByRole("button", { name: "App action" })).toBe(appButton)
    }
  )
})
