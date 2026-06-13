import { beforeEach, describe, expect, it, vi } from "vitest"
import { connectAgentChat } from "./agentChat"

const mocks = vi.hoisted(() => ({
  fetchDittoAPI: vi.fn(),
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://staging-api.heyditto.ai",
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mocks.fetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mocks.fetchDittoAPIOrThrow(...args),
}))

class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  readyState = MockWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED
  })

  constructor(public readonly url: string) {
    webSockets.push(this)
  }
}

let webSockets: MockWebSocket[] = []

beforeEach(() => {
  webSockets = []
  mocks.fetchDittoAPI.mockReset()
  mocks.fetchDittoAPIOrThrow.mockReset()
  mocks.fetchDittoAPIOrThrow.mockResolvedValue({ ticket: "ticket-1" })
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    value: MockWebSocket,
  })
})

describe("connectAgentChat", () => {
  it("uses the provided auth token when creating a websocket session", async () => {
    await connectAgentChat("main", "token-123", vi.fn())

    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledWith(
      "/api/v5/agents/chat/ws-session",
      expect.anything(),
      {
        method: "POST",
        body: {},
        headers: { Authorization: "Bearer token-123" },
      }
    )
  })

  it("connects to the websocket using the returned short-lived ticket", async () => {
    await connectAgentChat("main", "token-123", vi.fn())

    expect(webSockets).toHaveLength(1)
    expect(webSockets[0]?.url).toBe(
      "wss://staging-api.heyditto.ai/api/v5/agents/chat/ws?agentID=main&ticket=ticket-1"
    )
  })

  it("includes replay options when resuming a websocket stream", async () => {
    await connectAgentChat("main", "token-123", vi.fn(), undefined, {
      sinceEventID: "42",
      replayActiveStreams: true,
    })

    expect(webSockets[0]?.url).toBe(
      "wss://staging-api.heyditto.ai/api/v5/agents/chat/ws?agentID=main&ticket=ticket-1&sinceEventID=42&replayActive=true"
    )
  })
})
