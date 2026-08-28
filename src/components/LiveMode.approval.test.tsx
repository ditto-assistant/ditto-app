import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  ApprovalResolution,
  PendingApproval,
} from "@/contexts/LiveModeContext"

const mocks = vi.hoisted(() => ({
  pendingApproval: null as PendingApproval | null,
  approvalResolution: null as ApprovalResolution | null,
  respondToApproval: vi.fn(),
}))

vi.mock("@/components/LiveModeFace", () => ({ default: () => null }))
vi.mock("@/components/VideoPreview", () => ({ default: () => null }))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    state: () => "listening",
    transcripts: () => [],
    activeToolCall: () => null,
    pendingApproval: () => mocks.pendingApproval,
    approvalResolution: () => mocks.approvalResolution,
    respondToApproval: mocks.respondToApproval,
    amplitude: () => 0,
    speechAmplitude: () => 0,
    isMuted: () => false,
    toggleMute: vi.fn(),
    cameraOn: () => false,
    toggleCamera: vi.fn(),
    getVideoElement: () => null,
    stopLiveMode: vi.fn(),
  }),
}))

import LiveMode from "./LiveMode"

describe("LiveMode feedback approval UI", () => {
  beforeEach(() => {
    mocks.pendingApproval = null
    mocks.approvalResolution = null
    mocks.respondToApproval.mockReset()
  })

  afterEach(() => cleanup())

  it("routes the approval card button through the live approval handler", () => {
    mocks.pendingApproval = {
      id: "feedback-1",
      name: "file_feedback_for_team",
      args: { title: "Voice feedback", summary: "Verbal approval UX" },
    }
    render(() => <LiveMode />)

    fireEvent.click(screen.getByRole("button", { name: "Approve" }))

    expect(mocks.respondToApproval).toHaveBeenCalledWith(true)
  })

  it("renders a clear server-confirmed success state without approval controls", () => {
    mocks.approvalResolution = {
      id: "feedback-1",
      name: "file_feedback_for_team",
      args: {},
      status: "sent",
    }
    render(() => <LiveMode />)

    expect(
      screen.getByRole("heading", {
        name: "Feedback sent to the Ditto team",
      })
    ).toBeTruthy()
    expect(screen.getByText("Your report was filed successfully.")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull()
  })
})
