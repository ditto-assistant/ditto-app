import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { AlertDialog } from "@kobalte/core/alert-dialog"
import { createSignal, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  lockAppRootForModal,
  restoreFocusAfterModalClose,
} from "@/lib/modal-accessibility"

import { Button } from "./button"
import { Dialog, DialogContent } from "./dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "./popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"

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
    cleanup()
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

  it("restores focus to the opener button on Escape for a controlled dialog without DialogTrigger (DITTO-2838)", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    function ControlledAppDialog() {
      const [open, setOpen] = createSignal(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open Linear
          </button>
          <Dialog open={open()} onOpenChange={setOpen}>
            <DialogContent>
              <button type="button">Manage account</button>
            </DialogContent>
          </Dialog>
        </>
      )
    }

    render(() => <ControlledAppDialog />, { container: appRoot })
    const opener = screen.getByRole("button", { name: "Open Linear" })
    setVisibleRect(opener)
    opener.focus()
    expect(opener).toHaveFocus()

    fireEvent.click(opener)
    await Promise.resolve()
    vi.advanceTimersByTime(100)

    const dialog = screen.getByRole("dialog")
    expect(dialog).toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: "Escape" })
    await Promise.resolve()
    vi.advanceTimersByTime(250)
    await Promise.resolve()

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it("restores focus to the opener button on Escape when a conditionally mounted dialog unmounts on close (DITTO-2838)", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    function ConditionalAppDialog() {
      const [selected, setSelected] = createSignal<string | null>(null)
      return (
        <>
          <button type="button" onClick={() => setSelected("notion")}>
            Open Notion
          </button>
          <Show when={selected()} keyed>
            {(_slug) => (
              <Dialog
                open
                onOpenChange={(nextOpen) => {
                  if (!nextOpen) setSelected(null)
                }}
              >
                <DialogContent>
                  <button type="button">Disconnect Notion</button>
                </DialogContent>
              </Dialog>
            )}
          </Show>
        </>
      )
    }

    render(() => <ConditionalAppDialog />, { container: appRoot })
    const opener = screen.getByRole("button", { name: "Open Notion" })
    setVisibleRect(opener)
    opener.focus()
    expect(opener).toHaveFocus()

    fireEvent.click(opener)
    await Promise.resolve()
    vi.advanceTimersByTime(100)

    const dialog = screen.getByRole("dialog")
    expect(dialog).toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: "Escape" })
    await Promise.resolve()
    vi.advanceTimersByTime(250)
    await Promise.resolve()

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it("restores focus to the trigger when closing a non-modal Popover with Escape (DITTO-3835)", async () => {
    render(() => (
      <Popover>
        <PopoverTrigger>Filter and sort files</PopoverTrigger>
        <PopoverPortal>
          <PopoverContent>
            <button type="button">PDF</button>
          </PopoverContent>
        </PopoverPortal>
      </Popover>
    ))

    const trigger = screen.getByRole("button", {
      name: "Filter and sort files",
    })
    trigger.focus()
    fireEvent.click(trigger)
    await Promise.resolve()
    vi.runAllTimers()

    const pdfOption = screen.getByRole("button", { name: "PDF" })
    pdfOption.focus()
    expect(pdfOption).toHaveFocus()

    fireEvent.keyDown(pdfOption, { key: "Escape" })
    await Promise.resolve()
    vi.runAllTimers()
    await Promise.resolve()

    expect(screen.queryByRole("button", { name: "PDF" })).toBeNull()
    expect(trigger).toHaveFocus()
  })

  it("cancels deferred dialog focus restore when a non-modal overlay takes focus during close", async () => {
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    const overlay = document.createElement("div")
    const overlayInput = document.createElement("button")
    overlayInput.type = "button"
    overlayInput.textContent = "Non-modal overlay action"
    overlay.appendChild(overlayInput)
    document.body.appendChild(overlay)
    setVisibleRect(overlayInput)

    function ControlledAppDialog() {
      const [open, setOpen] = createSignal(false)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open Settings App
          </button>
          <Dialog open={open()} onOpenChange={setOpen}>
            <DialogContent>
              <button type="button">Manage</button>
            </DialogContent>
          </Dialog>
        </>
      )
    }

    render(() => <ControlledAppDialog />, { container: appRoot })
    const opener = screen.getByRole("button", { name: "Open Settings App" })
    setVisibleRect(opener)
    opener.focus()
    fireEvent.click(opener)
    await Promise.resolve()
    vi.advanceTimersByTime(100)

    const dialog = screen.getByRole("dialog")
    fireEvent.keyDown(dialog, { key: "Escape" })
    // A non-modal overlay takes focus before the deferred restore runs.
    overlayInput.focus()
    expect(overlayInput).toHaveFocus()

    await Promise.resolve()
    vi.advanceTimersByTime(250)
    await Promise.resolve()

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(overlayInput).toHaveFocus()
  })

  it("does not steal focus back to the Popover trigger on Escape when focus has moved outside the popover", async () => {
    render(() => (
      <>
        <Popover>
          <PopoverTrigger>Filter and sort files</PopoverTrigger>
          <PopoverPortal>
            <PopoverContent>
              <button type="button">PDF</button>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
        <button type="button">Outside control</button>
      </>
    ))

    const trigger = screen.getByRole("button", {
      name: "Filter and sort files",
    })
    const outside = screen.getByRole("button", { name: "Outside control" })
    trigger.focus()
    fireEvent.click(trigger)
    await Promise.resolve()
    vi.runAllTimers()

    expect(screen.getByRole("button", { name: "PDF" })).toBeInTheDocument()

    outside.focus()
    expect(outside).toHaveFocus()

    fireEvent.keyDown(outside, { key: "Escape" })
    await Promise.resolve()
    vi.runAllTimers()
    await Promise.resolve()

    expect(screen.queryByRole("button", { name: "PDF" })).toBeNull()
    expect(outside).toHaveFocus()
  })

  it("does not override a synchronous focus redirect during Popover Escape dismissal", async () => {
    const redirected = document.createElement("button")
    redirected.type = "button"
    redirected.textContent = "Redirected target"
    document.body.appendChild(redirected)

    const redirectOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        redirected.focus()
      }
    }
    window.addEventListener("keydown", redirectOnEscape)
    try {
      render(() => (
        <Popover>
          <PopoverTrigger>Filter and sort files</PopoverTrigger>
          <PopoverPortal>
            <PopoverContent>
              <button type="button">PDF</button>
            </PopoverContent>
          </PopoverPortal>
        </Popover>
      ))

      const trigger = screen.getByRole("button", {
        name: "Filter and sort files",
      })
      trigger.focus()
      fireEvent.click(trigger)
      await Promise.resolve()
      vi.runAllTimers()

      const pdfOption = screen.getByRole("button", { name: "PDF" })
      pdfOption.focus()
      expect(pdfOption).toHaveFocus()

      fireEvent.keyDown(pdfOption, { key: "Escape" })
      await Promise.resolve()
      vi.runAllTimers()
      await Promise.resolve()

      expect(screen.queryByRole("button", { name: "PDF" })).toBeNull()
      expect(redirected).toHaveFocus()
    } finally {
      window.removeEventListener("keydown", redirectOnEscape)
    }
  })

  it("renders a single focusable button with aria-describedby for polymorphic TooltipTrigger as Button and DropdownMenuTrigger (DITTO-2666)", async () => {
    render(() => (
      <div>
        <Tooltip>
          <TooltipTrigger as={Button} variant="ghost" aria-label="Open camera">
            Cam
          </TooltipTrigger>
          <TooltipContent>Camera tooltip</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger
              as={DropdownMenuTrigger}
              aria-label="Memory recall on"
            >
              Recall
            </TooltipTrigger>
            <TooltipContent>Memory recall tooltip</TooltipContent>
          </Tooltip>
          <DropdownMenuContent>
            <DropdownMenuItem>Toggle</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ))

    const buttons = screen.getAllByRole("button")
    expect(buttons).toHaveLength(2)
    for (const button of buttons) {
      expect(button.closest("button")).toBe(button)
    }

    const cameraBtn = screen.getByRole("button", { name: "Open camera" })
    fireEvent.focus(cameraBtn)
    await Promise.resolve()
    vi.advanceTimersByTime(50)
    await Promise.resolve()

    expect(cameraBtn.getAttribute("aria-describedby")).toBeTruthy()
    const describedById = cameraBtn.getAttribute("aria-describedby")!
    expect(document.getElementById(describedById)?.textContent).toContain(
      "Camera tooltip"
    )
  })
})
