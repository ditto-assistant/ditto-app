import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush, Show } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { LiveModeState } from "@/contexts/LiveModeContext"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { PixelLiveControls } from "@/components/chat/PixelLiveControls"
import { setDesktopOverlayOpen } from "@/desktop/liveLauncherState"
import { applyChatEmoteEvent, resetChatEmotes } from "@/lib/chatEmote"
import { liveDockLift } from "@/lib/liveDockObstacles"
import { pixelLiveHostMounted, pixelLiveHostRef } from "@/lib/pixelLiveHost"
import { registerSurfaceLeaveGuard } from "@/lib/surfaceLeaveGuard"
import {
  formatCallElapsed,
  LiveModeButton,
  LiveModeDock,
  LiveModeHeaderButton,
  LiveOrbView,
  useLiveDockView,
} from "./LiveModeDock"

const [signedIn, setSignedIn] = createSignal(true)
const [active, setActive] = createSignal(false)
const [mode, setMode] = createSignal<"live" | "meeting">("live")
const [state, setState] = createSignal<LiveModeState>("listening")
const [muted, setMuted] = createSignal(false)
const [actionCaption, setActionCaption] = createSignal<string | null>(null)
const [recoveryNeedsInput, setRecoveryNeedsInput] = createSignal(false)
const [toolCall, setToolCall] = createSignal<{
  id: string
  name: string
  args: Record<string, unknown>
} | null>(null)
const [activeThreadId, setActiveThreadId] = createSignal<string | null>(
  "t-codex"
)
const [surface, setSurface] = createSignal("chat")
const [callThreadId, setCallThreadId] = createSignal<string | null | undefined>(
  undefined
)
const [callStartedAt, setCallStartedAt] = createSignal<number | null>(null)
const [kgID, setKgID] = createSignal<string | undefined>("")
const [callGraph, setCallGraph] = createSignal<
  { alias: string; kgID: string | undefined } | undefined
>(undefined)
const [sessions, setSessions] = createSignal([
  { id: "t-codex", title: "Codex", type: "chat" },
  { id: "t-cursor", title: "Cursor", type: "chat" },
])
const [transcripts, setTranscripts] = createSignal<
  { role: "user" | "assistant"; text: string; timestamp: number }[]
>([])

const mocks = vi.hoisted(() => ({
  startLiveMode: vi.fn(async () => {}),
  stopLiveMode: vi.fn(),
  restartLiveMode: vi.fn(async () => {}),
  toggleMute: vi.fn(),
  gate: vi.fn(),
  setActiveThreadId: vi.fn(),
  setMainSurface: vi.fn(),
  setActiveGraphAlias: vi.fn(),
  requestThread: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => (signedIn() ? { uid: "u1" } : null) }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => kgID,
}))

vi.mock("@/hooks/activeGraphParam", () => ({
  setActiveGraphAlias: mocks.setActiveGraphAlias,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId,
    setActiveThreadId: (id: string | null) => {
      mocks.setActiveThreadId(id)
      setActiveThreadId(id)
      flush()
    },
    sessions,
    sidebarAgents: () => [],
  }),
}))

vi.mock("@/hooks/useHomeScreen", () => ({
  mainSurface: () => surface(),
  setMainSurface: (next: string) => {
    mocks.setMainSurface(next)
    setSurface(next)
    flush()
    return next
  },
  requestThread: mocks.requestThread,
}))

vi.mock("@/simulator/useSimulatorGate", () => ({
  useSimulatorGate: () => ({ gate: mocks.gate, isSimulator: false }),
}))

const liveModeMock = () => ({
  isActive: active,
  mode,
  state,
  callThreadId,
  callGraph,
  callStartedAt,
  actionCaption,
  setActionCaption,
  isMuted: muted,
  toggleMute: mocks.toggleMute,
  amplitude: () => 0.4,
  speechAmplitude: () => 0.8,
  transcripts,
  activeToolCall: toolCall,
  pendingApproval: () => null,
  recoveryNeedsInput,
  recoveryNeedsUnmute: () => false,
  transcriptMayBeIncomplete: () => false,
  callControlNotice: () => false,
  cameraOn: () => false,
  cameraAvailable: () => true,
  cameraBusy: () => false,
  cameras: () => [],
  selectedCameraId: () => "",
  getVideoElement: () => null,
  startLiveMode: mocks.startLiveMode,
  stopLiveMode: mocks.stopLiveMode,
  restartLiveMode: mocks.restartLiveMode,
})

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => liveModeMock(),
  useOptionalLiveMode: () => liveModeMock(),
}))

