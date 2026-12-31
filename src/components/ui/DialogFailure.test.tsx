import { render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { notifyError } from "@/lib/errors"
import { createDialogFailure, DialogFailure } from "./DialogFailure"

vi.mock("@/lib/errors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/errors")>()),
  notifyError: vi.fn(),
}))

const offline = () => new TypeError("Failed to fetch")
const operation = { operation: "Couldn't save" }

function mount(initial: unknown) {
  const [shownFor, setShownFor] = createSignal<unknown>(initial)
  let failure!: ReturnType<typeof createDialogFailure>
  const view = render(() => {
    failure = createDialogFailure(shownFor)
    return <DialogFailure failure={failure.current()} />
  })
  return { failure, setShownFor, unmount: view.unmount }
}

describe("createDialogFailure", () => {
  beforeEach(() => vi.mocked(notifyError).mockClear())

  it("shows the failure in the dialog and clears it when the next action starts", () => {
    const { failure } = mount("a")
    failure.begin()(offline(), operation)
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn't saveCheck your connection and try again."
    )
    expect(notifyError).not.toHaveBeenCalled()
    failure.begin()
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("notifies instead when the dialog closed or shows something else", () => {
    const { failure, setShownFor, unmount } = mount("a")
    const failed = failure.begin()
    setShownFor("b")
    flush()
    failed(offline(), operation)
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(notifyError).toHaveBeenCalledTimes(1)

    const failedAfterClose = failure.begin()
    unmount()
    failedAfterClose(offline(), operation)
    expect(notifyError).toHaveBeenCalledTimes(2)
  })

  it("forgets a shown failure when the dialog closes", () => {
    const { failure, setShownFor } = mount("a")
    failure.begin()(offline(), operation)
    flush()
    setShownFor(false)
    flush()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
