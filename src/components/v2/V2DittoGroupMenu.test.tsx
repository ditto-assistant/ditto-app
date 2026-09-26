import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import V2DittoGroupMenu from "./V2DittoGroupMenu"

vi.mock("./V2NewAgentSheet", () => ({
  default: (props: { onClose: () => void; onCreated?: () => void }) => (
    <div role="dialog" aria-label="New Ditto">
      <button onClick={props.onClose}>Cancel</button>
      <button onClick={props.onCreated}>Create</button>
    </div>
  ),
}))

describe("V2DittoGroupMenu", () => {
  it("opens creation with the keyboard and restores focus on cancel", async () => {
    const onNavigate = vi.fn()
    render(() => <V2DittoGroupMenu onNavigate={onNavigate} />)
    const trigger = screen.getByRole("button", { name: "Ditto options" })
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const item = await screen.findByRole("menuitem", { name: "New Ditto" })
    await fireEvent.keyDown(item, { key: "Enter" })
    const sheet = await screen.findByRole("dialog", { name: "New Ditto" })
    expect(onNavigate).not.toHaveBeenCalled()
    await fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it("keeps the drawer mounted until creation succeeds", async () => {
    const onNavigate = vi.fn()
    render(() => <V2DittoGroupMenu onNavigate={onNavigate} />)
    await fireEvent.pointerDown(
      screen.getByRole("button", { name: "Ditto options" }),
      {
        button: 0,
        pointerType: "mouse",
      }
    )
    const item = await screen.findByRole("menuitem", { name: "New Ditto" })
    await fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" })
    await fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" })
    await fireEvent.click(item)
    const sheet = await screen.findByRole("dialog", { name: "New Ditto" })
    expect(onNavigate).not.toHaveBeenCalled()
    await fireEvent.click(within(sheet).getByRole("button", { name: "Create" }))
    expect(onNavigate).toHaveBeenCalledOnce()
  })
})
