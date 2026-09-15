import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createSignal, Show } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import V2ContactSheet from "./V2ContactSheet"

vi.mock("./V2ChatContactsSidebar", () => ({
  default: (props: {
    detailContactId: string
    onCloseDetails: () => void
    onNavigate: () => void
  }) => (
    <section>
      <h2>{props.detailContactId}</h2>
      <button type="button" onClick={props.onCloseDetails}>
        Close details
      </button>
      <button type="button" onClick={props.onNavigate}>
        Open thread
      </button>
    </section>
  ),
}))

function Fixture() {
  const [open, setOpen] = createSignal(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Contact header
      </button>
      <Show when={open()}>
        <V2ContactSheet
          contactId="agent:research"
          onClose={() => setOpen(false)}
        />
      </Show>
    </>
  )
}

describe("V2ContactSheet", () => {
  it("traps focus, closes with Escape, and restores the thread header", async () => {
    render(() => <Fixture />)
    const header = screen.getByRole("button", { name: "Contact header" })
    vi.spyOn(header, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      width: 100,
      height: 44,
      top: 0,
      left: 0,
      right: 100,
      bottom: 44,
      toJSON: () => ({}),
    })
    header.focus()
    await fireEvent.click(header)
    const dialog = screen.getByRole("dialog", { name: "Contact details" })
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true)
    )
    const last = screen.getByRole("button", { name: "Open thread" })
    last.focus()
    await fireEvent.keyDown(last, { key: "Tab" })
    expect(screen.getByRole("button", { name: "Close details" })).toHaveFocus()
    await fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await waitFor(() => expect(header).toHaveFocus())
  })

  it("dismisses after thread navigation or a scrim click", async () => {
    render(() => <Fixture />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Contact header" })
    )
    await fireEvent.click(screen.getByRole("button", { name: "Open thread" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    await fireEvent.click(
      screen.getByRole("button", { name: "Contact header" })
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Close contact details" })
    )
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})
