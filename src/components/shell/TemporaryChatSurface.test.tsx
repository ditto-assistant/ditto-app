import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { TemporaryChatEmptyState } from "./TemporaryChatSurface"

describe("TemporaryChatEmptyState", () => {
  it("keeps the temporary-chat promise concise", () => {
    render(() => <TemporaryChatEmptyState onSelectStarter={vi.fn()} />)

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Talk it through in a temporary chat.",
      })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Ditto can use your memories to help. The chat history is kept only on this device. Ditto deletes it after 24 hours, or the next time you open the app after that. Ditto and its AI providers still process your messages and files. Files Ditto creates, screenshots it takes and requests you're asked to approve are saved on our servers. So is anything you confirm, connect or save from this chat."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Reads memory, never writes it")).toBeNull()
    expect(screen.queryByText("Only on this device")).toBeNull()
    expect(screen.queryByText("Gone in a day")).toBeNull()
  })

  it("offers compact starters and sends the selected copy", async () => {
    const onSelectStarter = vi.fn()
    render(() => <TemporaryChatEmptyState onSelectStarter={onSelectStarter} />)

    const starters = screen.getByRole("group", {
      name: "Try a starting point",
    })
    expect(starters.querySelectorAll("button")).toHaveLength(3)

    await fireEvent.click(
      screen.getByRole("button", { name: "Draft something" })
    )
    flush()
    expect(onSelectStarter).toHaveBeenCalledWith("Draft something")
  })
})
