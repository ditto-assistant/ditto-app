import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { createMemo, flush, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Modal from "@/components/modals/Modal"
import { ModalId, ModalProvider, useModal } from "@/hooks/useModal"

vi.mock("@/hooks/useUser", () => ({ useUser: () => ({ data: undefined }) }))
vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: "light", Medium: "medium" },
  triggerHaptic: vi.fn(),
}))

function OpenButton() {
  const modal = useModal()
  return (
    <button
      onClick={() =>
        modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
      }
    >
      New agent
    </button>
  )
}

/** Like a cold open in the app: a loading modal, then the real one. */
function renderColdModal() {
  let finishLoading!: (ready: boolean) => void
  const Editor = () => {
    const ready = createMemo(
      () => new Promise<boolean>((resolve) => (finishLoading = resolve))
    )
    return (
      <Show when={ready()}>
        <Modal id={ModalId.newThread} title="New agent">
          <p>Editor</p>
        </Modal>
      </Show>
    )
  }
  render(() => (
    <ModalProvider
      registry={{
        [ModalId.newThread]: {
          component: () => (
            <Loading
              fallback={<Modal id={ModalId.newThread} title="Loading editor" />}
            >
              <Editor />
            </Loading>
          ),
        },
      }}
    >
      <OpenButton />
    </ModalProvider>
  ))
  return { finishLoading: () => finishLoading(true) }
}

describe("Modal focus return", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 10, 100, 40)
    )
  })
  afterEach(() => vi.restoreAllMocks())

  it.each(["Escape", "Close"])(
    "returns focus to the opener when %s closes a modal that mounted twice",
    async (how) => {
      const { finishLoading } = renderColdModal()
      const opener = screen.getByRole("button", { name: "New agent" })
      opener.focus()
      fireEvent.click(opener)
      flush()

      const loading = await screen.findByRole("dialog", {
        name: "Loading editor",
      })
      await waitFor(() =>
        expect(loading.contains(document.activeElement)).toBe(true)
      )
      finishLoading()
      const dialog = await screen.findByRole("dialog", { name: "New agent" })
      await waitFor(() =>
        expect(dialog.contains(document.activeElement)).toBe(true)
      )

      if (how === "Escape") {
        fireEvent.keyDown(document.activeElement!, { key: "Escape" })
      } else {
        fireEvent.click(screen.getByRole("button", { name: "Close" }))
      }
      flush()

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
      await waitFor(() => expect(opener).toHaveFocus())
    }
  )
})
