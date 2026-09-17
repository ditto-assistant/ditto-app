/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearFileSuggestionReviewRequest,
  requestFileSuggestionReview,
} from "@/hooks/useHomeScreen"
import V2FileSuggestionsReviewDialog from "./V2FileSuggestionsReviewDialog"

const originalShowModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  "showModal"
)

vi.mock("./V2FileSuggestionsReview", () => ({
  V2FileSuggestionsReview: (props: { onDone: () => void }) => (
    <button type="button" autofocus onClick={props.onDone}>
      Close review
    </button>
  ),
}))

describe("V2 file suggestion review dialog", () => {
  afterEach(() => {
    clearFileSuggestionReviewRequest()
    vi.restoreAllMocks()
    if (originalShowModalDescriptor) {
      Object.defineProperty(
        HTMLDialogElement.prototype,
        "showModal",
        originalShowModalDescriptor
      )
    } else {
      Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
    }
  })

  it("keeps the review modal and focusable on pre-showModal WebViews", async () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: undefined,
    })
    requestFileSuggestionReview({
      kgID: "",
      workspaceName: "Main Memory",
      canWrite: true,
      accessState: "available",
    })

    const view = render(() => (
      <>
        <main class="v2-shell">Shell</main>
        <V2FileSuggestionsReviewDialog />
      </>
    ))
    const shell = view.container.querySelector<HTMLElement>(".v2-shell")!
    const dialog = await screen.findByRole("dialog", {
      name: "Review file organization",
    })

    expect(dialog).toHaveAttribute("open")
    expect(dialog).toHaveAttribute("data-fallback", "true")
    expect(shell.inert).toBe(true)
    expect(shell).toHaveStyle({ pointerEvents: "none" })
    expect(shell).toHaveAttribute("aria-hidden", "true")
    expect(document.documentElement).toHaveStyle({ overflow: "hidden" })
    expect(screen.getByRole("button", { name: "Close review" })).toHaveFocus()

    await fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(shell.inert).toBe(false)
    expect(shell).not.toHaveAttribute("aria-hidden")
    expect(shell.style.pointerEvents).toBe("")
    expect(document.documentElement.style.overflow).toBe("")

    view.unmount()
  })
})
