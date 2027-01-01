import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ConfirmationDialogProvider,
  useConfirmationDialog,
} from "./useConfirmationDialog"

function RowMenu() {
  const { showConfirmationDialog } = useConfirmationDialog()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger>Row actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          onSelect={() =>
            showConfirmationDialog({
              title: "Delete this?",
              content: "It can't be undone.",
              confirmLabel: "Delete",
            })
          }
        >
          Delete row
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const visibleRect = {
  width: 100,
  height: 40,
  top: 0,
  left: 0,
  right: 100,
  bottom: 40,
  x: 0,
  y: 0,
  toJSON: () => ({}),
}

beforeEach(() => {
  // jsdom has no layout or scrolling: focus restoration skips zero-size
  // elements, and Kobalte scrolls the focused item.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    visibleRect
  )
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value: vi.fn(),
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it.each(["Escape", "Cancel"])(
  "returns focus to the menu's trigger after %s when frames are slow (DITTO-4328)",
  async (dismissal) => {
    // The dialog opens on the next frame. Hold it until the menu has closed.
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) =>
      frames.push(frame)
    )
    // One frame at a time, as a browser does: effects settle in between.
    const runFrame = () => {
      for (const frame of frames.splice(0)) frame(performance.now())
      flush()
    }
    render(() => (
      <ConfirmationDialogProvider>
        <RowMenu />
      </ConfirmationDialogProvider>
    ))
    const trigger = screen.getByRole("button", { name: "Row actions" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter" })
    const item = await screen.findByRole("menuitem", { name: "Delete row" })
    await waitFor(() => expect(item).toHaveFocus())
    fireEvent.keyDown(item, { key: "Enter" })
    await waitFor(() => expect(item).not.toBeInTheDocument())
    expect(document.body).toHaveFocus()

    await waitFor(() => {
      runFrame()
      expect(screen.getByRole("dialog")).toContainElement(
        document.activeElement as HTMLElement
      )
    })
    if (dismissal === "Escape") {
      fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    } else {
      const cancel = screen.getByRole("button", { name: /^Cancel/ })
      expect(cancel).toHaveFocus()
      const held = { key: "Enter", repeat: true }
      expect(await fireEvent.keyDown(cancel, held)).toBe(false)
      expect(
        await fireEvent.keyDown(cancel, { ...held, isComposing: true })
      ).toBe(true)
      expect(await fireEvent.keyDown(cancel, { key: " ", repeat: true })).toBe(
        true
      )
      expect(await fireEvent.keyDown(cancel, { key: "Enter" })).toBe(true)
      fireEvent.click(cancel)
    }

    await waitFor(() => {
      runFrame()
      expect(trigger).toHaveFocus()
    })
  }
)
