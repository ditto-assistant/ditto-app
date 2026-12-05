import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { LocalComputerLiveView } from "./LocalComputerLiveView"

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
    ;(globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket =
      originalWebSocket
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
  })
})
