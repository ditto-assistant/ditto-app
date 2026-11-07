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

function Menu(props: { onCloseAutoFocus?: (event: Event) => void }) {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <button type="button">Chosen focus</button>
      <DropdownMenu open={open()} onOpenChange={setOpen} modal={false}>
        <DropdownMenu.Trigger>Open menu</DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content onCloseAutoFocus={props.onCloseAutoFocus}>
            <DropdownMenu.Item>Menu action</DropdownMenu.Item>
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
})
