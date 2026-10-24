import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const [view, setView] = createSignal<"orb" | "expanded">("expanded")
const [agent, setAgent] = createSignal<string | null>("Codex")

const mocks = vi.hoisted(() => ({
  setLiveView: vi.fn(),
  stopLiveMode: vi.fn(),
}))

vi.mock("@/components/LiveModeFace", () => ({ default: () => null }))
vi.mock("@/components/VideoPreview", () => ({ default: () => null }))
vi.mock("@/components/live/LiveModeDock", () => ({
  useLiveAgentLabel: () => agent,
}))
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => true,
    mode: () => "live",
    state: () => "listening",
    transcripts: () => [],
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
    cameraOn: () => false,
    cameraBusy: () => false,
    cameraAvailable: () => true,
    cameras: () => [],
    selectedCameraId: () => "",
    selectCamera: vi.fn(),
    flipCamera: vi.fn(),
    toggleCamera: vi.fn(),
    getVideoElement: () => null,
    liveView: view,
    setLiveView: (next: "orb" | "expanded") => {
      mocks.setLiveView(next)
      setView(next)
    },
    stopLiveMode: mocks.stopLiveMode,
  }),
}))

import {
  resetAllKeyboardShortcuts,
  setKeyboardShortcut,
} from "@/lib/keyboardShortcuts"
import LiveMode from "./LiveMode"

beforeEach(() => {
  setView("expanded")
  setAgent("Codex")
  mocks.setLiveView.mockClear()
  mocks.stopLiveMode.mockClear()
})

afterEach(() => {
  cleanup()
  resetAllKeyboardShortcuts()
})

describe("expanded live view", () => {
  it("is a labelled modal dialog naming the agent, with focus on Minimize", () => {
    render(() => <LiveMode />)

    const dialog = screen.getByRole("dialog", { name: "Live mode" })
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(screen.getByTestId("live-mode-expanded-agent")).toHaveTextContent(
      "with Codex"
    )
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Minimize live mode" })
    )

    setAgent("Cursor")
    expect(screen.getByTestId("live-mode-expanded-agent")).toHaveTextContent(
      "with Cursor"
    )
  })

  it("minimizes to the orb on Escape without ending the session", () => {
    render(() => <LiveMode />)

    fireEvent.keyDown(document.body, { key: "Escape" })

    expect(mocks.setLiveView).toHaveBeenCalledWith("orb")
    expect(mocks.stopLiveMode).not.toHaveBeenCalled()
    expect(screen.queryByTestId("live-mode-expanded")).not.toBeInTheDocument()
  })

  it("keeps global shortcuts from reaching the app behind it", () => {
    const behind = vi.fn()
    document.addEventListener("keydown", behind)
    try {
      render(() => <LiveMode />)
      fireEvent.keyDown(document.body, { key: "k", metaKey: true })
      fireEvent.keyDown(document.body, { key: "?", shiftKey: true })
      expect(behind).not.toHaveBeenCalled()

      // Its own controls still take Tab/Enter, and the live toggle passes.
      fireEvent.keyDown(document.body, { key: "Tab" })
      fireEvent.keyDown(document.body, { key: "l", code: "KeyL", altKey: true })
      expect(behind).toHaveBeenCalledTimes(2)

      setView("orb")
      fireEvent.keyDown(document.body, { key: "k", metaKey: true })
      expect(behind).toHaveBeenCalledTimes(3)
    } finally {
      document.removeEventListener("keydown", behind)
    }
  })

  it("lets a toggle bound to an explicit Control, Command or digit key through", () => {
    const behind = vi.fn()
    document.addEventListener("keydown", behind)
    try {
      render(() => <LiveMode />)

      setKeyboardShortcut("toggle-live-mode", "Control+L")
      fireEvent.keyDown(document.body, {
        key: "l",
        code: "KeyL",
        ctrlKey: true,
      })
      expect(behind).toHaveBeenCalledTimes(1)
      // Bound to Control, the same letter with Command is a different chord.
      fireEvent.keyDown(document.body, {
        key: "l",
        code: "KeyL",
        metaKey: true,
      })
      expect(behind).toHaveBeenCalledTimes(1)

      setKeyboardShortcut("toggle-live-mode", "Meta+L")
      fireEvent.keyDown(document.body, {
        key: "l",
        code: "KeyL",
        metaKey: true,
      })
      expect(behind).toHaveBeenCalledTimes(2)

      // Shift+1 reports key "!" but code Digit1.
      setKeyboardShortcut("toggle-live-mode", "Shift+1")
      fireEvent.keyDown(document.body, {
        key: "!",
        code: "Digit1",
        shiftKey: true,
      })
      expect(behind).toHaveBeenCalledTimes(3)
    } finally {
      document.removeEventListener("keydown", behind)
    }
  })
})
