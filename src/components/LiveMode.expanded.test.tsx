import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest"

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
      flush()
    },
    stopLiveMode: mocks.stopLiveMode,
  }),
}))

import { useTopPeekClearance } from "@/components/live/expandedLiveKeys"
import {
  resetAllKeyboardShortcuts,
  setKeyboardShortcut,
} from "@/lib/keyboardShortcuts"
import LiveMode from "./LiveMode"

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

beforeEach(() => {
  setView("expanded")
  flush()
  setAgent("Codex")
  flush()
  mocks.setLiveView.mockClear()
  mocks.stopLiveMode.mockClear()
})

afterEach(() => {
  cleanup()
  resetAllKeyboardShortcuts()
  document.getElementById("v2-top-drawer-root")?.remove()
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
    flush()
    expect(screen.getByTestId("live-mode-expanded-agent")).toHaveTextContent(
      "with Cursor"
    )
  })

  it("minimizes to the orb on Escape without ending the session", () => {
    render(() => <LiveMode />)

    fireEvent.keyDown(document.body, { key: "Escape" })
    flush()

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
      flush()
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
      flush()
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
      flush()
      fireEvent.keyDown(document.body, {
        key: "l",
        code: "KeyL",
        metaKey: true,
      })
      expect(behind).toHaveBeenCalledTimes(2)

      // Shift+1 reports key "!" but code Digit1.
      setKeyboardShortcut("toggle-live-mode", "Shift+1")
      flush()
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

  it("keeps Tab inside the dialog in both directions", () => {
    const outside = document.createElement("button")
    outside.textContent = "behind"
    document.body.append(outside)
    try {
      render(() => <LiveMode />)
      const dialog = screen.getByRole("dialog", { name: "Live mode" })
      const controls = Array.from(
        dialog.querySelectorAll<HTMLButtonElement>("button:not([disabled])")
      )
      const first = controls[0]
      const last = controls[controls.length - 1]
      expect(first).toHaveAccessibleName("Minimize live mode")

      last.focus()
      fireEvent.keyDown(last, { key: "Tab" })
      expect(document.activeElement).toBe(first)

      fireEvent.keyDown(first, { key: "Tab", shiftKey: true })
      expect(document.activeElement).toBe(last)

      // Focus that escaped is pulled back in.
      outside.focus()
      fireEvent.keyDown(outside, { key: "Tab" })
      expect(document.activeElement).toBe(first)
    } finally {
      outside.remove()
    }
  })

  it("stands down while another dialog is open, even with focus outside it", () => {
    const other = document.createElement("div")
    other.setAttribute("role", "dialog")
    other.setAttribute("aria-label", "Settings")
    other.append(document.createElement("button"))
    document.body.append(other)
    const behind = vi.fn()
    document.addEventListener("keydown", behind)
    try {
      render(() => <LiveMode />)
      ;(document.activeElement as HTMLElement | null)?.blur()

      fireEvent.keyDown(document.body, { key: "k", metaKey: true })
      expect(behind).toHaveBeenCalledTimes(1)

      // Tab is not pulled into the live view while the other dialog is up.
      fireEvent.keyDown(document.body, { key: "Tab" })
      const dialog = screen.getByRole("dialog", { name: "Live mode" })
      expect(dialog.contains(document.activeElement)).toBe(false)
    } finally {
      document.removeEventListener("keydown", behind)
      other.remove()
    }
  })

  it("hands focus back to whatever opened it when it closes", async () => {
    const opener = document.createElement("button")
    opener.textContent = "Show live mode"
    document.body.append(opener)
    try {
      opener.focus()
      render(() => <LiveMode />)
      expect(document.activeElement).not.toBe(opener)

      fireEvent.keyDown(document.body, { key: "Escape" })
      flush()
      await nextFrame()
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })
})

describe("toast clearance", () => {
  it("re-measures when a peek mounts in the top-drawer portal", async () => {
    // The real page has both portals as <body> children.
    const modalRoot = document.createElement("div")
    modalRoot.id = "modal-root"
    document.body.append(modalRoot)
    onTestFinished(() => modalRoot.remove())
    let clearance!: () => number
    render(() => {
      clearance = useTopPeekClearance()
      return null
    })
    await nextFrame()
    expect(clearance()).toBe(0)

    // The real portal is a lazily created <body> child, not #modal-root.
    const root = document.createElement("div")
    root.id = "v2-top-drawer-root"
    const peek = document.createElement("section")
    peek.className = "v2-top-drawer-peek"
    peek.getBoundingClientRect = () =>
      ({
        top: 8,
        bottom: 97,
        height: 89,
        left: 0,
        right: 390,
        width: 390,
      }) as DOMRect
    root.append(peek)
    document.body.append(root)
    await nextFrame()
    await nextFrame()

    expect(clearance()).toBe(97)
  })

  it("re-measures when a mounted peek's text or classes change in place", async () => {
    const root = document.createElement("div")
    root.id = "v2-top-drawer-root"
    const peek = document.createElement("section")
    peek.className = "v2-top-drawer-peek"
    const copy = document.createElement("p")
    copy.textContent = "Saved"
    peek.append(copy)
    let bottom = 60
    let reads = 0
    peek.getBoundingClientRect = () => {
      reads += 1
      return {
        top: 8,
        bottom,
        height: bottom - 8,
        left: 0,
        right: 390,
        width: 390,
      } as DOMRect
    }
    root.append(peek)
    document.body.append(root)
    onTestFinished(() => root.remove())
    let clearance!: () => number
    render(() => {
      clearance = useTopPeekClearance()
      return null
    })
    await nextFrame()
    expect(clearance()).toBe(60)

    // Text grows in place: a character-data change, no child added.
    bottom = 97
    copy.firstChild!.nodeValue = "Saved, and a longer line that wraps twice"
    await nextFrame()
    await nextFrame()
    expect(clearance()).toBe(97)

    // A class that changes the peek's height, again with no child added.
    bottom = 120
    peek.classList.add("has-actions")
    await nextFrame()
    await nextFrame()
    expect(clearance()).toBe(120)

    // Style churn outside the portal (the orb, every frame) reads nothing.
    const orb = document.createElement("div")
    document.body.append(orb)
    onTestFinished(() => orb.remove())
    await nextFrame()
    const before = reads
    orb.style.transform = "scale(1.1)"
    orb.className = "speaking"
    await nextFrame()
    await nextFrame()
    expect(reads).toBe(before)
  })
})
