import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { V2TemporaryChatEmptyState } from "./V2TemporaryChatSurface"

describe("V2TemporaryChatEmptyState", () => {
  it("keeps the temporary-chat promise concise", () => {
    render(() => <V2TemporaryChatEmptyState onSelectStarter={vi.fn()} />)

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Talk it through. Nothing sticks.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Ditto can use your memories to help, but nothing from this chat is saved. It stays on this device and disappears after 24 hours."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Reads memory, never writes it")).toBeNull()
    expect(screen.queryByText("Only on this device")).toBeNull()
    expect(screen.queryByText("Gone in a day")).toBeNull()
  })

  it("offers compact starters and sends the selected copy", async () => {
    const onSelectStarter = vi.fn()
    render(() => (
      <V2TemporaryChatEmptyState onSelectStarter={onSelectStarter} />
    ))

    const starters = screen.getByRole("group", {
      name: "Try a starting point",
    })
    expect(starters.querySelectorAll("button")).toHaveLength(3)

    await fireEvent.click(
      screen.getByRole("button", { name: "Draft something off the record" })
    )
    flush()
    expect(onSelectStarter).toHaveBeenCalledWith(
      "Draft something off the record"
    )
  })
})
