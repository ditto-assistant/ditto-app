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
  consent: vi.fn(async () => true),
  getToken: vi.fn(async () => "test-token"),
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

// What useAuth publishes, and who Firebase says is signed in: the second moves
// first.
const [user, setUser] = createSignal<{ uid: string } | null>({ uid: "user-1" })
const [principal, setPrincipal] = createSignal("user-1")
const account = { version: 0 }
function signInAs(uid: string) {
  setPrincipal(uid)
  setUser(uid ? { uid } : null)
  flush()
}

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => user(),
    isCurrentPrincipal: () => (user()?.uid ?? "") === principal(),
    accountScopedStateVersion: () => account.version,
    getToken: () => mocks.getToken(),
  }),
}))
vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({ ensureAIDataConsent: () => mocks.consent() }),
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
  signInAs("user-1")
  mocks.audio.stopCapture.mockClear()
  mocks.camera.stopCamera.mockClear()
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

  it("rejects a fullscreen request while keeping the call connected", async () => {
    installDriver()
    const live = renderProvider()
    await live().startLiveMode()

    const socket = sockets[0]
    start(socket)
    receive(socket, {
      type: "client_action",
      id: "v-1",
      action: { kind: "set_live_view", view: "expanded" },
    })
    flush()

    await vi.waitFor(() =>
      expect(sent(socket, "client_action_result")).toEqual([
        expect.objectContaining({ id: "v-1", ok: false, error: "unsupported" }),
      ])
    )
    expect(live().isActive()).toBe(true)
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

describe("LiveModeProvider account changes", () => {
  const approval = {
    type: "user_approval_request",
    id: "ap-1",
    name: "send_email",
    args: {},
  }

  async function startCall() {
    const live = renderProvider()
    await live().startLiveMode()
    flush()
    start(sockets[0])
    receive(sockets[0], {
      type: "transcript",
      role: "user",
      text: "a private plan",
    })
    return live
  }

  it.each([
    ["signing out", ""],
    ["switching accounts", "user-2"],
  ])("%s ends the call and keeps nothing of it", async (_name, uid) => {
    vi.useFakeTimers()
    const live = await startCall()
    const socket = sockets[0]
    expect(live().isActive()).toBe(true)
    expect(JSON.stringify(live().transcripts())).toContain("a private plan")

    signInAs(uid)

    expect(live().isActive()).toBe(false)
    expect(live().transcripts()).toEqual([])
    expect(live().meetingSummary()).toBe("")
    expect(live().isSummarizing()).toBe(false)
    expect(live().callThreadId()).toBeUndefined()
    expect(sent(socket, "stop_session")).toHaveLength(1)
    expect(socket.close).toHaveBeenCalledOnce()
    expect(mocks.audio.stopCapture).toHaveBeenCalled()
    expect(mocks.camera.stopCamera).toHaveBeenCalled()
    // No reconnect follows.
    await vi.advanceTimersByTimeAsync(60_000)
    flush()
    expect(sockets).toHaveLength(1)
  })

  it.each([true, false])(
    "ends a call that was being taken up again (socket opens: %s)",
    async (opens) => {
      vi.useFakeTimers()
      const live = await startCall()
      sockets[0].readyState = MockWebSocket.CLOSED
      sockets[0].onclose?.({ code: 1006 } as CloseEvent)
      flush()
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()
      const again = sockets[1]
      expect(again.readyState).toBe(MockWebSocket.CONNECTING)

      signInAs("")
      expect(live().isActive()).toBe(false)
      expect(again.close).not.toHaveBeenCalled()

      if (opens) {
        again.readyState = MockWebSocket.OPEN
        again.onopen?.()
      } else await vi.advanceTimersByTimeAsync(60_000)
      expect(again.send.mock.calls.map(([raw]) => raw)).toEqual(
        opens ? ['{"type":"stop_session"}'] : []
      )
      expect(again.close).toHaveBeenCalledOnce()
      expect(sockets).toHaveLength(2)
    }
  )

  it("drops what an ended call left behind", async () => {
    const live = await startCall()
    live().stopLiveMode()
    flush()
    expect(live().transcripts()).not.toEqual([])
    expect(sockets[0].close).not.toHaveBeenCalled()

    signInAs("")

    expect(live().transcripts()).toEqual([])
    expect(live().isSummarizing()).toBe(false)
    expect(sockets[0].close).toHaveBeenCalledOnce()
  })

  it("keeps the call when the same account is published again", async () => {
    const live = await startCall()
    account.version += 1
    signInAs("user-1")

    expect(live().isActive()).toBe(true)
    expect(live().transcripts()).not.toEqual([])
    expect(sockets[0].close).not.toHaveBeenCalled()
  })

  it.each(["consent", "getToken"] as const)(
    "drops a start whose account changes during %s",
    async (step) => {
      let answer!: () => void
      mocks[step].mockImplementationOnce(
        () =>
          new Promise<never>((resolve) => {
            answer = () =>
              (resolve as (value: unknown) => void)(
                step === "consent" ? true : "test-token"
              )
          })
      )
      mocks.audio.startCapture.mockClear()
      const live = renderProvider()
      const starting = live().startLiveMode()
      await vi.waitFor(() => expect(answer).toBeDefined())

      signInAs("user-2")
      answer()
      await starting
      flush()

      expect(live().isActive()).toBe(false)
      expect(mocks.audio.startCapture).not.toHaveBeenCalled()
      expect(sockets).toHaveLength(0)

      // The new account can still call.
      await live().startLiveMode()
      expect(sockets).toHaveLength(1)
    }
  )

  it("passes nothing either way once Firebase has moved to another account", async () => {
    const { driver } = installDriver()
    const live = await startCall()
    const socket = sockets[0]
    receive(socket, approval)
    expect(live().pendingApproval()?.id).toBe("ap-1")
    socket.send.mockClear()

    // The app still shows user-1, as while a text composition finishes.
    setPrincipal("user-2")
    flush()
    receive(socket, {
      type: "client_action",
      id: "a-1",
      action: { kind: "navigate", destination: "ai.groups" },
    })
    live().respondToApproval(true)
    live().sendText("hello")
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(driver.navigate).not.toHaveBeenCalled()
    expect(sent(socket, "client_action_result")).toEqual([])
    expect(sent(socket, "user_approval_response")).toEqual([])
    expect(sent(socket, "text")).toEqual([])
  })
})
