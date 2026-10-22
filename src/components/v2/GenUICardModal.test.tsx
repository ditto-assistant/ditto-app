import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { V2AttentionCard } from "@/components/v2/v2AttentionCard"
import { closeV2CardModal, openV2CardModal } from "@/components/v2/v2CardModal"
import { GenUICardModal } from "./GenUICardModal"

const card: V2AttentionCard = {
  id: "ask-user-card",
  kind: "gen_ui",
  uiId: "ask-user-ui",
  sizeHint: "huge",
  metadata: () => ({
    eyebrow: "ASK USER",
    title: "A few focused questions",
    status: "attention",
    complete: false,
  }),
  render: (controls) => (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        controls.resolve()
      }}
    >
      <label for="ask-user-answer">Answer</label>
      <input id="ask-user-answer" />
      <button type="submit">Submit answers</button>
    </form>
  ),
}

afterEach(() => {
  closeV2CardModal()
  cleanup()
})

describe("GenUICardModal", () => {
  it("renders in the shared top drawer and restores focus after closing", async () => {
    render(() => (
      <div data-testid="chat-stage">
        <button type="button" onClick={() => openV2CardModal(card.id)}>
          Open questions
        </button>
        <GenUICardModal cards={[card]} />
      </div>
    ))

    const trigger = screen.getByRole("button", { name: "Open questions" })
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      width: 160,
      height: 44,
      top: 0,
      right: 160,
      bottom: 44,
      left: 0,
      toJSON: () => ({}),
    })
    trigger.focus()
    await fireEvent.click(trigger)

    const dialog = await screen.findByRole("dialog", {
      name: "A few focused questions",
    })
    // Card modals share the top drawer with every other dialog.
    expect(dialog.closest("#v2-top-drawer-root")).not.toBeNull()
    expect(dialog).toHaveAttribute("data-modal-root", "true")
    expect(dialog).toHaveAttribute("data-size", "huge")

    const closeCard = screen.getByRole("button", { name: "Close card" })
    await waitFor(() => expect(closeCard).toHaveFocus())
    // A real keypress starts at the focused element and bubbles to document.
    await fireEvent.keyDown(closeCard, { key: "Escape" })

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("can be submitted and opened again without remounting the chat stage", async () => {
    const view = render(() => (
      <div data-testid="chat-stage">
        <GenUICardModal cards={[card]} />
      </div>
    ))
    const stage = screen.getByTestId("chat-stage")

    openV2CardModal(card.id)
    await fireEvent.input(await screen.findByLabelText("Answer"), {
      target: { value: "Build a prototype" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Submit answers" })
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByTestId("chat-stage")).toBe(stage)

    openV2CardModal(card.id)
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    expect(view.container.querySelector("[data-testid='chat-stage']")).toBe(
      stage
    )
  })
})
