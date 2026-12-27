import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { type JSX, Portal } from "@solidjs/web"
import { createMemo, createSignal, flush, Loading, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Modal from "@/components/modals/Modal"
import { ModalId, ModalProvider, useModal } from "@/hooks/useModal"
import { createTopDrawerDialogSlot } from "@/lib/topDrawer"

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

describe("Modal starting focus", () => {
  // The drawer slides in from above the window, so its fields start offscreen.
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, -500, 100, 40)
    )
  })
  afterEach(() => vi.restoreAllMocks())

  async function openEditor(child?: () => JSX.Element) {
    render(() => (
      <ModalProvider
        registry={{
          [ModalId.newThread]: {
            component: () => (
              <Modal
                id={ModalId.newThread}
                title="New agent"
                initialFocus={() => document.getElementById("editor-name")}
              >
                <input id="editor-name" aria-label="Name" />
                <input aria-label="Description" />
                {child?.()}
              </Modal>
            ),
          },
        }}
      >
        <OpenButton />
      </ModalProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    flush()
    await screen.findByRole("dialog", { name: "New agent" })
  }

  it("starts on the control the modal names, even while sliding in", async () => {
    await openEditor()
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
  })

  it("leaves the field alone on a touch screen, so no keyboard opens", async () => {
    const matchMedia = window.matchMedia
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      ...matchMedia(query),
      matches: query === "(pointer: coarse)",
    }))
    await openEditor()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close" })).toHaveFocus()
    )
  })

  it("keeps the editor opener when a portaled question takes focus", async () => {
    const [open, setOpen] = createSignal(false)
    const question = createTopDrawerDialogSlot()
    await openEditor(() => (
      <Show when={open()}>
        <Portal>
          <button>Cancel</button>
        </Portal>
      </Show>
    ))
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
    const opener = screen.getByLabelText("Description")
    opener.focus()
    try {
      question.request(true)
      setOpen(true)
      flush()
      const cancel = screen.getByRole("button", { name: "Cancel" })
      cancel.focus()
      expect(cancel).toHaveFocus()
    } finally {
      setOpen(false)
      question.release()
      flush()
    }
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("comes back to the field in use after a question replaced the modal", async () => {
    await openEditor()
    const description = screen.getByLabelText("Description")
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveFocus())
    description.focus()

    const question = createTopDrawerDialogSlot()
    question.request(true)
    flush()
    description.blur()
    expect(description).not.toHaveFocus()
    question.release()
    flush()

    await waitFor(() => expect(description).toHaveFocus())
  })
})
