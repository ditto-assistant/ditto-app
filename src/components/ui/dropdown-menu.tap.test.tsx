import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"

async function openMenu(removesRow: boolean) {
  const [row, setRow] = createSignal(true)
  const itemRef = vi.fn()
  render(() => (
    <Show when={row()}>
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            ref={itemRef}
            onSelect={() => removesRow && setRow(false)}
          >
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  ))
  const trigger = screen.getByRole("button", { name: "Actions" })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  const item = await screen.findByRole("menuitem", { name: "Remove" })
  expect(itemRef).toHaveBeenCalledWith(item)
  return item
}

describe("tapping a dropdown menu item (DITTO-4466)", () => {
  afterEach(cleanup)

  const tap = (item: HTMLElement) => {
    fireEvent.pointerUp(item, { button: 0, pointerType: "touch" })
    flush()
    const end = new Event("touchend", { bubbles: true, cancelable: true })
    item.dispatchEvent(end)
    return end
  }

  it("drops the tap's click once the action has removed the menu", async () => {
    const item = await openMenu(true)
    const end = tap(item)
    await waitFor(() => expect(item).not.toBeInTheDocument())
    expect(end.defaultPrevented).toBe(true)
  })

  it("leaves the tap alone while the menu is still there", async () => {
    expect(tap(await openMenu(false)).defaultPrevented).toBe(false)
  })
})
