import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  LIVE_VIEW_STARTUP_TIMEOUT_MS,
  LocalComputerLiveView,
} from "./LocalComputerLiveView"

const mocks = vi.hoisted(() => ({
  mintToken: vi.fn(),
  buildWSUrl: vi.fn(),
  takeOver: vi.fn(),
  handBack: vi.fn(),
  resumeControl: vi.fn(),
  sendInput: vi.fn(),
  toastSuccess: vi.fn(),
  toastInfo: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/api/computers", () => ({
  COMPUTER_LIVE_VIEW_SUBPROTOCOL: "ditto-computer-live-v1",
  SIMULATOR_LIVE_VIEW_WS_PREFIX: "simulator://computers/live-view/",
  mintComputerLiveViewToken: (...args: unknown[]) => mocks.mintToken(...args),
  buildComputerLiveViewWSUrl: (...args: unknown[]) => mocks.buildWSUrl(...args),
  takeOverComputer: (...args: unknown[]) => mocks.takeOver(...args),
  handBackComputer: (...args: unknown[]) => mocks.handBack(...args),
  resumeComputerControl: (...args: unknown[]) => mocks.resumeControl(...args),
  sendComputerLiveInput: (...args: unknown[]) => mocks.sendInput(...args),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args),
    error: vi.fn(),
  },
}))

vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.notifyError(...args),
}))

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []

  url: string
  protocols: string | string[] | undefined
  readyState = FakeWebSocket.CONNECTING
  sent: string[] = []
  private listeners = new Map<string, Array<(event: unknown) => void>>()

  constructor(url: string, protocols?: string | string[]) {
    this.url = url
    this.protocols = protocols
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type: string, fn: (event: unknown) => void) {
    const existing = this.listeners.get(type) ?? []
    existing.push(fn)
    this.listeners.set(type, existing)
  }

  private emit(type: string, event: unknown) {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event)
    }
  }

  send(data: string) {
    this.sent.push(data)
  }

  close(code = 1000, reason = "") {
    this.readyState = FakeWebSocket.CLOSED
    this.emit("close", { code, reason })
  }

  emitOpen() {
    this.readyState = FakeWebSocket.OPEN
    this.emit("open", {})
  }

  emitMessage(payload: Record<string, unknown>) {
    this.emit("message", { data: JSON.stringify(payload) })
  }
}

