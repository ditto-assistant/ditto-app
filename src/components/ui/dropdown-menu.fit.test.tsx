import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"

const { shift } = vi.hoisted(() => ({ shift: vi.fn() }))
vi.mock("@floating-ui/dom", async (importOriginal) => {
  const original = await importOriginal<typeof import("@floating-ui/dom")>()
  shift.mockImplementation(original.shift)
  return { ...original, shift }
})

/** Opens the menu and says whether it may slide over its trigger. */
async function mayCoverTrigger(pointerType: string) {
  render(() => (
    <DropdownMenu>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ))
  const trigger = screen.getByRole("button", { name: "Actions" })
  fireEvent.pointerDown(trigger, { button: 0, pointerType })
  flush()
  fireEvent.click(trigger)
  await screen.findByRole("menuitem", { name: "Delete" })
  return shift.mock.lastCall?.[0].crossAxis
}

describe("a menu taller than the room beside its trigger (DITTO-5145)", () => {
  afterEach(() => {
    cleanup()
    shift.mockClear()
  })

  it("slides over the trigger when opened by touch", async () => {
    expect(await mayCoverTrigger("touch")).toBe(true)
  })

  it("stays beside it for a mouse, whose release would pick an item", async () => {
    expect(await mayCoverTrigger("mouse")).toBe(false)
  })
})
