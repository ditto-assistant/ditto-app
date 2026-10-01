import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import V2DittoGroupMenu from "./V2DittoGroupMenu"

const mocks = vi.hoisted(() => ({
  setEditingSession: vi.fn(),
  createOpenHandler: vi.fn(),
  open: vi.fn(),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ setEditingSession: mocks.setEditingSession }),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    createOpenHandler: mocks.createOpenHandler,
    getModalState: () => undefined,
  }),
}))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.createOpenHandler.mockReturnValue(mocks.open)
})

describe("V2DittoGroupMenu", () => {
  it("opens the shared editor in new-agent mode, clearing the previous edit", async () => {
    const onNavigate = vi.fn()
    render(() => <V2DittoGroupMenu onNavigate={onNavigate} />)
    const trigger = screen.getByRole("button", { name: "Ditto options" })
    trigger.focus()
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await fireEvent.keyDown(
      await screen.findByRole("menuitem", { name: "New Ditto" }),
      { key: "Enter" }
    )
    expect(mocks.setEditingSession).toHaveBeenCalledExactlyOnceWith(null)
    expect(mocks.createOpenHandler).toHaveBeenCalledExactlyOnceWith(
      10,
      undefined,
      "agent"
    )
    expect(mocks.setEditingSession.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.open.mock.invocationCallOrder[0]!
    )
    expect(mocks.open).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledOnce()
  })
})
