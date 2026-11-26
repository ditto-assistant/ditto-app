import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { createComponent } from "@solidjs/web"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import {
  CLIENT_CONTEXT_DEBOUNCE_MS,
  type LiveActionDriver,
  type LiveClientSnapshot,
  registerLiveActionDriver,
} from "@/lib/liveClientActions"
import {
  LIVE_MODE_MIN_RECONNECT_DELAY_MS,
  LiveModeProvider,
  useLiveMode,
} from "./LiveModeContext"

const mocks = vi.hoisted(() => ({
  threadId: vi.fn(() => "thread-42"),
  audio: {
    startCapture: vi.fn(async () => "client_vad"),
    stopCapture: vi.fn(),
    playPCM: vi.fn(),
    flushPlayback: vi.fn(),
    amplitude: () => 0,
    playbackAmplitude: () => 0,
    isPlaying: () => false,
    isMuted: () => false,
    toggleMute: vi.fn(),
  },
  camera: {
    cameraOn: () => false,
    cameraBusy: () => false,
    cameras: () => [],
    selectedCameraId: () => "",
    startCamera: vi.fn(),
    stopCamera: vi.fn(),
    selectCamera: vi.fn(),
    flipCamera: vi.fn(),
    getVideoElement: () => null,
  },
}))

vi.mock("@/lib/toast", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    getToken: async () => "test-token",
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ ensureAIDataConsent: async () => true }),
}))
vi.mock("@/hooks/useLiveModeAudio", () => ({
  useLiveModeAudio: () => mocks.audio,
}))
vi.mock("@/hooks/useLiveModeCamera", () => ({
  useLiveModeCamera: () => mocks.camera,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => mocks.threadId() }),
}))
vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({ data: undefined, isLoading: false, isPending: false }),
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))
vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => false,
  isNativeIOSPlatform: () => false,
  isNativeAndroidPlatform: () => false,
  getPlatformString: () => "web",
}))
vi.mock("@/lib/nativeAppSettings", () => ({
  openNativeAppSettings: vi.fn(),
}))

class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  readyState = MockWebSocket.CONNECTING
  onopen: (() => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  bufferedAmount = 0
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = MockWebSocket.CLOSED
  })
  constructor(public readonly url: string) {
    sockets.push(this)
  }
}

let sockets: MockWebSocket[] = []
let unregister: (() => void) | undefined

function sent(socket: MockWebSocket, type: string): Record<string, unknown>[] {
  return socket.send.mock.calls
    .map(([raw]) => JSON.parse(raw as string) as Record<string, unknown>)
    .filter((message) => message.type === type)
}

function receive(socket: MockWebSocket, data: Record<string, unknown>) {
  socket.onmessage?.({ data: JSON.stringify(data) } as MessageEvent)
  flush()
}

function start(socket: MockWebSocket, resumed = false) {
  socket.readyState = MockWebSocket.OPEN
  socket.onopen?.()
  flush()

  receive(socket, {
    type: "session_started",
    resumeToken: "resume-token",
    resumed,
  })
  flush()
}

function renderProvider() {
  let live!: ReturnType<typeof useLiveMode>
  const Harness = () => {
    live = useLiveMode()
    return null
  }
  render(() =>
    createComponent(QueryClientProvider, {
      client: new QueryClient(),
      get children() {
        return createComponent(LiveModeProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        })
      },
    })
  )
  return () => live
}

function installDriver() {
  const [snapshot, setSnapshot] = createSignal<LiveClientSnapshot>({
    route: "/",
    surface: "chats",
    activeAgentId: "main",
    activeThreadId: null,
  })
  let finishSubmit!: (receipt: ComposeSubmitReceipt) => void
  const driver = {
    snapshot,
    navigate: vi.fn(async () => {
      setSnapshot({
        route: "/settings/groups",
        surface: "ai.groups",
        activeAgentId: "main",
        activeThreadId: null,
      })
      return true
    }),
    history: vi.fn(async () => "Chats"),
    resolveAgent: vi.fn(() => ({
      agentId: "main",
      name: "Main Ditto",
      main: true,
    })),
    refreshAgents: vi.fn(async () => {}),
    openAgent: vi.fn(async () => true),
    focusAgent: vi.fn(async () => ({ ok: true })),
    watchReply: vi.fn(() => ({
      wait: async () => ({ text: "It is done.", status: "completed" as const }),
      cancel: () => {},
    })),
    submit: vi.fn<LiveActionDriver["submit"]>(
      () =>
        new Promise<ComposeSubmitReceipt>((resolve) => {
          finishSubmit = resolve
        })
    ),
  } satisfies LiveActionDriver
  unregister = registerLiveActionDriver(driver)
  return {
    driver,
    setSnapshot,
    finishSubmit: (receipt: ComposeSubmitReceipt) => finishSubmit(receipt),
  }
}

