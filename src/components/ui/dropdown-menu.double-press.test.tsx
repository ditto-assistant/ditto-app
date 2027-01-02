import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"

const press = (item: HTMLElement) =>
  fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })

function renderMenu(onSelect: () => void, staysOpen = false) {
  const [open, setOpen] = createSignal(true)
  const [checked, setChecked] = createSignal(false)
  render(() => (
    <DropdownMenu open={open()} onOpenChange={setOpen}>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem closeOnSelect={!staysOpen} onSelect={onSelect}>
          Favorite
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem
          closeOnSelect
          checked={checked()}
          onChange={setChecked}
        >
          Pin
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ))
  return { open, setOpen, checked }
}

describe("double-clicking a dropdown menu item (DITTO-5413)", () => {
  afterEach(cleanup)

  it("runs the action once when both clicks come before the menu closes", async () => {
    const onSelect = vi.fn()
    const { open } = renderMenu(onSelect)
    const item = await screen.findByRole("menuitem", { name: "Favorite" })
    press(item)
    press(item)
    expect(onSelect).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(open()).toBe(false))
  })

  it("ignores a press on a menu that is fading out", async () => {
    const onSelect = vi.fn()
    const { setOpen } = renderMenu(onSelect)
    const item = await screen.findByRole("menuitem", { name: "Favorite" })
    setOpen(false)
    flush()
    press(item)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("leaves an on/off item on", async () => {
    const { open, checked } = renderMenu(vi.fn())
    const item = await screen.findByRole("menuitemcheckbox", { name: "Pin" })
    press(item)
    flush()
    press(item)
    await waitFor(() => expect(open()).toBe(false))
    expect(checked()).toBe(true)
  })

  it("works again once the menu is reopened", async () => {
    const onSelect = vi.fn()
    const { open, setOpen } = renderMenu(onSelect)
    press(await screen.findByRole("menuitem", { name: "Favorite" }))
    await waitFor(() => expect(open()).toBe(false))
    setOpen(true)
    flush()
    press(await screen.findByRole("menuitem", { name: "Favorite" }))
    expect(onSelect).toHaveBeenCalledTimes(2)
  })

  it("takes every press on an item that keeps the menu open", async () => {
    const onSelect = vi.fn()
    renderMenu(onSelect, true)
    const item = await screen.findByRole("menuitem", { name: "Favorite" })
    press(item)
    press(item)
    expect(onSelect).toHaveBeenCalledTimes(2)
  })
})
