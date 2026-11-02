import { flush } from "solid-js"
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { lockAppRootForModal } from "@/lib/modal-accessibility"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"

type Inertable = HTMLElement & { inert?: boolean }

function TestMenu(props: { onSelect: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Open menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={props.onSelect}>Unpublish</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

describe("DropdownMenu within an open modal", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    vi.runOnlyPendingTimers()
    flush()
    vi.useRealTimers()
    document.body.innerHTML = ""
  })

  it("mounts menu content into the non-inerted interactive overlay root", () => {
    // App root is a regular background <body> child that the modal isolates.
    const appRoot = document.createElement("div")
    appRoot.id = "root"
    document.body.appendChild(appRoot)

    // Stand-in for an open modal so the menu opens "above" a modal.
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    modalRoot.setAttribute("data-modal-root", "true")
    document.body.appendChild(modalRoot)

    render(() => <TestMenu onSelect={() => {}} />, { container: appRoot })

    // A modal is open: the background gets isolated (inert + aria-hidden).
    const release = lockAppRootForModal()
    expect((appRoot as Inertable).inert).toBe(true)
    expect(appRoot).toHaveAttribute("aria-hidden", "true")

    // Open the menu the way a user taps the toolbar's "more actions" button.
    const trigger = screen.getByText("Open menu")
    fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
    flush()
    fireEvent.click(trigger)
    flush()
    vi.runAllTimers()
    flush()

    const item = screen.getByText("Unpublish")
    const overlayRoot = getInteractiveOverlayRoot()

    // The menu lives inside the interactive overlay root, never as a bare
    // <body> child that the modal isolation would have inerted.
    expect(overlayRoot.contains(item)).toBe(true)
    expect(item.parentElement).not.toBe(document.body)

    // The overlay root (and therefore the menu) stays interactive.
    expect((overlayRoot as Inertable).inert).toBeFalsy()
    expect(overlayRoot).not.toHaveAttribute("aria-hidden", "true")
    expect(item.closest("[aria-hidden='true']")).toBeNull()

    release()
  })

  it.each(["content", "trigger"])(
    "does not steal focus from another menu's %s during delayed close",
    (destination) => {
      render(() => (
        <>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger>Old menu</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>Old item</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <div role="menu" data-expanded="" aria-label="Next menu">
            <button>Next item</button>
          </div>
          <button aria-haspopup="true" aria-expanded="true">
            Next trigger
          </button>
        </>
      ))
      const trigger = screen.getByRole("button", { name: "Old menu" })
      fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
      flush()
      fireEvent.click(trigger)
      flush()
      vi.runAllTimers()
      flush()
      fireEvent.keyDown(screen.getByText("Old item"), { key: "Escape" })
      flush()
      const next = screen.getByRole("button", {
        name: destination === "content" ? "Next item" : "Next trigger",
      })
      next.focus()
      flush()
      vi.runAllTimers()
      flush()
      expect(next).toHaveFocus()
    }
  )
})