beforeEach(() => {
  setSignedIn(true)
  flush()
  setActive(false)
  flush()
  setMode("live")
  flush()
  setState("listening")
  flush()
  setMuted(false)
  flush()
  setActionCaption(null)
  flush()
  setRecoveryNeedsInput(false)
  flush()
  setToolCall(null)
  flush()
  setTranscripts([])
  flush()
  setActiveThreadId("t-codex")
  flush()
  setSurface("chat")
  flush()
  setCallThreadId(undefined)
  flush()
  setCallStartedAt(null)
  flush()
  setKgID("")
  flush()
  setCallGraph(undefined)
  flush()
  setSessions([
    { id: "t-codex", title: "Codex", type: "chat" },
    { id: "t-cursor", title: "Cursor", type: "chat" },
  ])
  setDesktopOverlayOpen(false)
  resetChatEmotes()
  flush()
  Object.values(mocks).forEach((mock) => mock.mockClear())
})

afterEach(() => cleanup())

/** Stands in for PixelCompanion: registers its element as a live host. */
function PixelHost() {
  const ref = pixelLiveHostRef()
  return <div ref={ref} data-testid="pixel-host" />
}

/** The composer's half: Pixel, and its controls while the view is "pixel". */
function ComposerPixel() {
  const view = useLiveDockView()
  return (
    <>
      <PixelHost />
      <Show when={view() === "pixel"}>
        <PixelLiveControls tint="#ff00aa" />
      </Show>
    </>
  )
}

describe("live controls on Pixel", () => {
  let intersect: ((visible: boolean) => void) | undefined

  beforeEach(() => {
    intersect = undefined
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
          intersect = (visible) => cb([{ isIntersecting: visible }])
        }
        observe() {}
        disconnect() {}
      }
    )
  })

  afterEach(() => vi.unstubAllGlobals())

  it("observes an idle host without forcing layout and clears it on unmount", () => {
    const read = vi.spyOn(HTMLElement.prototype, "getClientRects")
    try {
      const { unmount } = render(() => {
        const ref = pixelLiveHostRef(() => false)
        return <div ref={ref} />
      })
      expect(read).not.toHaveBeenCalled()
      expect(pixelLiveHostMounted()).toBe(false)
      intersect?.(true)
      flush()
      expect(pixelLiveHostMounted()).toBe(true)
      unmount()
      flush()
      expect(pixelLiveHostMounted()).toBe(false)
    } finally {
      read.mockRestore()
    }
  })

  it("leaves the call to Ditto Desktop's floating Pixel window even while the composer Pixel is visible", () => {
    render(() => (
      <>
        <LiveModeDock />
        <ComposerPixel />
      </>
    ))
    setActive(true)
    flush()
    intersect?.(true)
    flush()
    expect(screen.getByTestId("live-dock")).toHaveAttribute(
      "data-view",
      "pixel"
    )

    // The floating window is the call's one avatar: no composer controls and
    // no orb, or two Pixels would run the same call.
    setDesktopOverlayOpen(true)
    flush()
    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "none")
    expect(screen.queryByTestId("pixel-live-controls")).not.toBeInTheDocument()
    expect(screen.queryByTestId("live-orb")).not.toBeInTheDocument()

    setDesktopOverlayOpen(false)
    flush()
    expect(screen.getByTestId("live-dock")).toHaveAttribute(
      "data-view",
      "pixel"
    )
  })

  it("moves a minimized call's controls onto Pixel instead of floating the orb over it", () => {
    const [showPixel, setShowPixel] = createSignal(true)
    render(() => (
      <>
        <LiveModeDock />
        <Show when={showPixel()}>
          <ComposerPixel />
        </Show>
      </>
    ))
    setActive(true)
    flush()
    intersect?.(true)
    flush()

    expect(screen.getByTestId("live-dock")).toHaveAttribute(
      "data-view",
      "pixel"
    )
    expect(screen.queryByTestId("live-orb")).not.toBeInTheDocument()
    const controls = screen.getByTestId("pixel-live-controls")
    expect(controls).toHaveAttribute("data-state", "listening")
    expect(screen.getByTestId("pixel-live-status")).toHaveTextContent(
      "Listening..."
    )

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }))
    flush()
    expect(mocks.toggleMute).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole("button", { name: "End live mode" }))
    flush()
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()

    // Pixel scrolled off or hidden (display: none): the orb takes over so
    // the call never loses its controls.
    intersect?.(false)
    flush()
    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "orb")
    expect(screen.getByTestId("live-orb")).toBeInTheDocument()
    expect(screen.queryByTestId("pixel-live-controls")).not.toBeInTheDocument()

    intersect?.(true)
    flush()
    expect(screen.queryByTestId("live-orb")).not.toBeInTheDocument()

    // A surface with no composer unmounts Pixel: back to the orb.
    setShowPixel(false)
    flush()
    expect(screen.getByTestId("live-orb")).toBeInTheDocument()
  })

  it("keeps the orb for a Pixel that is mounted but hidden, even with no IntersectionObserver", () => {
    vi.stubGlobal("IntersectionObserver", undefined)
    // A composer kept mounted with display: none has no layout boxes.
    const rects = vi
      .spyOn(HTMLElement.prototype, "getClientRects")
      .mockReturnValue([] as unknown as DOMRectList)
    try {
      render(() => (
        <>
          <LiveModeDock />
          <ComposerPixel />
        </>
      ))
      setActive(true)
      flush()
      expect(screen.getByTestId("live-dock")).toHaveAttribute(
        "data-view",
        "orb"
      )
      expect(screen.getByTestId("live-orb")).toBeInTheDocument()
      expect(
        screen.queryByTestId("pixel-live-controls")
      ).not.toBeInTheDocument()
    } finally {
      rects.mockRestore()
    }
  })

  it("keeps a passive status line and inline controls during the call", () => {
    render(() => (
      <>
        <LiveModeDock />
        <ComposerPixel />
      </>
    ))
    setActive(true)
    flush()
    intersect?.(true)
    flush()

    const status = screen.getByTestId("pixel-live-status")
    expect(status).toHaveTextContent("Listening...")
    expect(status.closest("button")).toBeNull()
    expect(
      screen.getByRole("button", { name: "Mute microphone" })
    ).toBeEnabled()
    expect(screen.getByRole("button", { name: "Turn on camera" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "End live mode" })).toBeEnabled()
    expect(screen.queryByTestId("live-orb")).not.toBeInTheDocument()
  })
})

