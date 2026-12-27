import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

function Menu(props: {
  modal?: boolean
  onOpenAutoFocus?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
  onSelect?: () => void
}) {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <textarea aria-label="Composer" />
      <button type="button">Chosen focus</button>
      <DropdownMenu
        open={open()}
        onOpenChange={setOpen}
        modal={props.modal ?? false}
      >
        <DropdownMenu.Trigger
          onPointerDown={(event: PointerEvent) => {
            if (document.activeElement?.tagName === "TEXTAREA") {
              event.preventDefault()
            }
          }}
          onMouseDown={(event: MouseEvent) => {
            if (document.activeElement?.tagName === "TEXTAREA") {
              event.preventDefault()
            }
          }}
        >
          Open menu
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            onOpenAutoFocus={props.onOpenAutoFocus}
            onCloseAutoFocus={props.onCloseAutoFocus}
          >
            <DropdownMenu.Item onSelect={props.onSelect}>
              Menu action
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu>
    </>
  )
}

async function openMenu() {
  const trigger = screen.getByRole("button", { name: "Open menu" })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: "ArrowDown" })
  fireEvent.keyUp(trigger, { key: "ArrowDown" })
  const item = await screen.findByRole("menuitem", { name: "Menu action" })
  await waitFor(() => expect(item).toHaveFocus(), { timeout: 500 })
  return { trigger, item }
}

beforeEach(() => {
  // jsdom has no scrolling implementation; Kobalte scrolls the focused item.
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

describe("patched dropdown close autofocus", () => {
  it("honors callback preventDefault and retains its chosen focus", async () => {
    const onCloseAutoFocus = vi.fn((event: Event) => {
      event.preventDefault()
      screen.getByRole("button", { name: "Chosen focus" }).focus()
    })
    render(() => <Menu onCloseAutoFocus={onCloseAutoFocus} />)
    const { trigger, item } = await openMenu()
    const restoreOldTrigger = vi.spyOn(trigger, "focus")

    fireEvent.keyDown(item, { key: "Escape" })
    // Exercise the real deferred focus-scope cleanup, with a bounded wait.
    // Import the package primitive directly so an app wrapper cannot mask it.
    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledOnce(), {
      timeout: 500,
    })
    expect(screen.queryByRole("menu")).toBeNull()
    expect(screen.getByRole("button", { name: "Chosen focus" })).toHaveFocus()
    expect(restoreOldTrigger).not.toHaveBeenCalled()
  })

  it("still restores the trigger after an ordinary Escape", async () => {
    const onCloseAutoFocus = vi.fn()
    render(() => <Menu onCloseAutoFocus={onCloseAutoFocus} />)
    const { trigger, item } = await openMenu()
    const restoreTrigger = vi.spyOn(trigger, "focus")

    fireEvent.keyDown(item, { key: "Escape" })
    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledOnce(), {
      timeout: 500,
    })
    expect(screen.queryByRole("menu")).toBeNull()
    expect(trigger).toHaveFocus()
    expect(restoreTrigger).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    "honors onOpenAutoFocus preventDefault (modal=%s) so an active textarea keeps focus",
    async (modal) => {
      const onOpenAutoFocus = vi.fn((event: Event) => {
        event.preventDefault()
      })
      render(() => <Menu modal={modal} onOpenAutoFocus={onOpenAutoFocus} />)
      const textarea = screen.getByRole("textbox", { name: "Composer" })
      const trigger = screen.getByRole("button", { name: "Open menu" })
      const onBlur = vi.fn()
      textarea.addEventListener("blur", onBlur)
      textarea.focus()
      expect(textarea).toHaveFocus()

      fireEvent.pointerDown(trigger, { button: 0, pointerType: "touch" })
      fireEvent.pointerUp(trigger, { button: 0, pointerType: "touch" })
      fireEvent.click(trigger)

      await screen.findByRole("menuitem", { name: "Menu action" })
      // Wait for Kobalte's deferred tryAutoFocus (setTimeout 0) and afterPaint
      // (double rAF) focus-trap hooks to run.
      await waitFor(() => expect(onOpenAutoFocus).toHaveBeenCalledOnce(), {
        timeout: 500,
      })
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )

      expect(onOpenAutoFocus).toHaveBeenCalledOnce()
      expect(textarea).toHaveFocus()
      expect(onBlur).not.toHaveBeenCalled()
    }
  )
})

describe("patched modal dropdown open focus", () => {
  // Item focus runs on a timer and the focus trap on animation frames, so
  // either can finish first. Hold the frames to pick the order.
  it.each(["before", "after"])(
    "keeps focus on the highlighted item when the trap runs %s item focus",
    async (trapRuns) => {
      const frames: FrameRequestCallback[] = []
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) =>
        frames.push(frame)
      )
      const runFrames = () => {
        while (frames.length > 0) frames.shift()?.(performance.now())
      }
      const onSelect = vi.fn()
      render(() => <Menu modal onSelect={onSelect} />)
      const trigger = screen.getByRole("button", { name: "Open menu" })
      trigger.focus()
      fireEvent.keyDown(trigger, { key: "Enter" })
      const item = await screen.findByRole("menuitem", { name: "Menu action" })

      if (trapRuns === "before") runFrames()
      await waitFor(() => expect(item).toHaveFocus(), { timeout: 500 })
      runFrames()

      expect(item).toHaveFocus()
      fireEvent.keyDown(document.activeElement!, { key: "Enter" })
      expect(onSelect).toHaveBeenCalledOnce()
    }
  )
})
