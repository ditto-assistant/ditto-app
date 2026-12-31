import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LiveModeState } from "@/contexts/LiveModeContext"

const mocks = vi.hoisted(() => ({
  state: "listening" as LiveModeState,
  available: true,
  cameraOn: false,
  cameraBusy: false,
  stateAccessor: undefined as (() => LiveModeState) | undefined,
  availableAccessor: undefined as (() => boolean) | undefined,
  cameraOnAccessor: undefined as (() => boolean) | undefined,
  toggleCamera: vi.fn(),
  stopLiveMode: vi.fn(),
  desktopAvailable: false,
  desktopComputerEnabled: false,
  toggleDesktopComputer: vi.fn(),
}))

vi.mock("@/components/live/LiveModeDock", () => ({
  useLiveAgentLabel: () => () => "Codex",
  useLiveCallElapsed: () => () => null,
  useLiveOrbStatus: () => () => "Listening...",
  useLiveSessionNotice: () => () => null,
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    mode: () => "live",
    state: () => mocks.stateAccessor?.() ?? mocks.state,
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
    stopLiveMode: mocks.stopLiveMode,
    desktopAvailable: () => mocks.desktopAvailable,
    desktopComputerEnabled: () => mocks.desktopComputerEnabled,
    desktopComputerActive: () => mocks.desktopComputerEnabled,
    desktopActing: () => false,
    toggleDesktopComputer: mocks.toggleDesktopComputer,
  }),
}))

import { PixelLiveControls } from "./PixelLiveControls"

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
  mocks.desktopAvailable = false
  mocks.desktopComputerEnabled = false
  mocks.toggleDesktopComputer.mockClear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("Live Mode camera controls", () => {
  it("keeps Desktop call controls available without a camera action", () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    render(() => <PixelLiveControls />)
    expect(screen.queryByRole("button", { name: "Turn on camera" })).toBeNull()
    expect(
      screen.getByRole("button", { name: "End live mode" })
    ).not.toBeDisabled()
  })

  it("allows a connected call to enable the camera with an accessible large toggle", () => {
    render(() => <PixelLiveControls />)
    const toggle = screen.getByRole("button", { name: "Turn on camera" })
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(toggle).toHaveClass("pixel-live-button")
    expect(toggle).not.toBeDisabled()
    fireEvent.click(toggle)
    expect(mocks.toggleCamera).toHaveBeenCalledOnce()
  })

  it.each(["connecting", "reconnecting", "resume_unavailable"] as const)(
    "disables camera startup while %s and keeps End live mode available",
    (state) => {
      mocks.state = state
      mocks.available = false
      render(() => <PixelLiveControls />)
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
    const [state, setState] = createSignal<LiveModeState>("listening")
    const [available, setAvailable] = createSignal(true)
    const [cameraOn, setCameraOn] = createSignal(true)
    mocks.stateAccessor = state
    mocks.availableAccessor = available
    mocks.cameraOnAccessor = cameraOn
    mocks.toggleCamera.mockImplementation(() => setCameraOn(false))
    render(() => <PixelLiveControls />)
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
    render(() => <PixelLiveControls />)
    const cancel = screen.getByRole("button", { name: "Turn off camera" })
    expect(cancel).toHaveAttribute("aria-busy", "true")
    expect(cancel).not.toBeDisabled()
    fireEvent.click(cancel)
    expect(mocks.toggleCamera).toHaveBeenCalledOnce()
  })

  it("keeps the camera preview in its own row above the inline controls", () => {
    mocks.cameraOn = true
    render(() => <PixelLiveControls />)
    const preview = screen.getByRole("region", { name: "Live camera preview" })
    const toggle = screen.getByRole("button", { name: "Turn off camera" })
    expect(preview.className).not.toMatch(/absolute|fixed/)
    expect(
      preview.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByText("What Ditto sees")).toBeVisible()
  })

  it("renders a Computer Use toggle and Seeing screen indicator on Ditto Desktop", () => {
    mocks.desktopAvailable = true
    mocks.desktopComputerEnabled = false
    const { unmount } = render(() => <PixelLiveControls />)
    const toggle = screen.getByTestId("pixel-live-computer-use")
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(toggle).toHaveAttribute("aria-label", "Turn on Computer Use")
    expect(screen.queryByTestId("pixel-live-screen-badge")).toBeNull()
    fireEvent.click(toggle)
    expect(mocks.toggleDesktopComputer).toHaveBeenCalledOnce()
    unmount()

    mocks.desktopComputerEnabled = true
    render(() => <PixelLiveControls />)
    expect(screen.getByTestId("pixel-live-screen-badge")).toHaveTextContent(
      "Seeing screen"
    )
  })
})