beforeEach(() => {
  mocks.threadId.mockReturnValue("thread-42")
  history.replaceState({}, "", "/")
  sockets = []
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    value: MockWebSocket,
  })
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  })
})

afterEach(() => {
  cleanup()
  flush()
  unregister?.()
  unregister = undefined
  vi.useRealTimers()
})

describe("LiveModeProvider client actions", () => {
  it("sends client_context after session_started and on later changes", async () => {
    vi.useFakeTimers()
    const { setSnapshot } = installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    // Nothing goes out before the session exists.
    socket.readyState = MockWebSocket.OPEN
    setSnapshot({
      route: "/friends",
      surface: "friends",
      activeAgentId: null,
      activeThreadId: null,
    })

    await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS)
    flush()

    flush()
    expect(sent(socket, "client_context")).toHaveLength(0)

    start(socket)

    flush()
    expect(sent(socket, "client_context")).toEqual([
      expect.objectContaining({ route: "/friends", surface: "friends" }),
    ])
    setSnapshot({
      route: "/chat/t-1",
      surface: "chat",
      activeAgentId: "agent-1",
      activeThreadId: "t-1",
    })

    await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS)
    flush()

    flush()
    expect(sent(socket, "client_context").at(-1)).toMatchObject({
      activeAgentId: "agent-1",
      activeThreadId: "t-1",
    })
  })

  it("answers a client_action on the socket that delivered it", async () => {
    const { driver } = installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)

    receive(socket, {
      type: "client_action",
      id: "a-1",
      action: { kind: "navigate", destination: "ai.groups" },
    })
    flush()

    await vi.waitFor(() =>
      expect(sent(socket, "client_action_result")).toEqual([
        {
          type: "client_action_result",
          id: "a-1",
          ok: true,
          summary: "Opened Spaces & sharing.",
          error: null,
          reply: null,
        },
      ])
    )

    flush()
    expect(driver.navigate).toHaveBeenCalledOnce()

    flush()
    expect(live().isActive()).toBe(true)
  })

  it("set_live_view drives the orb/expanded view without ending the call", async () => {
    installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)

    flush()
    expect(live().liveView()).toBe("orb")

    receive(socket, {
      type: "client_action",
      id: "v-1",
      action: { kind: "set_live_view", view: "expanded" },
    })
    flush()

    await vi.waitFor(() =>
      expect(sent(socket, "client_action_result")).toEqual([
        expect.objectContaining({ id: "v-1", ok: true, error: null }),
      ])
    )

    flush()
    expect(live().liveView()).toBe("expanded")

    receive(socket, {
      type: "client_action",
      id: "v-2",
      action: { kind: "set_live_view", view: "orb" },
    })
    flush()

    await vi.waitFor(() => expect(live().liveView()).toBe("orb"))

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(sockets).toHaveLength(1)
  })

  it("answers a re-delivered running prompt on the new socket without re-sending it", async () => {
    vi.useFakeTimers()
    const { driver, finishSubmit } = installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const first = sockets[0]
    start(first)
    const prompt = {
      type: "client_action",
      id: "p-1",
      action: { kind: "prompt_agent", agentId: null, text: "Ship it" },
    }

    receive(first, prompt)
    flush()

    await vi.advanceTimersByTimeAsync(0)
    flush()

    flush()
    expect(driver.submit).toHaveBeenCalledOnce()

    // The socket drops mid-prompt; the server times the action out.
    first.readyState = MockWebSocket.CLOSED
    first.onclose?.({ code: 1006 } as CloseEvent)
    flush()

    await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
    flush()

    const resumed = sockets[1]
    start(resumed, true)
    // A server that re-sends the same action id must not send the message twice.

    receive(resumed, prompt)
    flush()

    finishSubmit({ status: "queued", turnID: "turn-1" })

    await vi.advanceTimersByTimeAsync(0)
    flush()

    flush()
    expect(driver.submit).toHaveBeenCalledOnce()
    // The dead socket gets nothing; the socket that re-delivered the id gets
    // the one result, preceded by the post-action context.

    flush()
    expect(sent(first, "client_action_result")).toHaveLength(0)

    flush()
    expect(sent(resumed, "client_action_result")).toEqual([
      expect.objectContaining({ id: "p-1", ok: true, reply: "It is done." }),
    ])

    flush()
    expect(sent(resumed, "client_context")).toHaveLength(2)
    // Once finished, a repeat of the id is answered from the ledger.

    receive(resumed, prompt)
    flush()

    flush()
    expect(sent(resumed, "client_action_result")).toHaveLength(2)

    flush()
    expect(driver.submit).toHaveBeenCalledOnce()
  })

  it("keeps the session through Back, Forward and agent switches", async () => {
    vi.useFakeTimers()
    installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)
    const routes = ["/chat/cursor", "/chat/codex", "/settings/voice"]
    for (const route of routes) {
      history.pushState({}, "", route)
      mocks.threadId.mockReturnValue(route)
    }
    for (const step of ["back", "back", "forward", "back"] as const) {
      if (step === "back") history.back()
      else history.forward()
      window.dispatchEvent(new PopStateEvent("popstate"))

      await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS)
      flush()
    }

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(socket.close).not.toHaveBeenCalled()

    flush()
    expect(sockets).toHaveLength(1)

    flush()
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
  })

  it("resends client_context after popstate even when nothing else changed", async () => {
    vi.useFakeTimers()
    installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)

    flush()
    expect(sent(socket, "client_context")).toHaveLength(1)
    window.dispatchEvent(new PopStateEvent("popstate"))
    window.dispatchEvent(new PopStateEvent("popstate"))

    await vi.advanceTimersByTimeAsync(CLIENT_CONTEXT_DEBOUNCE_MS - 1)
    flush()

    flush()
    expect(sent(socket, "client_context")).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1)
    flush()

    flush()
    expect(sent(socket, "client_context")).toHaveLength(2)
  })

  it("sends the post-action client_context on the socket just before the result", async () => {
    installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)
    socket.send.mockClear()

    receive(socket, {
      type: "client_action",
      id: "a-2",
      action: { kind: "navigate", destination: "ai.groups" },
    })
    flush()

    await vi.waitFor(() =>
      expect(sent(socket, "client_action_result")).toHaveLength(1)
    )
    const frames = socket.send.mock.calls.map(
      ([raw]) => JSON.parse(raw as string) as Record<string, unknown>
    )

    flush()
    expect(frames.map((frame) => frame.type)).toEqual([
      "client_context",
      "client_action_result",
    ])

    flush()
    expect(frames[0]).toMatchObject({
      route: "/settings/groups",
      surface: "ai.groups",
    })
  })

  it("asks before the document unloads during a call, and only then", async () => {
    installDriver()
    const live = renderProvider()
    const unload = () => {
      const event = new Event("beforeunload", { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }

    flush()
    expect(unload()).toBe(false)
    await live().startLiveMode()

    start(sockets[0])

    flush()
    expect(unload()).toBe(true)

    live().stopLiveMode()
    flush()

    flush()
    expect(live().isActive()).toBe(false)

    flush()
    expect(unload()).toBe(false)
  })

  it("cancels a pending voice prompt when Live Mode is stopped", async () => {
    const { driver } = installDriver()
    let submitSignal: AbortSignal | undefined
    driver.submit.mockImplementation((_text, _thread, signal) => {
      submitSignal = signal
      return new Promise<ComposeSubmitReceipt>(() => {})
    })
    const live = renderProvider()
    await live().startLiveMode()

    start(sockets[0])

    receive(sockets[0], {
      type: "client_action",
      id: "p-stop",
      action: { kind: "prompt_agent", agentId: null, text: "never send" },
    })
    flush()

    await vi.waitFor(() => expect(submitSignal).toBeDefined())

    flush()
    expect(submitSignal!.aborted).toBe(false)

    live().stopLiveMode()
    flush()

    flush()
    expect(submitSignal!.aborted).toBe(true)
  })
})
