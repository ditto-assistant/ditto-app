import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type LiveModeFaceState } from "./LiveModeFace"

const mocks = vi.hoisted(() => ({
  state: "listening" as LiveModeFaceState,
  available: true,
  cameraOn: false,
  cameraBusy: false,
  toggleCamera: vi.fn(),
  stopLiveMode: vi.fn(),
}))

vi.mock("@/components/LiveModeFace", () => ({ default: () => null }))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    mode: () => "live",
    state: () => mocks.state,
    transcripts: () => [
      { role: "user", text: "Please look at this recipe.", timestamp: 1 },
    ],
    meetingSummary: () => "",
    activeToolCall: () => null,
    pendingApproval: () => null,
    approvalResolution: () => null,
    amplitude: () => 0,
    speechAmplitude: () => 0,
    isMuted: () => false,
    toggleMute: vi.fn(),
    cameraOn: () => mocks.cameraOn,
    cameraBusy: () => mocks.cameraBusy,
    cameraAvailable: () => mocks.available,
    cameras: () => [],
    selectedCameraId: () => "",
    selectCamera: vi.fn(),
    flipCamera: vi.fn(),
    toggleCamera: mocks.toggleCamera,
    getVideoElement: () => null,
    stopLiveMode: mocks.stopLiveMode,
  }),
}))

import LiveMode from "./LiveMode"

beforeEach(() => {
  mocks.state = "listening"
  mocks.available = true
  mocks.cameraOn = false
  mocks.cameraBusy = false
  mocks.toggleCamera.mockClear()
  mocks.stopLiveMode.mockClear()
})

afterEach(cleanup)

describe("Live Mode camera controls", () => {
  it("allows a connected call to enable the camera with an accessible large toggle", () => {
    render(() => <LiveMode />)
    const toggle = screen.getByRole("button", { name: "Turn on camera" })
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(toggle).toHaveClass("h-12", "w-12")
    expect(toggle).not.toBeDisabled()
    fireEvent.click(toggle)
    expect(mocks.toggleCamera).toHaveBeenCalledOnce()
  })

  it.each(["connecting", "reconnecting", "resume_unavailable"] as const)(
    "disables camera startup while %s and keeps End live mode available",
    (state) => {
      mocks.state = state
      mocks.available = false
      render(() => <LiveMode />)
      const toggle = screen.getByRole("button", { name: "Turn on camera" })
      expect(toggle).toBeDisabled()
      fireEvent.click(toggle)
      expect(mocks.toggleCamera).not.toHaveBeenCalled()
      expect(
        screen.getByRole("button", { name: "End live mode" })
      ).not.toBeDisabled()
    }
  )

  it("keeps the camera preview in its own row above readable transcripts and controls", () => {
    mocks.cameraOn = true
    render(() => <LiveMode />)
    const preview = screen.getByRole("region", { name: "Live camera preview" })
    const transcript = screen.getByText("Please look at this recipe.")
    const toggle = screen.getByRole("button", { name: "Turn off camera" })
    expect(preview.className).not.toMatch(/absolute|fixed/)
    expect(
      preview.compareDocumentPosition(transcript) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      preview.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("What Ditto sees")).toBeVisible()
  })
})
