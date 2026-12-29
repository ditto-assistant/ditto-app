import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { WaitingDeletion } from "./WaitingDeletion"

const mocks = vi.hoisted(() => ({
  waiting: undefined as { id: string; until: Date } | undefined,
  cancel: vi.fn(),
  refresh: vi.fn(),
  notifyError: vi.fn(),
  success: vi.fn(),
}))

vi.mock("@/hooks/useWaitingDeletion", () => ({
  useWaitingDeletion: () => () => mocks.waiting,
  refreshWaitingDeletion: mocks.refresh,
}))
vi.mock("@/api/accountDeletion", () => ({
  cancelAccountDeletion: mocks.cancel,
}))
vi.mock("@/lib/errors/notifyError", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/toast", () => ({ toast: { success: mocks.success } }))

describe("WaitingDeletion", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.waiting = { id: "r1", until: new Date("2027-01-12T12:00:00Z") }
  })

  it("shows the usual content when nothing waits", () => {
    mocks.waiting = undefined
    render(() => <WaitingDeletion>usual</WaitingDeletion>)
    expect(screen.getByText("usual")).toBeInTheDocument()
    expect(screen.queryByText("Keep my account")).toBeNull()
  })

  it("says by when, and takes the deletion back", async () => {
    mocks.cancel.mockResolvedValue({ ok: { id: "r1", status: "cancelled" } })
    render(() => <WaitingDeletion>usual</WaitingDeletion>)
    expect(screen.queryByText("usual")).toBeNull()
    expect(screen.getByText(/January 12, 2027/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
    expect(mocks.cancel).toHaveBeenCalledWith("r1")
    expect(mocks.success).toHaveBeenCalledOnce()
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })

  it("says so when it can't be taken back, and looks again", async () => {
    mocks.cancel.mockResolvedValue({ err: new Error("started") })
    render(() => <WaitingDeletion />)
    fireEvent.click(screen.getByRole("button", { name: "Keep my account" }))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce())
    expect(mocks.notifyError).toHaveBeenCalledOnce()
    expect(mocks.success).not.toHaveBeenCalled()
  })
})