describe("LiveModeDock", () => {
  it("floats nothing while idle: the entry point lives in the composer or header", () => {
    render(() => <LiveModeDock />)

    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "none")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("starts live mode from the composer button, then offers to return to the call chat", () => {
    render(() => <LiveModeButton placement="composer" />)

    const button = screen.getByRole("button", { name: "Start live mode" })
    expect(button).toHaveAttribute("aria-keyshortcuts", "Alt+L")
    expect(button).toHaveAttribute("aria-pressed", "false")
    fireEvent.click(button)
    flush()
    expect(mocks.startLiveMode).toHaveBeenCalledOnce()

    setActive(true)
    flush()
    const running = screen.getByRole("button", { name: "Back to chat" })
    expect(running).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(running)
    flush()
    expect(mocks.startLiveMode).toHaveBeenCalledOnce()
  })

  it("shows the header button on Settings, Files and Memories even with a chat composer still mounted", () => {
    render(() => (
      <>
        <LiveModeHeaderButton />
        <LiveModeButton placement="composer" />
      </>
    ))
    const header = () =>
      document.querySelector(
        '[data-testid="live-mode-launcher"][data-placement="header"]'
      )
    const composer = () =>
      document.querySelector(
        '[data-testid="live-mode-launcher"][data-placement="composer"]'
      )

    expect(header()).not.toBeInTheDocument()
    for (const away of ["settings", "files", "memories"]) {
      setSurface(away)
      flush()
      expect(composer()).toBeInTheDocument()
      expect(header()).toBeInTheDocument()
    }
    setSurface("new-chat")
    flush()
    expect(header()).not.toBeInTheDocument()
  })

  it("cannot start mid-upload but still offers to return to an active call", () => {
    render(() => (
      <LiveModeButton
        placement="composer"
        disabledReason="Uploading files..."
      />
    ))

    const button = screen.getByRole("button", { name: "Start live mode" })
    expect(button).toHaveAttribute("aria-disabled", "true")
    fireEvent.click(button)
    flush()
    expect(mocks.startLiveMode).not.toHaveBeenCalled()

    setActive(true)
    flush()
    const running = screen.getByRole("button", { name: "Back to chat" })
    expect(running).not.toHaveAttribute("aria-disabled")
    fireEvent.click(running)
    flush()
  })

  it("shows the header button only where no composer carries one", () => {
    const [composer, setComposer] = createSignal(false)
    render(() => (
      <>
        <LiveModeHeaderButton />
        <Show when={composer()}>
          <LiveModeButton placement="composer" />
        </Show>
      </>
    ))
    const header = () =>
      document.querySelector(
        '[data-testid="live-mode-launcher"][data-placement="header"]'
      )

    expect(header()).toBeInTheDocument()
    setComposer(true)
    flush()
    expect(header()).not.toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Start live mode" })
    ).toHaveLength(1)
    setComposer(false)
    flush()
    expect(header()).toBeInTheDocument()

    setActive(true)
    flush()
    expect(header()).not.toBeInTheDocument()
  })

  it("toggles live mode with Alt+L from anywhere", () => {
    render(() => <LiveModeDock />)

    fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
    flush()
    expect(mocks.startLiveMode).toHaveBeenCalledOnce()

    setActive(true)
    flush()
    fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
    flush()
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()
  })

  it("waits for setup's tools stage: no button and no Alt+L before it", () => {
    // DITTO-2778: Live can open any surface, so it is one of setup's tools
    // and arrives with them (DITTO-2775), never mid-chat setup.
    setConversationalOnboarding({ uid: "u1", stage: "chat" })
    flush()
    try {
      render(() => (
        <>
          <LiveModeButton placement="composer" />
          <LiveModeDock />
        </>
      ))
      expect(
        screen.queryByRole("button", { name: "Start live mode" })
      ).not.toBeInTheDocument()
      fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
      flush()
      expect(mocks.startLiveMode).not.toHaveBeenCalled()
      // The agents stage reveals the tools: both work again.
      setConversationalOnboarding({ uid: "u1", stage: "agents" })
      flush()
      expect(
        screen.getByRole("button", { name: "Start live mode" })
      ).toBeInTheDocument()
      fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
      flush()
      expect(mocks.startLiveMode).toHaveBeenCalledOnce()
    } finally {
      setConversationalOnboarding(null, { teardown: true })
      flush()
    }
  })

  /** Start a call on the thread on screen, the way LiveModeProvider does. */
  const startCallHere = () => {
    setCallThreadId(activeThreadId())
    flush()
    setCallGraph({ alias: "main", kgID: kgID() })
    flush()
    setActive(true)
    flush()
  }

  it("keeps naming the called agent while the user opens another one (DITTO-1898)", () => {
    startCallHere()
    render(() => <LiveModeDock />)
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")

    // Open agent B, then Settings: the call stays with A.
    setActiveThreadId("t-cursor")
    flush()
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")
    setSurface("settings")
    flush()
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")
    expect(screen.getByTestId("live-orb")).toBeInTheDocument()
    expect(mocks.stopLiveMode).not.toHaveBeenCalled()
    expect(mocks.restartLiveMode).not.toHaveBeenCalled()
    expect(mocks.startLiveMode).not.toHaveBeenCalled()
  })

  it("keeps the called agent's name when its thread leaves the cached page", () => {
    startCallHere()
    render(() => <LiveModeDock />)
    setActiveThreadId("t-cursor")
    flush()
    setSessions([{ id: "t-cursor", title: "Cursor", type: "chat" }])
    flush()
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")
  })

  it("names the main agent for a call started on main, from any thread", () => {
    setActiveThreadId(null)
    flush()
    startCallHere()
    render(() => <LiveModeDock />)
    const main = screen.getByTestId("live-orb-agent").textContent
    setActiveThreadId("t-cursor")
    flush()
    expect(screen.getByTestId("live-orb-agent").textContent).toBe(main)
    expect(main).not.toContain("Cursor")
  })

  it("returns to the called agent's thread", () => {
    startCallHere()
    render(() => <LiveModeDock />)
    setActiveThreadId("t-cursor")
    flush()
    setSurface("settings")
    flush()
    mocks.setActiveThreadId.mockClear()

    fireEvent.click(
      screen.getByRole("button", { name: "Back to chat with Codex" })
    )
    flush()
    expect(mocks.setMainSurface).toHaveBeenCalledWith("chat")
    expect(mocks.setActiveThreadId).toHaveBeenCalledWith("t-codex")
    expect(activeThreadId()).toBe("t-codex")
  })

  it("keeps the called agent's name while its thread only resolves to the generic title", () => {
    startCallHere()
    render(() => <LiveModeDock />)
    setActiveThreadId("t-cursor")
    flush()
    setSessions([
      { id: "t-codex", title: "", type: "chat" },
      { id: "t-cursor", title: "Cursor", type: "chat" },
    ])
    flush()
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")
  })

  it("switches back to the call's graph and requests its thread there", () => {
    startCallHere()
    render(() => <LiveModeDock />)
    // The user moves to a company graph mid-call.
    setKgID("app_7_u1")
    flush()
    setActiveThreadId(null)
    flush()
    mocks.setActiveThreadId.mockClear()

    fireEvent.click(
      screen.getByRole("button", { name: "Back to chat with Codex" })
    )
    flush()
    expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
    expect(mocks.requestThread).toHaveBeenCalledWith({
      graphId: "",
      sessionId: "t-codex",
    })
    // The id is not applied to the company graph's thread list.
    expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
  })

  it('updates the label when the called thread is really titled "Chat"', () => {
    startCallHere()
    render(() => <LiveModeDock />)
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Codex")
    setSessions([
      { id: "t-codex", title: "Chat", type: "chat" },
      { id: "t-cursor", title: "Cursor", type: "chat" },
    ])
    flush()
    expect(screen.getByTestId("live-orb-agent")).toHaveTextContent("with Chat")
  })

  it("defers the cross-graph return as one navigation behind a leave guard", async () => {
    let approve!: (allowed: boolean) => void
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve
        }),
    })
    try {
      startCallHere()
      render(() => <LiveModeDock />)
      setKgID("app_7_u1")
      flush()

      fireEvent.click(
        screen.getByRole("button", { name: "Back to chat with Codex" })
      )
      flush()
      // Nothing moves while the editor is asked.
      expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
      expect(mocks.requestThread).not.toHaveBeenCalled()

      approve(true)
      await Promise.resolve()
      await Promise.resolve()
      flush()
      expect(mocks.setActiveGraphAlias).toHaveBeenCalledWith("main")
      expect(mocks.requestThread).toHaveBeenCalledWith({
        graphId: "",
        sessionId: "t-codex",
      })
    } finally {
      unregister()
    }
  })

  it("does not navigate for a call that ended while the leave guard was asking", async () => {
    let approve!: (allowed: boolean) => void
    const unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => true,
      beforeLeave: () =>
        new Promise<boolean>((resolve) => {
          approve = resolve
        }),
    })
    try {
      startCallHere()
      render(() => <LiveModeDock />)
      setKgID("app_7_u1")
      flush()
      setActiveThreadId("t-cursor")
      flush()
      mocks.setActiveThreadId.mockClear()

      fireEvent.click(
        screen.getByRole("button", { name: "Back to chat with Codex" })
      )
      flush()
      // The call ends while the editor is asked.
      setActive(false)
      flush()
      setCallThreadId(undefined)
      flush()
      approve(true)
      await Promise.resolve()
      await Promise.resolve()
      flush()

      expect(mocks.setActiveGraphAlias).not.toHaveBeenCalled()
      expect(mocks.requestThread).not.toHaveBeenCalled()
      expect(mocks.setActiveThreadId).not.toHaveBeenCalled()
      expect(activeThreadId()).toBe("t-cursor")
    } finally {
      unregister()
    }
  })

  it("keeps the elapsed time readable but out of the live status region", () => {
    startCallHere()
    setCallStartedAt(Date.now())
    flush()
    render(() => <LiveModeDock />)
    const timer = screen.getByTestId("live-orb-timer")
    expect(timer).not.toHaveAttribute("aria-hidden")
    expect(screen.getByRole("status")).not.toContainElement(timer)
  })

  it("the in-call launcher in another agent's composer also returns to the call", () => {
    startCallHere()
    render(() => <LiveModeButton placement="composer" />)
    setActiveThreadId("t-cursor")
    flush()

    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }))
    flush()
    expect(activeThreadId()).toBe("t-codex")
    expect(mocks.startLiveMode).not.toHaveBeenCalled()
  })

  it("shows the call's elapsed time", () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date("2026-11-05T12:00:00Z"))
      startCallHere()
      setCallStartedAt(Date.now() - 65_000)
      flush()
      render(() => <LiveModeDock />)
      expect(screen.getByTestId("live-orb-timer")).toHaveTextContent("1:05")
      vi.advanceTimersByTime(1000)
      flush()
      expect(screen.getByTestId("live-orb-timer")).toHaveTextContent("1:06")
    } finally {
      vi.useRealTimers()
    }
  })

  it("hides the header button when nobody is signed in", () => {
    setSignedIn(false)
    flush()
    render(() => (
      <>
        <LiveModeHeaderButton />
        <LiveModeDock />
      </>
    ))

    expect(
      screen.queryByRole("button", { name: "Start live mode" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "none")
  })

  it("swaps the launcher for the orb with mute and end", () => {
    render(() => <LiveModeDock />)
    setActive(true)
    flush()

    expect(
      screen.queryByRole("button", { name: "Start live mode" })
    ).not.toBeInTheDocument()
    expect(screen.getByTestId("live-orb")).toHaveAttribute(
      "data-state",
      "listening"
    )
    expect(screen.getByRole("status")).toHaveTextContent("Listening...")

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }))
    flush()
    expect(mocks.toggleMute).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole("button", { name: "End live mode" }))
    flush()
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()

    expect(
      screen
        .getByTestId("live-orb")
        .querySelector(".live-orb")
        ?.closest("button")
    ).toBeNull()
  })

  it("stays out of the way of meeting mode", () => {
    setActive(true)
    flush()
    setMode("meeting")
    flush()
    render(() => <LiveModeDock />)

    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "none")
    expect(
      screen.queryByRole("button", { name: "Start live mode" })
    ).not.toBeInTheDocument()
  })

  it("never offers to start live mode while a meeting is running", () => {
    setActive(true)
    flush()
    setMode("meeting")
    flush()
    render(() => <LiveModeButton placement="composer" />)

    expect(
      screen.queryByRole("button", { name: "Start live mode" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Back to chat" })).toBeNull()
    expect(mocks.startLiveMode).not.toHaveBeenCalled()
  })

  it("drives the aura from speech output while speaking and mic input otherwise", () => {
    setActive(true)
    flush()
    render(() => <LiveModeDock />)
    const orb = () =>
      screen.getByTestId("live-orb").querySelector<HTMLElement>(".live-orb")!

    expect(orb().style.getPropertyValue("--live-level")).toBe("0.4")
    setState("speaking")
    flush()
    expect(orb().style.getPropertyValue("--live-level")).toBe("0.8")
    setState("listening")
    flush()
    setMuted(true)
    flush()
    expect(orb().style.getPropertyValue("--live-level")).toBe("0")
    expect(
      screen.getByRole("button", { name: "Unmute microphone" })
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("captions the latest action first, then tools, then the transcript", () => {
    setActive(true)
    flush()
    render(() => <LiveModeDock />)
    const caption = () => screen.getByTestId("live-orb-caption")

    setTranscripts([
      { role: "user", text: "open my memory settings", timestamp: 1 },
    ])
    flush()
    expect(caption()).toHaveTextContent("open my memory settings")

    setToolCall({ id: "t1", name: "navigate_app", args: {} })
    flush()
    expect(caption()).toHaveTextContent("Using navigate_app…")

    setActionCaption("Opening Memory settings…")
    flush()
    expect(caption()).toHaveTextContent("Opening Memory settings…")
    expect(caption()).not.toHaveTextContent("navigate_app")
  })

  it("asks for the next request after a recovered connection instead of showing the cut-off reply", () => {
    setActive(true)
    flush()
    render(() => <LiveModeDock />)
    const caption = () => screen.getByTestId("live-orb-caption")

    setTranscripts([
      {
        role: "user",
        text: "tell me a story about a lighthouse",
        timestamp: 1,
      },
    ])
    flush()
    setRecoveryNeedsInput(true)
    flush()
    expect(caption()).toHaveTextContent(
      "Connection recovered. Please tell me what you’d like to do next."
    )
    expect(caption()).not.toHaveTextContent("lighthouse")

    // A genuine new reply clears the recovery state and the transcript returns.
    setRecoveryNeedsInput(false)
    setTranscripts((prev) => [
      ...prev,
      { role: "assistant", text: "Here is a new answer.", timestamp: 2 },
    ])
    flush()
    expect(caption()).toHaveTextContent("Here is a new answer.")
  })

  it("keeps status, agent and caption as separate elements for screen readers", () => {
    setActive(true)
    flush()
    setState("speaking")
    flush()
    setTranscripts([
      { role: "assistant", text: "Anything specific?", timestamp: 1 },
    ])
    flush()
    render(() => <LiveModeDock />)

    expect(screen.getByTestId("live-orb-status")).toHaveTextContent(
      /^Speaking\.\.\.$/
    )
    expect(screen.getByTestId("live-orb-caption-text")).toHaveTextContent(
      /^Anything specific\?$/
    )
    expect(screen.getByTestId("live-orb-caption").textContent).toBe(
      "Speaking... with Codex: Anything specific?"
    )
  })

  it("offers a new call in place of mute once the call cannot resume", () => {
    setActive(true)
    flush()
    setState("resume_unavailable")
    flush()
    render(() => <LiveModeDock />)

    expect(
      screen.queryByRole("button", { name: "Mute microphone" })
    ).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Start new call" }))
    flush()
    expect(mocks.restartLiveMode).toHaveBeenCalledOnce()
  })
})

describe("simulator preview hook", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    delete window.__dittoLiveDockPreview
  })

  it('stays off when the devtools flag is the string "false"', () => {
    vi.stubEnv("VITE_SIMULATOR_DEVTOOLS", "false")
    render(() => <LiveModeDock />)
    expect(window.__dittoLiveDockPreview).toBeUndefined()
  })

  it('is exposed only when the devtools flag is "true"', () => {
    vi.stubEnv("VITE_SIMULATOR_DEVTOOLS", "true")
    render(() => <LiveModeDock />)
    expect(typeof window.__dittoLiveDockPreview).toBe("function")
  })

  it.each(["End live mode", "Mute microphone"])(
    "moves focus to the start button when Alt+L ends a call from %s",
    async (name) => {
      mocks.stopLiveMode.mockImplementationOnce(() => setActive(false))
      setActive(true)
      flush()
      render(() => (
        <>
          <LiveModeDock />
          <LiveModeHeaderButton />
        </>
      ))
      const control = screen.getByRole("button", { name })
      control.focus()
      fireEvent.keyDown(control, { key: "l", code: "KeyL", altKey: true })
      flush()
      expect(control).not.toBeInTheDocument()
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Start live mode" })
        ).toHaveFocus()
      )
    }
  )

  it("keeps Alt+L off the real session while a preview is shown", () => {
    vi.stubEnv("VITE_SIMULATOR_DEVTOOLS", "true")
    setActive(true)
    flush()
    render(() => <LiveModeDock />)
    window.__dittoLiveDockPreview?.({ state: "listening" })
    flush()

    fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
    flush()
    expect(mocks.stopLiveMode).not.toHaveBeenCalled()
    setActive(false)
    flush()
    fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
    flush()
    expect(mocks.startLiveMode).not.toHaveBeenCalled()

    window.__dittoLiveDockPreview?.(null)
    flush()
    setActive(true)
    flush()
    fireEvent.keyDown(document, { key: "l", code: "KeyL", altKey: true })
    flush()
    expect(mocks.stopLiveMode).toHaveBeenCalledOnce()
  })
})

