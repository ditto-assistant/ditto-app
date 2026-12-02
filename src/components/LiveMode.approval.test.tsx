import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  ApprovalResolution,
  PendingApproval,
} from "@/contexts/LiveModeContext"

const mocks = vi.hoisted(() => ({
  mode: "live" as "live" | "meeting",
  transcripts: [] as Array<{
    role: "user" | "assistant"
    text: string
    timestamp: number
  }>,
  meetingSummary: "",
  transcriptMayBeIncomplete: false,
  recoveryNoticeAccessor: undefined as (() => boolean) | undefined,
  recoveryUnmuteAccessor: undefined as (() => boolean) | undefined,
  callControlNoticeAccessor: undefined as (() => boolean) | undefined,
  transcriptNoticeAccessor: undefined as (() => boolean) | undefined,
  pendingApproval: null as PendingApproval | null,
  approvalResolution: null as ApprovalResolution | null,
  screenVisible: true,
  respondToApproval: vi.fn(),
  stopLiveMode: vi.fn(),
}))

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    mode: () => mocks.mode,
    state: () => "listening",
    transcripts: () => mocks.transcripts,
    meetingSummary: () => mocks.meetingSummary,
    recoveryNeedsInput: () => mocks.recoveryNoticeAccessor?.() ?? false,
    recoveryNeedsUnmute: () => mocks.recoveryUnmuteAccessor?.() ?? false,
    callControlNotice: () => mocks.callControlNoticeAccessor?.() ?? false,
    transcriptMayBeIncomplete: () =>
      mocks.transcriptNoticeAccessor?.() ?? mocks.transcriptMayBeIncomplete,
    pendingApproval: () => mocks.pendingApproval,
    approvalResolution: () => mocks.approvalResolution,
    screenVisible: () => mocks.screenVisible,
    respondToApproval: mocks.respondToApproval,
    stopLiveMode: mocks.stopLiveMode,
    isMuted: () => false,
    amplitude: () => 0,
    callStartedAt: () => null,
    cameraOn: () => false,
    cameraBusy: () => false,
    cameraAvailable: () => true,
    cameras: () => [],
    selectedCameraId: () => "",
    getVideoElement: () => null,
  }),
}))

vi.mock("@/components/live/LiveModeDock", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/live/LiveModeDock")>()),
  useLiveAgentLabel: () => () => "Codex",
  useLiveCallElapsed: () => () => null,
}))

import LiveMode from "./LiveMode"
import { PixelLiveControls } from "./chat/PixelLiveControls"

