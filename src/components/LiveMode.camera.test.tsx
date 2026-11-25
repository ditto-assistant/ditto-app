import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type LiveModeFaceState } from "./LiveModeFace"

const mocks = vi.hoisted(() => ({
  state: "listening" as LiveModeFaceState,
  available: true,
  cameraOn: false,
  cameraBusy: false,
  stateAccessor: undefined as (() => LiveModeFaceState) | undefined,
  availableAccessor: undefined as (() => boolean) | undefined,
  cameraOnAccessor: undefined as (() => boolean) | undefined,
  toggleCamera: vi.fn(),
  stopLiveMode: vi.fn(),
}))

vi.mock("@/components/LiveModeFace", () => ({ default: () => null }))
vi.mock("@/components/live/LiveModeDock", () => ({
  useLiveAgentLabel: () => () => "Codex",
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    mode: () => "live",
    state: () => mocks.stateAccessor?.() ?? mocks.state,
    transcripts: () => [
      { role: "user", text: "Please look at this recipe.", timestamp: 1 },
    ],
    meetingSummary: () => "",
    recoveryNeedsInput: () => false,
    callControlNotice: () => false,
    recoveryNeedsUnmute: () => false,
    transcriptMayBeIncomplete: () => false,
    activeToolCall: () => null,
    pendingApproval: () => null,
    approvalResolution: () => null,
    amplitude: () => 0,
    speechAmplitude: () => 0,
    isMuted: () => false,
    toggleMute: vi.fn(),
    cameraOn: () => mocks.cameraOnAccessor?.() ?? mocks.cameraOn,
    cameraBusy: () => mocks.cameraBusy,
    cameraAvailable: () => mocks.availableAccessor?.() ?? mocks.available,
    cameras: () => [],
    selectedCameraId: () => "",
    selectCamera: vi.fn(),
    flipCamera: vi.fn(),
    toggleCamera: mocks.toggleCamera,
    getVideoElement: () => null,
    // These suites cover the full-screen view; the orb is LiveModeDock.
    liveView: () => "expanded",
    setLiveView: vi.fn(),
    stopLiveMode: mocks.stopLiveMode,
  }),
}))

import LiveMode from "./LiveMode"

beforeEach(() => {
  mocks.state = "listening"
  mocks.available = true
  mocks.cameraOn = false
  mocks.cameraBusy = false
  mocks.stateAccessor = undefined
  mocks.availableAccessor = undefined
  mocks.cameraOnAccessor = undefined
  mocks.toggleCamera.mockReset()
  mocks.stopLiveMode.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Live Mode camera controls", () => {
  it("keeps Desktop call controls available without a camera action", () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    render(() => <LiveMode />)
    expect(screen.queryByRole("button", { name: "Turn on camera" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "End live mode" })
    ).not.toBeDisabled()
    expect(mocks.toggleCamera).not.toHaveBeenCalled()
  })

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

  it("allows turning off an active camera after the call starts reconnecting", () => {
    const [state, setState] = createSignal<LiveModeFaceState>("listening")
    const [available, setAvailable] = createSignal(true)
    const [cameraOn, setCameraOn] = createSignal(true)
    mocks.stateAccessor = state
    mocks.availableAccessor = available
    mocks.cameraOnAccessor = cameraOn
    mocks.toggleCamera.mockImplementation(() => setCameraOn(false))
    render(() => <LiveMode />)
    setState("reconnecting")
    flush()
    setAvailable(false)
    flush()
    expect(screen.getByText("Sharing paused while reconnecting")).toBeVisible()
    const off = screen.getByRole("button", { name: "Turn off camera" })
    expect(off).not.toBeDisabled()
    fireEvent.click(off)
    flush()
    expect(mocks.toggleCamera).toHaveBeenCalledOnce()
    expect(
      screen.queryByRole("region", { name: "Live camera preview" })
    ).toBeNull()
    expect(
      screen.getByRole("button", { name: "Turn on camera" })
    ).toBeDisabled()
  })

  it("keeps pending permission startup cancellable when the connection becomes unavailable", () => {
    mocks.state = "reconnecting"
    mocks.available = false
    mocks.cameraOn = true
    mocks.cameraBusy = true
    render(() => <LiveMode />)
    const cancel = screen.getByRole("button", { name: "Turn off camera" })
    expect(cancel).toHaveAttribute("aria-busy", "true")
    expect(cancel).not.toBeDisabled()
    fireEvent.click(cancel)
    expect(mocks.toggleCamera).toHaveBeenCalledOnce()
  })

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