describe("liveDockLift", () => {
  const viewport = { width: 375, height: 812 }
  const rect = (left: number, top: number, right: number, bottom: number) => ({
    left,
    top,
    right,
    bottom,
    width: right - left,
    height: bottom - top,
  })

  it("lifts above a full-width composer in the dock's column", () => {
    expect(liveDockLift([rect(0, 740, 375, 812)], viewport, 300, 84, 52)).toBe(
      812 - 740 + 12
    )
  })

  it("stays down when the composer ends left of the dock column", () => {
    const wide = { width: 1440, height: 900 }
    expect(liveDockLift([rect(510, 822, 1250, 886)], wide, 1364, 84, 52)).toBe(
      0
    )
  })

  it("never lifts the dock off the top of the screen", () => {
    // A sheet that fills the column from the very top into the bottom band.
    const dockHeight = 132
    const lift = liveDockLift(
      [rect(0, 0, 375, 812)],
      viewport,
      200,
      dockHeight + 32,
      dockHeight
    )
    expect(lift).toBe(812 - dockHeight - 12)
    // Bottom offset = lift, so the dock's top edge stays on screen.
    expect(812 - lift - dockHeight).toBeGreaterThanOrEqual(0)
  })

  it("ignores hidden and off-band obstacles", () => {
    expect(
      liveDockLift(
        [rect(0, 0, 0, 0), rect(0, 100, 375, 200)],
        viewport,
        300,
        84,
        52
      )
    ).toBe(0)
  })
})