describe("LiveMode feedback approval UI", () => {
  beforeEach(() => {
    mocks.mode = "live"
    mocks.transcripts = []
    mocks.meetingSummary = ""
    mocks.transcriptMayBeIncomplete = false
    mocks.recoveryNoticeAccessor = undefined
    mocks.recoveryUnmuteAccessor = undefined
    mocks.callControlNoticeAccessor = undefined
    mocks.transcriptNoticeAccessor = undefined
    mocks.pendingApproval = null
    mocks.approvalResolution = null
    mocks.screenVisible = true
    mocks.respondToApproval.mockReset()
    mocks.stopLiveMode.mockReset()
  })

  afterEach(() => cleanup())

  it("renders one translated denied-end notice without suggesting recovery or replacing normal controls", () => {
    const [notice, setNotice] = createSignal(false)
    mocks.callControlNoticeAccessor = notice
    render(() => <PixelLiveControls />)
    const copy =
      "Call is still active. You can ask a new question or end the call."
    expect(screen.queryByText(copy)).toBeNull()
    setNotice(true)
    flush()
    setNotice(true)
    flush()
    const notices = screen.getAllByText(copy)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toHaveAttribute("role", "status")
    expect(notices[0]).toHaveAttribute("aria-live", "polite")
    expect(
      screen.queryByText(/Connection recovered|didn’t produce|PRIVATE PROVIDER/)
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Mute microphone" })
    ).not.toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Turn on camera" })
    ).not.toBeDisabled()
    const end = screen.getByRole("button", { name: "End live mode" })
    expect(end).not.toBeDisabled()
    fireEvent.click(end)
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()
    setNotice(false)
    flush()
    expect(screen.queryByText(copy)).toBeNull()
  })

  it("never renders live call-control guidance in intentionally quiet meeting mode", () => {
    mocks.mode = "meeting"
    mocks.callControlNoticeAccessor = () => true
    render(() => <LiveMode />)
    expect(
      screen.queryByText(
        "Call is still active. You can ask a new question or end the call."
      )
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "End meeting" })
    ).not.toBeDisabled()
  })

  it("leaves interrupted-action receipt presentation to the shared drawer", () => {
    mocks.approvalResolution = {
      id: "approval-interrupted",
      name: "file_feedback_for_team",
      args: {},
      status: "interrupted",
    }
    render(() => <LiveMode />)
    expect(
      screen.queryByText("Action interrupted — result not confirmed")
    ).toBeNull()
    expect(
      screen.queryByText(
        "The connection changed after this action started. Its result has not been confirmed."
      )
    ).toBeNull()
    expect(
      screen.queryByText("Approval canceled — feedback wasn’t sent")
    ).toBeNull()
  })

  it.each(["live", "meeting"] as const)(
    "shows safe recovery guidance in %s while retaining usable End controls",
    (mode) => {
      mocks.mode = mode
      const [notice, setNotice] = createSignal(false),
        [unmute, setUnmute] = createSignal(false)
      mocks.recoveryNoticeAccessor = notice
      mocks.recoveryUnmuteAccessor = unmute
      render(() => (mode === "live" ? <PixelLiveControls /> : <LiveMode />))
      setNotice(true)
      flush()
      const copy =
        "Connection recovered. Please tell me what you’d like to do next."
      expect(screen.getByText(copy)).toHaveAttribute("role", "status")
      expect(screen.getByText(copy)).toHaveAttribute("aria-live", "polite")
      expect(screen.queryByText(/speech may be missing/)).toBeNull()
      setUnmute(true)
      flush()
      expect(screen.queryByText(copy)).toBeNull()
      expect(
        screen.getByText("Connection recovered. Unmute to continue.")
      ).toBeVisible()
      expect(
        screen.getByRole("button", {
          name: mode === "live" ? "End live mode" : "End meeting",
        })
      ).not.toBeDisabled()
      setNotice(false)
      flush()
      expect(
        screen.getByText("Connection recovered. Unmute to continue.")
      ).toBeVisible()
      setUnmute(false)
      flush()
      expect(screen.queryByText(/Connection recovered/)).toBeNull()
    }
  )

  it("leaves canceled-approval receipt presentation to the shared drawer", () => {
    mocks.approvalResolution = {
      id: "approval-canceled",
      name: "file_feedback_for_team",
      args: {},
      status: "canceled",
    }
    render(() => <LiveMode />)
    expect(
      screen.queryByText("Approval canceled — feedback wasn’t sent")
    ).toBeNull()
    expect(
      screen.queryByText(
        "The connection changed before this request was approved."
      )
    ).toBeNull()
    expect(screen.queryByText("Your report was filed successfully.")).toBeNull()
  })

  it.each(["live", "meeting"] as const)(
    "shows one polite transcript notice in %s without replacing the call controls",
    (mode) => {
      mocks.mode = mode
      const [notice, setNotice] = createSignal(false)
      mocks.transcriptNoticeAccessor = notice
      render(() => (mode === "live" ? <PixelLiveControls /> : <LiveMode />))
      const copy =
        "Your call can continue, but some speech may be missing from the transcript."
      expect(screen.queryByText(copy)).toBeNull()
      setNotice(true)
      flush()
      setNotice(true)
      flush()
      const notices = screen.getAllByText(copy)
      expect(notices).toHaveLength(1)
      expect(notices[0]).toHaveAttribute("role", "status")
      expect(notices[0]).toHaveAttribute("aria-live", "polite")
      expect(notices[0]).not.toHaveAttribute("role", "alert")
      const end = screen.getByRole("button", {
        name: mode === "live" ? "End live mode" : "End meeting",
      })
      expect(end).not.toBeDisabled()
      fireEvent.click(end)
      expect(mocks.stopLiveMode).toHaveBeenCalledOnce()
      setNotice(false)
      flush()
      expect(screen.queryByText(copy)).toBeNull()
    }
  )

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

  it("tells the user a delegated action can be confirmed by tap or a clear spoken send", () => {
    mocks.pendingApproval = {
      id: "delegated-1",
      name: "GMAIL_SEND_EMAIL",
      delegated: true,
      args: {
        title: "Send an email — to bob@example.com: Running late",
        agent: "Wife",
        details: "Recipient email: bob@example.com\nBody: Running late",
      },
    }
    render(() => <LiveMode />)

    expect(screen.getByText("Approve this action from Wife?")).toBeTruthy()
    expect(
      screen.getByText("Send an email — to bob@example.com: Running late")
    ).toBeTruthy()
    expect(screen.getByText(/clearly say “send”/)).toBeTruthy()
    expect(screen.queryByText(/Voice commands cannot approve it/)).toBeNull()
    expect(screen.queryByText(/GMAIL_SEND_EMAIL/)).toBeNull()
    // The person approving can read who it goes to and what it says.
    expect(screen.getByText(/Recipient email: bob@example.com/)).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Decline" }))
    expect(mocks.respondToApproval).toHaveBeenCalledWith(false)
  })

  it("supports verbal approval on parked live tool cards while screen is on, and shows tap-only copy when screen is off", () => {
    mocks.pendingApproval = {
      id: "feedback-2",
      name: "file_feedback_for_team",
      // A model-supplied argument still cannot mark the card delegated.
      args: { title: "Voice feedback", delegated: true },
    }
    mocks.screenVisible = true
    render(() => <LiveMode />)
    expect(
      screen.getByText(/clearly say “approve” while your screen is on/)
    ).toBeTruthy()
    expect(screen.queryByText(/Approve this action from/)).toBeNull()

    cleanup()
    mocks.screenVisible = false
    render(() => <LiveMode />)
    expect(
      screen.getByText(/Verbal approval is paused while your screen is off/)
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Approve" })).not.toBeDisabled()
  })

  it("does not render a second inline success banner or approval controls", () => {
    mocks.approvalResolution = {
      id: "feedback-1",
      name: "file_feedback_for_team",
      args: {},
      status: "sent",
    }
    render(() => <LiveMode />)

    expect(
      screen.queryByRole("heading", {
        name: "Feedback sent to the Ditto team",
      })
    ).toBeNull()
    expect(screen.queryByText("Your report was filed successfully.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull()
  })

  it("renders the passive meeting workspace and ends from one clear action", () => {
    mocks.mode = "meeting"
    mocks.transcripts = [
      {
        role: "user",
        text: "We will ship the beta on Friday.",
        timestamp: 1,
      },
      {
        role: "assistant",
        text: "Is there anything else you want to cover?",
        timestamp: 2,
      },
    ]
    mocks.meetingSummary =
      "## Summary\nThe team plans to ship the beta on Friday."

    render(() => <LiveMode />)

    expect(screen.getByRole("heading", { name: "Meeting Mode" })).toBeTruthy()
    expect(
      screen.getByRole("log", { name: "Live transcript" })
    ).toHaveTextContent("We will ship the beta on Friday.")
    expect(
      screen.getByRole("log", { name: "Meeting notes" })
    ).toHaveTextContent("The team plans to ship the beta on Friday.")
    expect(
      screen.queryByText("Is there anything else you want to cover?")
    ).toBeNull()
    expect(screen.queryByText("Ditto:")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "End meeting" }))
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()
  })
})
