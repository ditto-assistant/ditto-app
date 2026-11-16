import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { getInteractiveOverlayRoot } from "@/lib/interactive-overlay-root"
import { getTopDrawerPortalRoot } from "@/lib/topDrawer"

import { Dialog, DialogContent, DialogTitle } from "./dialog"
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

/** Opens a Kobalte trigger the way a mouse press does. */
function press(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" })
  flush()
  fireEvent.click(trigger)
  flush()
  vi.runAllTimers()
  flush()
}

/** True when `a` comes after `b` in document order. */
const follows = (a: Node, b: Node) =>
  !!(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)

function Menu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>More actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Copy</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Pop() {
  return (
    <Popover>
      <PopoverTrigger>Recalled</PopoverTrigger>
      <PopoverPortal>
        <PopoverContent>Memory row</PopoverContent>
      </PopoverPortal>
    </Popover>
  )
}

// The audit dialog for agent traffic portals into #v2-top-drawer-root, a
// stacking context at z-index 4000. A menu or popover opened from inside it
// and portalled elsewhere on <body> painted underneath the dialog.
describe("overlays opened inside a dialog", () => {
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

  it("join the dialog's layer, after the dialog", () => {
    render(() => (
      <Dialog open>
        <DialogContent data-testid="dialog">
          <DialogTitle>Message from Grok Bot via MCP</DialogTitle>
          <Menu />
          <Pop />
        </DialogContent>
      </Dialog>
    ))
    flush()
    const drawer = getTopDrawerPortalRoot()
    const dialog = screen.getByTestId("dialog")
    expect(drawer.contains(dialog)).toBe(true)

    press(screen.getByText("More actions"))
    const item = screen.getByText("Copy")
    expect(drawer.contains(item)).toBe(true)
    expect(dialog.contains(item)).toBe(false)
    expect(follows(item, dialog)).toBe(true)

    press(screen.getByText("Recalled"))
    const row = screen.getByText("Memory row")
    expect(drawer.contains(row)).toBe(true)
    expect(follows(row, dialog)).toBe(true)
  })

  it("keep their usual roots outside a dialog", () => {
    render(() => (
      <>
        <Menu />
        <Pop />
      </>
    ))
    press(screen.getByText("More actions"))
    expect(getInteractiveOverlayRoot().contains(screen.getByText("Copy"))).toBe(
      true
    )
    press(screen.getByText("Recalled"))
    const row = screen.getByText("Memory row")
    expect(document.getElementById("v2-top-drawer-root")?.contains(row)).not.toBe(
      true
    )
  })
})