describe("LocalComputerLiveView", () => {
  const originalWebSocket = globalThis.WebSocket

  beforeEach(() => {
    FakeWebSocket.instances = []
    ;(globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket =
      FakeWebSocket as unknown as typeof WebSocket

    mocks.mintToken.mockResolvedValue({
      token: "tok-live-123",
      streamId: "stream-1",
      viewerSessionId: "vs-test-1",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      source: "screen",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      wsPath:
        "/api/v5/computers/live-view/ws/host%3A11111111-1111-4111-8111-111111111111",
    })
    mocks.buildWSUrl.mockReturnValue(
      "wss://api.heyditto.ai/api/v5/computers/live-view/ws/host%3A11111111-1111-4111-8111-111111111111"
    )
    mocks.takeOver.mockResolvedValue({
      computerId: "host:11111111-1111-4111-8111-111111111111",
      state: "human",
      pausedReason: "",
    })
    mocks.handBack.mockResolvedValue({
      computerId: "host:11111111-1111-4111-8111-111111111111",
      state: "agent",
      pausedReason: "",
      screenshotCaptured: true,
    })
    mocks.resumeControl.mockResolvedValue({
      computerId: "host:11111111-1111-4111-8111-111111111111",
      state: "agent",
      pausedReason: "",
    })
    mocks.sendInput.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.useRealTimers()
    ;(globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket =
      originalWebSocket
  })

  it("explains local resume without claiming control while disconnected", async () => {
    render(() => (
      <LocalComputerLiveView computerId="host:11111111-1111-4111-8111-111111111111" />
    ))
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "ready",
      controlState: "human",
      relayConnected: false,
    })
    expect(await screen.findByText(/Resume on this Mac/)).toBeInTheDocument()
    expect(screen.queryByText("You have control")).toBeNull()
    expect(screen.queryByTestId("live-view-hand-back")).toBeNull()
    // A different API replica may own the relay. A real frame supersedes ready.
    ws.emitMessage({
      type: "live.frame",
      seq: 1,
      data: "ZmFrZQ==",
      width: 800,
      height: 600,
    })
    expect(await screen.findByText("You have control")).toBeInTheDocument()
  })

  it("authenticates over first-frame WS token, renders frames with ack, and handles Take over / Hand back", async () => {
    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
        focusTarget={{ x: 480, y: 300, label: "Submit button" }}
      />
    ))

    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    expect(ws.protocols).toEqual(["ditto-computer-live-v1"])
    expect(ws.url).not.toContain("tok-live-123")

    ws.emitOpen()
    expect(ws.sent.length).toBe(1)
    const authFrame = JSON.parse(ws.sent[0]!) as Record<string, unknown>
    expect(authFrame.type).toBe("auth")
    expect(authFrame.token).toBe("tok-live-123")
    expect(authFrame.viewerSessionId).toBe("vs-test-1")

    ws.emitMessage({
      type: "ready",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
    })
    ws.emitMessage({
      type: "live.frame",
      seq: 7,
      mimeType: "image/jpeg",
      data: "ZmFrZQ==",
      width: 960,
      height: 600,
    })

    const img = await screen.findByTestId("live-view-frame")
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,ZmFrZQ==")
    expect(screen.getByTestId("live-view-target-reticle")).toBeVisible()

    // Ack frame sent back for backpressure
    const ackFrame = ws.sent
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .find((m) => m.type === "ack")
    expect(ackFrame).toEqual({ type: "ack", seq: 7 })

    // Take over transitions control to human
    const takeOverBtn = screen.getByTestId("live-view-take-over")
    await fireEvent.click(takeOverBtn)
    await waitFor(() =>
      expect(mocks.takeOver).toHaveBeenCalledWith(
        "host:11111111-1111-4111-8111-111111111111",
        { reason: "phone_takeover" }
      )
    )
    expect(screen.getByTestId("live-view-control-badge")).toHaveTextContent(
      "You have control"
    )

    // Keyboard bar sends type_text input over WS while in human control
    const keyboardBtn = screen.getByTestId("live-view-keyboard-toggle")
    await fireEvent.click(keyboardBtn)
    const textInput = await screen.findByTestId("live-view-type-input")
    await fireEvent.input(textInput, { target: { value: "hello mac" } })
    await fireEvent.click(screen.getByTestId("live-view-type-send"))

    const inputMsg = ws.sent
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .find((m) => m.type === "input")
    expect(inputMsg).toMatchObject({
      type: "input",
      action: "type_text",
      args: { text: "hello mac" },
    })

    // Hand back with note transitions back to agent
    const handBackBtn = screen.getByTestId("live-view-hand-back")
    await fireEvent.click(handBackBtn)
    const noteInput = await screen.findByTestId("live-view-hand-back-note")
    await fireEvent.input(noteInput, {
      target: { value: "I finished the 2FA prompt" },
    })
    const confirmBtn = screen.getByTestId("live-view-hand-back-confirm")
    await fireEvent.click(confirmBtn)

    await waitFor(() =>
      expect(mocks.handBack).toHaveBeenCalledWith(
        "host:11111111-1111-4111-8111-111111111111",
        { note: "I finished the 2FA prompt" }
      )
    )
    expect(screen.getByTestId("live-view-control-badge")).toHaveTextContent(
      "Ditto in control"
    )
  })

  it("shows Screen Recording permissions_needed state instead of silently hanging", async () => {
    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "live.status",
      status: "permissions_needed",
      code: "screen_recording_missing",
      message:
        "Screen Recording permission was revoked on this Mac. Re-enable Ditto in System Settings -> Privacy & Security -> Screen Recording.",
    })

    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent("Screen Recording permission needed")
    expect(notice).toHaveTextContent(
      "Enable Screen Recording for Ditto Computer Use"
    )
    expect(notice.textContent).not.toContain("Re-enable Ditto in")
    expect(screen.getByTestId("live-view-take-over")).toBeVisible()
    ws.emitMessage({
      type: "ready",
      controlState: "paused",
      relayConnected: true,
    })
    expect(await screen.findByTestId("live-view-resume")).toBeVisible()
    await fireEvent.click(screen.getByTestId("live-view-take-over"))
    expect(await screen.findByTestId("live-view-hand-back")).toBeVisible()
    expect(screen.getByTestId("live-view-keyboard-toggle")).toBeDisabled()
    expect(screen.queryByText("You have control")).toBeNull()
  })

  it("guides older hosts to check for updates when the helper is already enabled", async () => {
    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    const legacy =
      "Screen Recording permission is turned off for Ditto on this Mac."
    ws.emitMessage({
      type: "live.status",
      status: "permissions_needed",
      code: "screen_recording_lapsed",
      message: legacy,
    })
    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toHaveTextContent(
      "Enable Screen Recording for Ditto Computer Use"
    )
    expect(notice).toHaveTextContent(
      "check for Ditto Desktop updates on this Mac"
    )
    expect(notice.textContent).not.toContain(legacy)
    ws.close(4412, legacy)
    await waitFor(() =>
      expect(notice).toHaveTextContent(
        "check for Ditto Desktop updates on this Mac"
      )
    )
  })

  it("uses the helper name when a 4412 close carries legacy guidance", async () => {
    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.close(4412, "Re-enable Ditto in System Settings")
    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toHaveTextContent(
      "Enable Screen Recording for Ditto Computer Use"
    )
    expect(notice.textContent).not.toContain("Re-enable Ditto in")
  })

  it("says a protected page is open, then continues with the next frame", async () => {
    render(() => (
      <LocalComputerLiveView computerId="host:11111111-1111-4111-8111-111111111111" />
    ))
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({ type: "ready", controlState: "agent" })
    ws.emitMessage({ type: "live.status", status: "protected" })
    expect(await screen.findByTestId("live-view-protected")).toBeInTheDocument()
    expect(screen.queryByTestId("live-view-permissions-needed")).toBeNull()
    expect(screen.queryByText("Disconnected")).toBeNull()
    expect(screen.getByTestId("live-view-take-over")).toBeInTheDocument()

    ws.emitMessage({
      type: "live.frame",
      seq: 1,
      data: "ZmFrZQ==",
      width: 800,
      height: 600,
    })
    await waitFor(() =>
      expect(screen.queryByTestId("live-view-protected")).toBeNull()
    )
    expect(ws.sent.at(-1)).toContain('"ack"')
  })

  it("shows Accessibility permissions_needed heading and fallback copy on live.status accessibility_missing", async () => {
    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "live.status",
      status: "permissions_needed",
      code: "accessibility_missing",
    })

    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent("Accessibility permission needed")
    expect(notice).toHaveTextContent(
      "Enable Accessibility for Ditto Computer Use"
    )
    ws.close(4412, "Re-enable Ditto in System Settings")
    await waitFor(() =>
      expect(notice).toHaveTextContent(
        "Enable Accessibility for Ditto Computer Use"
      )
    )
    expect(notice.textContent).not.toContain("Screen Recording")
  })

  it("keeps pinch, pan and two-finger scrolling separate and requests sharper frames", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "ready",
      controlState: "human",
      pausedReason: "",
      relayConnected: true,
    })
    ws.emitMessage({
      type: "live.frame",
      seq: 1,
      mimeType: "image/jpeg",
      data: "ZmFrZQ==",
      width: 1280,
      height: 800,
    })

    const img = await screen.findByTestId("live-view-frame")
    // Render at half the streamed frame dimensions (2x frame-to-CSS scale).
    vi.spyOn(img, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 640,
      bottom: 400,
      width: 640,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const stage = screen.getByTestId("live-view-stage")

    expect(stage).toHaveAttribute("data-native-pinch")
    vi.spyOn(stage, "getBoundingClientRect").mockReturnValue(
      img.getBoundingClientRect()
    )
    const touches = (x: number, y: number, d: number) => [
      { clientX: x - d, clientY: y },
      { clientX: x + d, clientY: y },
    ]
    const sent = (type: string) =>
      ws.sent.map((m) => JSON.parse(m)).filter((m) => m.type === type)
    fireEvent.pointerDown(stage, { clientX: 250, clientY: 200 })
    fireEvent.touchStart(stage, { touches: touches(320, 200, 70) })
    fireEvent.touchMove(stage, { touches: touches(320, 180, 140) })
    fireEvent.touchEnd(stage, { touches: [] })
    fireEvent.pointerUp(stage, { clientX: 180, clientY: 180 })
    await vi.advanceTimersByTimeAsync(400)
    expect(img.parentElement?.style.transform).toContain("scale(2)")
    expect(sent("viewport").at(-1)).toMatchObject({
      maxWidth: 1280,
      quality: 85,
    })
    expect(sent("input")).toHaveLength(0)
    fireEvent.touchStart(stage, { touches: [{ clientX: 200, clientY: 200 }] })
    fireEvent.touchMove(stage, { touches: [{ clientX: 250, clientY: 200 }] })
    fireEvent.touchEnd(stage, { touches: [] })
    flush()
    expect(img.parentElement?.style.transform).toContain("50px")
    fireEvent.touchStart(stage, { touches: touches(320, 200, 50) })
    fireEvent.touchMove(stage, { touches: touches(320, 156, 50) })
    fireEvent.touchEnd(stage, { touches: [] })
    expect(sent("input")).toEqual([
      expect.objectContaining({
        action: "scroll",
        args: {
          x: 640,
          y: 312,
          amount: 2,
          direction: "down",
          liveFrame: { width: 1280, height: 800 },
        },
      }),
    ])
    await fireEvent.click(screen.getByRole("button", { name: "Zoom out" }))
    expect(img.parentElement?.style.transform).toContain("scale(1)")
  })

  it("evaluates drag threshold in CSS pixels rather than streamed frame pixels", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(1))
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "ready",
      controlState: "human",
      pausedReason: "",
      relayConnected: true,
    })
    ws.emitMessage({
      type: "live.frame",
      seq: 1,
      mimeType: "image/jpeg",
      data: "ZmFrZQ==",
      width: 1280,
      height: 800,
    })

    const img = await screen.findByTestId("live-view-frame")
    // Render at half the streamed frame dimensions (2x frame-to-CSS scale).
    vi.spyOn(img, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 640,
      bottom: 400,
      width: 640,
      height: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })
    const stage = screen.getByTestId("live-view-stage")

    // A 10 CSS-pixel move maps to 20 frame pixels (> 18 frame px, <= 18 CSS px),
    // so it must register as a click rather than a drag.
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 100, button: 0 })
    fireEvent.pointerUp(stage, { clientX: 110, clientY: 100, button: 0 })
    await vi.advanceTimersByTimeAsync(350)

    const inputsAfterTap = ws.sent
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .filter((m) => m.type === "input")
    expect(inputsAfterTap).toHaveLength(1)
    expect(inputsAfterTap[0]).toMatchObject({
      action: "click",
      args: { x: 220, y: 200 },
    })

    // A 20 CSS-pixel move (> 18 CSS px) must register as a drag immediately.
    fireEvent.pointerDown(stage, { clientX: 100, clientY: 100, button: 0 })
    fireEvent.pointerUp(stage, { clientX: 120, clientY: 100, button: 0 })

    const inputsAfterDrag = ws.sent
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .filter((m) => m.type === "input")
    expect(inputsAfterDrag).toHaveLength(2)
    expect(inputsAfterDrag[1]).toMatchObject({
      action: "drag",
      args: { from_x: 200, from_y: 200, to_x: 240, to_y: 200 },
    })

    fireEvent.pointerDown(stage, { clientX: 638, clientY: 100, button: 0 })
    fireEvent.pointerUp(stage, { clientX: 642, clientY: 100, button: 0 })
    await vi.advanceTimersByTimeAsync(350)
    fireEvent.pointerDown(stage, { clientX: 638, clientY: 100, button: 0 })
    fireEvent.pointerUp(stage, { clientX: 700, clientY: 100, button: 0 })
    await vi.advanceTimersByTimeAsync(350)
    const inputs = ws.sent
      .map((raw) => JSON.parse(raw))
      .filter((m) => m.type === "input")
    expect(inputs).toHaveLength(3)
    expect(inputs[2]).toMatchObject({
      action: "click",
      args: { x: 1276, y: 200 },
    })
  })

  it("times out to error state and closes the socket when no live.status or frame arrives", async () => {
    vi.useFakeTimers()

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await Promise.resolve()
    await Promise.resolve()
    expect(FakeWebSocket.instances).toHaveLength(1)
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "ready",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
    })

    const root = screen.getByTestId("local-computer-live-view")
    expect(root.getAttribute("data-stream-state")).toBe("connecting")

    await vi.advanceTimersByTimeAsync(LIVE_VIEW_STARTUP_TIMEOUT_MS - 1)
    expect(root.getAttribute("data-stream-state")).toBe("connecting")
    expect(ws.readyState).toBe(FakeWebSocket.OPEN)

    await vi.advanceTimersByTimeAsync(1)
    expect(root.getAttribute("data-stream-state")).toBe("error")
    expect(ws.readyState).toBe(FakeWebSocket.CLOSED)
    expect(screen.getByTestId("live-view-disconnected")).toBeVisible()
    expect(
      screen.getByText("Timed out waiting for the Mac to start streaming.")
    ).toBeVisible()
  })

  it("clears the startup deadline once a frame arrives", async () => {
    vi.useFakeTimers()

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    await Promise.resolve()
    await Promise.resolve()
    const ws = FakeWebSocket.instances[0]!
    ws.emitOpen()
    ws.emitMessage({
      type: "live.frame",
      seq: 1,
      mimeType: "image/jpeg",
      data: "ZmFrZQ==",
      width: 960,
      height: 600,
    })
    flush()

    const root = screen.getByTestId("local-computer-live-view")
    expect(root.getAttribute("data-stream-state")).toBe("streaming")

    await vi.advanceTimersByTimeAsync(LIVE_VIEW_STARTUP_TIMEOUT_MS + 1000)
    flush()
    expect(root.getAttribute("data-stream-state")).toBe("streaming")
    expect(ws.readyState).toBe(FakeWebSocket.OPEN)
  })

  it("streams via the simulator live-view socket stub without opening a network WebSocket", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const simWsPath =
      "simulator://computers/live-view/host%3A11111111-1111-4111-8111-111111111111"
    mocks.mintToken.mockResolvedValueOnce({
      token: "sim-tok-1",
      streamId: "sim-stream-1",
      viewerSessionId: "vs-sim-1",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      source: "screen",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      wsPath: simWsPath,
    })
    mocks.buildWSUrl.mockReturnValueOnce(simWsPath)

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    const img = await screen.findByTestId("live-view-frame")
    expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(
      screen
        .getByTestId("local-computer-live-view")
        .getAttribute("data-stream-state")
    ).toBe("streaming")
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it("reports permissions_needed via the simulator live-view socket stub when screen recording is off", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const simWsPath =
      "simulator://computers/live-view/host%3A33333333-3333-4333-8333-333333333333?status=permissions_needed"
    mocks.mintToken.mockResolvedValueOnce({
      token: "sim-tok-2",
      streamId: "sim-stream-2",
      viewerSessionId: "vs-sim-2",
      computerId: "host:33333333-3333-4333-8333-333333333333",
      source: "screen",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      wsPath: simWsPath,
    })
    mocks.buildWSUrl.mockReturnValueOnce(simWsPath)

    render(() => (
      <LocalComputerLiveView
        computerId="host:33333333-3333-4333-8333-333333333333"
        computerName="Office iMac"
      />
    ))

    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent("Screen Recording permission needed")
    expect(notice).toHaveTextContent(
      "Enable Screen Recording for Ditto Computer Use"
    )
    expect(notice.textContent).not.toContain("Re-enable Ditto in")
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it("reports accessibility_missing via the simulator live-view socket stub without blaming Screen Recording", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const simWsPath =
      "simulator://computers/live-view/host%3A11111111-1111-4111-8111-111111111111?status=permissions_needed&code=accessibility_missing"
    mocks.mintToken.mockResolvedValueOnce({
      token: "sim-tok-3",
      streamId: "sim-stream-3",
      viewerSessionId: "vs-sim-3",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      source: "screen",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      wsPath: simWsPath,
    })
    mocks.buildWSUrl.mockReturnValueOnce(simWsPath)

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent("Accessibility permission needed")
    expect(notice).toHaveTextContent(
      "Enable Accessibility for Ditto Computer Use"
    )
    expect(notice.textContent).not.toContain("Screen Recording")
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it("reports both permissions missing when simulator socket receives permissions_missing", async () => {
    vi.stubEnv("VITE_SIMULATOR", "true")
    const simWsPath =
      "simulator://computers/live-view/host%3A11111111-1111-4111-8111-111111111111?status=permissions_needed&code=permissions_missing"
    mocks.mintToken.mockResolvedValueOnce({
      token: "sim-tok-4",
      streamId: "sim-stream-4",
      viewerSessionId: "vs-sim-4",
      computerId: "host:11111111-1111-4111-8111-111111111111",
      source: "screen",
      controlState: "agent",
      pausedReason: "",
      relayConnected: true,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      wsPath: simWsPath,
    })
    mocks.buildWSUrl.mockReturnValueOnce(simWsPath)

    render(() => (
      <LocalComputerLiveView
        computerId="host:11111111-1111-4111-8111-111111111111"
        computerName="MacBook Pro"
      />
    ))

    const notice = await screen.findByTestId("live-view-permissions-needed")
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent("Permissions needed")
    expect(notice).toHaveTextContent(
      "Enable Screen Recording and Accessibility for Ditto Computer Use"
    )
    expect(FakeWebSocket.instances).toHaveLength(0)
  })
})
