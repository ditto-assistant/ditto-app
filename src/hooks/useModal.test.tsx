import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import { ModalId, ModalProvider, useModal } from "./useModal"

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Medium: "medium" },
  triggerHaptic: vi.fn(),
}))

function EditorProbe() {
  const modal = useModal()
  return (
    <div role="dialog">
      {modal.getModalState(ModalId.newThread)?.openingContext ?? "ditto"}
    </div>
  )
}

function EntryPoints() {
  const modal = useModal()
  const openDitto = modal.createOpenHandler(ModalId.newThread)
  expect(modal.createOpenHandler(ModalId.newThread)).toBe(openDitto)
  return (
    <>
      <button
        onClick={() =>
          modal.createOpenHandler(ModalId.newThread, undefined, "agent")()
        }
      >
        New agent
      </button>
      <button onClick={() => openDitto()}>New Ditto</button>
      <button onClick={() => modal.createCloseHandler(ModalId.newThread)()}>
        Close editor
      </button>
    </>
  )
}

describe("modal opening context", () => {
  it("keeps agent entry context separate and clears it on a normal reopen", () => {
    render(() => (
      <ModalProvider
        registry={{ [ModalId.newThread]: { component: EditorProbe } }}
      >
        <EntryPoints />
      </ModalProvider>
    ))
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    expect(screen.getByRole("dialog")).toHaveTextContent("agent")
    fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
    expect(screen.getByRole("dialog")).toHaveTextContent("ditto")
    fireEvent.click(screen.getByRole("button", { name: "New agent" }))
    fireEvent.click(screen.getByRole("button", { name: "Close editor" }))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "New Ditto" }))
    expect(screen.getByRole("dialog")).toHaveTextContent("ditto")
  })
})
