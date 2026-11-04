/// <reference lib="dom" />
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearFileSuggestionReviewRequest,
  requestFileSuggestionReview,
} from "@/hooks/useHomeScreen"
import FileSuggestionsReviewDialog from "./FileSuggestionsReviewDialog"

const originalShowModalDescriptor = Object.getOwnPropertyDescriptor(
  HTMLDialogElement.prototype,
  "showModal"
)

vi.mock("./FileSuggestionsReview", () => ({
  FileSuggestionsReview: (props: { onDone: () => void }) => (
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
      workspaceName: "Personal Space",
      canWrite: true,
      accessState: "available",
    })

    const view = render(() => (
      <>
        <main class="v2-shell">Shell</main>
        <FileSuggestionsReviewDialog />
      </>
    ))
    const shell = view.container.querySelector<HTMLElement>(".v2-shell")!
    const dialog = await screen.findByRole("dialog", {
      name: "Review file organization",
    })

    // The shared Dialog never calls showModal, so the review stays modal and
    // isolates the shell on WebViews that lack it.
    expect(dialog).toHaveAttribute("aria-modal", "true")
    // The shared lock isolates the shell's top-level root and the page.
    const background = view.container as HTMLElement & { inert?: boolean }
    expect(background.inert).toBe(true)
    expect(shell.closest('[aria-hidden="true"]')).not.toBeNull()
    await waitFor(() =>
      expect(document.body).toHaveStyle({ pointerEvents: "none" })
    )
    expect(document.documentElement).toHaveStyle({ overflow: "hidden" })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close review" })).toHaveFocus()
    )

    await fireEvent.keyDown(document.activeElement ?? document, {
      key: "Escape",
    })
    await waitFor(() => expect(dialog).not.toBeInTheDocument())
    expect(background.inert).toBe(false)
    expect(shell.closest('[aria-hidden="true"]')).toBeNull()
    expect(document.body.style.pointerEvents).toBe("")
    expect(document.documentElement.style.overflow).toBe("")

    view.unmount()
  })
})
