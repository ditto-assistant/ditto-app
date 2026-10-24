import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { MeetingSaveNotice } from "./MeetingSaveNotice"
const mocks = vi.hoisted(() => ({
  receipt: {
    status: "saved",
    uid: "owner",
    threadId: "thread",
    kgId: "app_team_owner",
    graphLabel: "Team",
    threadLabel: "Planning",
    title: "Launch planning",
    pairId: "pair",
  },
  fetch: vi.fn(),
  open: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    meetingSave: () => mocks.receipt,
    dismissMeetingSave: mocks.dismiss,
  }),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "owner" }) }),
}))
vi.mock("@/api/getSingleMemory", () => ({ fetchMemoryByPairID: mocks.fetch }))
vi.mock("@/hooks/useMemoryNodeViewer", () => ({ setPendingMemory: mocks.open }))
vi.mock("@/i18n", () => ({
  T: (props: { children: unknown }) => props.children,
}))
beforeEach(() => {
  vi.clearAllMocks()
  mocks.receipt.status = "saved"
  mocks.fetch.mockResolvedValue({ id: "pair", ditto: "Notes and transcript" })
})
describe("Meeting save receipt", () => {
  it("opens the actual saved meeting in its captured graph", async () => {
    render(() => <MeetingSaveNotice />)
    expect(screen.getByText("Meeting saved")).toBeTruthy()
    expect(screen.getByText("Team · Planning")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Open meeting" }))
    await waitFor(() =>
      expect(mocks.open).toHaveBeenCalledWith({
        id: "pair",
        ditto: "Notes and transcript",
      })
    )
    expect(mocks.fetch).toHaveBeenCalledWith("pair", "app_team_owner")
  })
  it("keeps a failed open retryable without losing the saved receipt", async () => {
    mocks.fetch.mockRejectedValue(new Error("offline"))
    render(() => <MeetingSaveNotice />)
    fireEvent.click(screen.getByRole("button", { name: "Open meeting" }))
    await screen.findByRole("alert")
    expect(screen.getByText("Meeting saved")).toBeTruthy()
    expect(mocks.open).not.toHaveBeenCalled()
  })
  it.each(["saving", "failed", "empty", "unconfirmed"])(
    "does not expose an open action for %s",
    (status) => {
      mocks.receipt.status = status
      render(() => <MeetingSaveNotice />)
      expect(screen.queryByRole("button", { name: "Open meeting" })).toBeNull()
    }
  )
})