describe("formatCallElapsed", () => {
  it("formats minutes and hours like a phone call", () => {
    expect(formatCallElapsed(0)).toBe("0:00")
    expect(formatCallElapsed(-5)).toBe("0:00")
    expect(formatCallElapsed(59_999)).toBe("0:59")
    expect(formatCallElapsed(65_000)).toBe("1:05")
    expect(formatCallElapsed(3_725_000)).toBe("1:02:05")
  })
})

describe("unified floating Pixel avatar in LiveModeDock", () => {
  it("renders a floating holographic Ditto Pixel avatar with emotions instead of a plain sphere", () => {
    vi.useFakeTimers()
    try {
      setCallStartedAt(Date.now() - 1000)
      setActive(true)
      flush()
      render(() => <LiveModeDock />)

      const dock = screen.getByTestId("live-orb")
      expect(dock).toHaveAttribute("data-pixel-mood", "curious")
      expect(dock.querySelector("svg.pixel-companion-svg")).not.toBeNull()

      setState("speaking")
      flush()
      expect(dock).toHaveAttribute("data-pixel-mood", "chatty")

      applyChatEmoteEvent("main", "", { mood: "celebrate", phase: "response" })
      flush()
      expect(dock).toHaveAttribute("data-pixel-mood", "celebrate")

      // Call emote expires after 7.5s and returns to the live-state mood.
      vi.advanceTimersByTime(7_600)
      flush()
      expect(dock).toHaveAttribute("data-pixel-mood", "chatty")
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not apply a pre-call emote's lie motion when showing a state-derived mood", () => {
    const animate = vi.fn((_frames?: unknown) => ({ cancel: vi.fn() }))
    const prevAnimate = Element.prototype.animate
    Element.prototype.animate =
      animate as unknown as typeof Element.prototype.animate
    try {
      // Pre-call emote recorded before the call started.
      applyChatEmoteEvent("main", "", {
        mood: "sleepy",
        phase: "response",
        motion: "lie",
      })
      setCallStartedAt(Date.now() + 5_000)
      setActive(true)
      flush()
      render(() => <LiveModeDock />)

      const dock = screen.getByTestId("live-orb")
      expect(dock).toHaveAttribute("data-pixel-mood", "curious")
      // No rotation keyframes from the pre-call "lie" emote should have run.
      const ranLie = animate.mock.calls.some(([frames]) =>
        JSON.stringify(frames).includes("-96deg")
      )
      expect(ranLie).toBe(false)
    } finally {
      Element.prototype.animate = prevAnimate
    }
  })

  it("defers the non-chat floating dock while Ditto Desktop's always-on-top Pixel window is open", () => {
    setActive(true)
    flush()
    render(() => <LiveModeDock />)
    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "orb")

    setDesktopOverlayOpen(true)
    flush()
    expect(screen.getByTestId("live-dock")).toHaveAttribute("data-view", "none")
  })

  it("propagates the resolved Pixel tint to the ancestor of the Seeing screen badge", () => {
    render(() => (
      <LiveOrbView
        state="listening"
        computerUseActive={true}
        tint="#F5C451"
        level={0}
        muted={false}
        status="Listening..."
        caption={null}
        agent={null}
        onToggleMute={() => {}}
        onEnd={() => {}}
        onRestart={() => {}}
      />
    ))
    const orb = screen.getByTestId("live-orb")
    const badge = screen.getByTestId("live-orb-screen-badge")
    expect(orb.contains(badge)).toBe(true)
    expect(orb.style.getPropertyValue("--live-pixel-tint")).toBe("#F5C451")
  })

  it("does not attach ResizeObserver while hidden and attaches when orb is active", () => {
    const observe = vi.fn()
    const disconnect = vi.fn()
    const prevResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class MockResizeObserver {
      observe = observe
      unobserve = vi.fn()
      disconnect = disconnect
    } as unknown as typeof ResizeObserver
    try {
      setActive(false)
      flush()
      render(() => <LiveModeDock />)
      expect(screen.getByTestId("live-dock")).toHaveAttribute(
        "data-view",
        "none"
      )
      expect(observe).not.toHaveBeenCalled()

      setActive(true)
      flush()
      expect(screen.getByTestId("live-dock")).toHaveAttribute(
        "data-view",
        "orb"
      )
      expect(observe).toHaveBeenCalled()

      setActive(false)
      flush()
      expect(disconnect).toHaveBeenCalled()
    } finally {
      globalThis.ResizeObserver = prevResizeObserver
    }
  })
})
