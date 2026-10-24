import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createComponent } from "solid-js/web"
import { toast } from "@/lib/toast"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CameraCaptureError } from "@/lib/cameraErrors"
import {
  LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS,
  LIVE_MODE_MAX_RECONNECT_DELAY_MS,
  LIVE_MODE_MIN_RECONNECT_DELAY_MS,
  type LiveClientMessage,
  LiveModeProvider,
  liveModeReconnectDelayMs,
  MAX_PENDING_CLIENT_MESSAGES,
  MIN_SUMMARIZABLE_LIVE_SESSION_MS,
  MIN_SUMMARIZABLE_TRANSCRIPT_CHARS,
  queuePendingLiveClientMessage,
  shouldPollForLiveSessionSummary,
  useLiveMode,
} from "./LiveModeContext"

const mocks = vi.hoisted(() => ({
  getToken: vi.fn(),
  activeGraph: vi.fn(() => ({
    ready: true,
    canWrite: true,
    status: "main",
    kgID: "",
    label: "Personal",
  })),
  activeThreadId: vi.fn(),
  audio: {
    startCapture: vi.fn(),
    stopCapture: vi.fn(),
    playPCM: vi.fn(),
    flushPlayback: vi.fn(),
    amplitude: () => 0,
    playbackAmplitude: () => 0,
    isPlaying: vi.fn(() => false),
    isMuted: vi.fn(() => false),
    toggleMute: vi.fn(),
  },
  camera: {
    cameraOn: vi.fn(() => false),
    cameraBusy: vi.fn(() => false),
    cameras: vi.fn(() => []),
    selectedCameraId: vi.fn(() => ""),
    startCamera: vi.fn(async (_opts: unknown) => {}),
    stopCamera: vi.fn(),
    selectCamera: vi.fn(async (_deviceId: string) => {}),
    flipCamera: vi.fn(async () => {}),
    getVideoElement: vi.fn(() => null),
  },
  playbackHandlers: undefined as
    | {
        onPlaybackStart?: () => void
        onPlaybackEnd?: () => void
      }
    | undefined,
  userQuery: {
    data: undefined as
      | { subscriptionStatus?: "free" | "active" | "canceled" }
      | undefined,
    isLoading: false,
    isPending: false,
  },
  ensureAIDataConsent: vi.fn(async () => true),
  track: vi.fn(),
  isNative: false,
  openNativeAppSettings: vi.fn(async () => true),
}))

vi.mock("@/lib/toast", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  },
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    getToken: mocks.getToken,
  }),
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    ensureAIDataConsent: mocks.ensureAIDataConsent,
  }),
}))

vi.mock("@/hooks/useLiveModeAudio", () => ({
  useLiveModeAudio: (handlers?: typeof mocks.playbackHandlers) => {
    mocks.playbackHandlers = handlers
    return mocks.audio
  },
}))

vi.mock("@/hooks/useLiveModeCamera", () => ({
  useLiveModeCamera: () => mocks.camera,
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: mocks.activeThreadId,
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => mocks.activeGraph,
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
}))

vi.mock("@/lib/nativeAppSettings", () => ({
  openNativeAppSettings: mocks.openNativeAppSettings,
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
    webSockets.push(this)
  }
}

let webSockets: MockWebSocket[] = []
let queryClient: QueryClient

function renderLiveModeProvider(): () => ReturnType<typeof useLiveMode> {
  let liveMode!: ReturnType<typeof useLiveMode>

  const Harness = () => {
    liveMode = useLiveMode()
    return null
  }

  render(() =>
    createComponent(QueryClientProvider, {
      client: queryClient,
      get children() {
        return createComponent(LiveModeProvider, {
          get children() {
            return createComponent(Harness, {})
          },
        })
      },
    })
  )

  return () => liveMode
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function mockWakeLock() {
  const listeners: Array<() => void> = []
  return {
    releaseEvent: () => listeners.forEach((listener) => listener()),
    release: vi.fn(async () => {
      listeners.forEach((listener) => listener())
    }),
    addEventListener: vi.fn((_type: string, listener: () => void) =>
      listeners.push(listener)
    ),
  }
}

beforeEach(() => {
  mocks.activeGraph.mockReturnValue({
    ready: true,
    canWrite: true,
    status: "main",
    kgID: "",
    label: "Personal",
  })
  Reflect.deleteProperty(navigator, "wakeLock")
  queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  webSockets = []
  Object.defineProperty(globalThis, "WebSocket", {
    configurable: true,
    value: MockWebSocket,
  })
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: true,
  })

  Object.values(mocks.camera).forEach((mock) => mock.mockClear())
  mocks.camera.cameraOn.mockReturnValue(false)
  mocks.camera.cameraBusy.mockReturnValue(false)
  mocks.camera.startCamera.mockResolvedValue(undefined)
  mocks.camera.selectCamera.mockResolvedValue(undefined)
  mocks.camera.flipCamera.mockResolvedValue(undefined)
  mocks.getToken.mockReset()
  mocks.getToken.mockResolvedValue("test-token")
  mocks.activeThreadId.mockReset()
  mocks.activeThreadId.mockReturnValue("thread-42")
  mocks.audio.startCapture.mockReset()
  mocks.audio.startCapture.mockResolvedValue("client_vad")
  mocks.audio.stopCapture.mockReset()
  mocks.audio.playPCM.mockReset()
  mocks.audio.playPCM.mockImplementation(() => {
    mocks.audio.isPlaying.mockReturnValue(true)
    mocks.playbackHandlers?.onPlaybackStart?.()
  })
  mocks.audio.flushPlayback.mockReset()
  mocks.audio.isPlaying.mockReset()
  mocks.audio.isPlaying.mockReturnValue(false)
  mocks.audio.isMuted.mockReset()
  mocks.audio.isMuted.mockReturnValue(false)
  mocks.audio.toggleMute.mockReset()
  mocks.playbackHandlers = undefined
  mocks.userQuery.data = undefined
  mocks.userQuery.isLoading = false
  mocks.userQuery.isPending = false
  mocks.ensureAIDataConsent.mockReset()
  mocks.ensureAIDataConsent.mockResolvedValue(true)
  mocks.track.mockReset()
  mocks.isNative = false
  mocks.openNativeAppSettings.mockReset()
  mocks.openNativeAppSettings.mockResolvedValue(true)
  Object.values(toast).forEach((method) => vi.mocked(method).mockClear())
})

afterEach(() => {
  cleanup()
  queryClient.clear()
})

describe("live startup cancellation", () => {
  it.each(["consent", "token"])(
    "does not start audio after End during pending %s",
    async (stage) => {
      const consent = deferred<boolean>()
      const token = deferred<string>()
      if (stage === "consent")
        mocks.ensureAIDataConsent.mockReturnValueOnce(consent.promise)
      else mocks.getToken.mockReturnValueOnce(token.promise)
      const live = renderLiveModeProvider()
      const first = live().startLiveMode()
      await vi.waitFor(() =>
        expect(
          stage === "consent" ? mocks.ensureAIDataConsent : mocks.getToken
        ).toHaveBeenCalledOnce()
      )
      live().stopLiveMode()
      consent.resolve(true)
      token.resolve("old-token")
      await first
      expect(mocks.audio.startCapture).not.toHaveBeenCalled()
      expect(webSockets).toHaveLength(0)
      expect(live().isActive()).toBe(false)
      await live().startLiveMode()
      expect(webSockets).toHaveLength(1)
    }
  )

  it.each(["End", "unmount"])(
    "releases a late initial wake lock after %s",
    async (action) => {
      const pending = deferred<ReturnType<typeof mockWakeLock>>()
      Object.defineProperty(navigator, "wakeLock", {
        configurable: true,
        value: { request: vi.fn(() => pending.promise) },
      })
      const live = renderLiveModeProvider()
      const start = live().startLiveMode()
      await vi.waitFor(() =>
        expect(navigator.wakeLock.request).toHaveBeenCalledOnce()
      )
      if (action === "End") live().stopLiveMode()
      else cleanup()
      const lock = mockWakeLock()
      pending.resolve(lock)
      await start
      expect(lock.release).toHaveBeenCalledOnce()
      expect(mocks.audio.startCapture).not.toHaveBeenCalled()
      expect(webSockets).toHaveLength(0)
    }
  )

  it("allows a mode switch while permission is pending, ignoring old callbacks/failure", async () => {
    const pending = deferred<"client_vad">()
    mocks.audio.startCapture.mockReturnValueOnce(pending.promise)
    const live = renderLiveModeProvider()
    const first = live().startLiveMode()
    await vi.waitFor(() =>
      expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
    )
    const oldHandlers = mocks.audio.startCapture.mock.calls[0][0]
    live().stopLiveMode()
    await live().startMeetingMode()
    expect(live().mode()).toBe("meeting")
    expect(webSockets).toHaveLength(1)
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.send.mockClear()
    oldHandlers.onAudioChunk("stale")
    oldHandlers.onActivityStart()
    oldHandlers.onActivityEnd()
    expect(socket.send).not.toHaveBeenCalled()
    const stops = mocks.audio.stopCapture.mock.calls.length
    pending.reject(new DOMException("late denied", "NotAllowedError"))
    await first
    expect(live().isActive()).toBe(true)
    expect(live().mode()).toBe("meeting")
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)
    expect(toast.error).not.toHaveBeenCalled()
    expect(socket.close).not.toHaveBeenCalled()
  })

  it("does not reopen a socket or reinstall listeners after unmount during audio startup", async () => {
    const pending = deferred<"client_vad">()
    mocks.audio.startCapture.mockReturnValueOnce(pending.promise)
    const live = renderLiveModeProvider()
    const start = live().startLiveMode()
    await vi.waitFor(() =>
      expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
    )
    const listener = vi.spyOn(window, "addEventListener")
    cleanup()
    pending.resolve("client_vad")
    await start
    expect(webSockets).toHaveLength(0)
    expect(listener).not.toHaveBeenCalledWith("online", expect.any(Function))
    await live().startLiveMode()
    expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
    listener.mockRestore()
  })

  it("keeps a new wake lock when an older request or release finishes late", async () => {
    const pending = deferred<ReturnType<typeof mockWakeLock>>()
    const oldLock = mockWakeLock()
    const newLock = mockWakeLock()
    const request = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(newLock)
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    })
    const live = renderLiveModeProvider()
    const first = live().startLiveMode()
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
    live().stopLiveMode()
    await live().startLiveMode()
    pending.resolve(oldLock)
    await first
    expect(oldLock.release).toHaveBeenCalledOnce()
    expect(live().isActive()).toBe(true)
    live().stopLiveMode()
    expect(newLock.release).toHaveBeenCalledOnce()
  })

  it("ignores an old lock release event after a newer lock is installed", async () => {
    const oldLock = mockWakeLock()
    oldLock.release.mockImplementation(async () => {})
    const newLock = mockWakeLock()
    const request = vi
      .fn()
      .mockResolvedValueOnce(oldLock)
      .mockResolvedValueOnce(newLock)
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    })
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    live().stopLiveMode()
    await live().startLiveMode()
    oldLock.releaseEvent()
    live().stopLiveMode()
    expect(newLock.release).toHaveBeenCalledOnce()
  })

  it("releases a pending visibility wake lock after End without duplicate acquisition", async () => {
    const firstLock = mockWakeLock()
    const pending = deferred<ReturnType<typeof mockWakeLock>>()
    const request = vi
      .fn()
      .mockResolvedValueOnce(firstLock)
      .mockReturnValueOnce(pending.promise)
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    })
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    })
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    await firstLock.release()
    document.dispatchEvent(new Event("visibilitychange"))
    document.dispatchEvent(new Event("visibilitychange"))
    expect(request).toHaveBeenCalledTimes(2)
    live().stopLiveMode()
    const lateLock = mockWakeLock()
    pending.resolve(lateLock)
    await vi.waitFor(() => expect(lateLock.release).toHaveBeenCalledOnce())
    expect(live().isActive()).toBe(false)
  })
})

describe("shouldPollForLiveSessionSummary", () => {
  it("does not poll when the live session has no transcript text", () => {
    expect(
      shouldPollForLiveSessionSummary([], MIN_SUMMARIZABLE_LIVE_SESSION_MS)
    ).toBe(false)

    expect(
      shouldPollForLiveSessionSummary(
        [{ role: "user", text: "   ", timestamp: 1 }],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS
      )
    ).toBe(false)
  })

  it("does not poll for a too-short live session", () => {
    expect(
      shouldPollForLiveSessionSummary(
        [
          {
            role: "user",
            text: "This is enough transcript text.",
            timestamp: 1,
          },
        ],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS - 1
      )
    ).toBe(false)
  })

  it("polls when the live session has enough duration and transcript text", () => {
    expect(
      shouldPollForLiveSessionSummary(
        [
          {
            role: "user",
            text: "hello".padEnd(MIN_SUMMARIZABLE_TRANSCRIPT_CHARS, "!"),
            timestamp: 1,
          },
        ],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS
      )
    ).toBe(true)
  })
})

describe("queuePendingLiveClientMessage", () => {
  it("bounds queued websocket messages and drops stale audio first", () => {
    const pendingMessages: LiveClientMessage[] = [{ type: "activity_start" }]

    for (let i = 0; i < MAX_PENDING_CLIENT_MESSAGES; i++) {
      queuePendingLiveClientMessage(pendingMessages, {
        type: "audio",
        data: String(i),
      })
    }

    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)
    expect(pendingMessages[0]).toEqual({ type: "activity_start" })

    const audioMessages = pendingMessages.filter(
      (message): message is Extract<LiveClientMessage, { type: "audio" }> =>
        message.type === "audio"
    )
    expect(audioMessages[0]?.data).toBe("1")
    expect(audioMessages.at(-1)?.data).toBe(
      String(MAX_PENDING_CLIENT_MESSAGES - 1)
    )
  })

  it("drops the oldest queued message when no audio can be evicted", () => {
    const pendingMessages: LiveClientMessage[] = Array.from(
      { length: MAX_PENDING_CLIENT_MESSAGES },
      (_, index) =>
        index % 2 === 0
          ? { type: "activity_start" as const }
          : { type: "activity_end" as const }
    )

    queuePendingLiveClientMessage(pendingMessages, { type: "activity_end" })

    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)
    expect(pendingMessages.at(-1)).toEqual({ type: "activity_end" })
  })
})

describe("liveModeReconnectDelayMs", () => {
  it("starts quickly and caps exponential backoff with bounded jitter", () => {
    expect(liveModeReconnectDelayMs(0, () => 0)).toBe(
      LIVE_MODE_MIN_RECONNECT_DELAY_MS
    )
    expect(liveModeReconnectDelayMs(1, () => 0)).toBe(250)
    expect(liveModeReconnectDelayMs(1, () => 1)).toBe(500)
    expect(liveModeReconnectDelayMs(50, () => 1)).toBe(
      LIVE_MODE_MAX_RECONNECT_DELAY_MS
    )
  })
})

describe("LiveModeProvider websocket setup", () => {
  function openSocket(index = 0, resumed = false): MockWebSocket {
    const socket = webSockets[index]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    receiveMessage(socket, {
      type: "session_started",
      sessionId: "live-session-1",
      resumeToken: `resume-token-${index + 1}`,
      resumed,
    })
    return socket
  }

  function receiveMessage(
    socket: MockWebSocket,
    data: Record<string, unknown>
  ): void {
    socket.onmessage?.({
      data: JSON.stringify(data),
    } as MessageEvent)
  }

  function closeSocket(socket: MockWebSocket, code: number): void {
    socket.readyState = MockWebSocket.CLOSED
    socket.onclose?.({ code } as CloseEvent)
  }

  const callNoticeID = "11111111-2222-4333-8444-555555555555"
  function callNotice(socket: MockWebSocket, id = callNoticeID) {
    receiveMessage(socket, {
      type: "call_control_notice",
      id,
      code: "end_call_denied",
      status: "active",
      message: "<img src=x onerror=alert(1)> PRIVATE PROVIDER TEXT",
    })
  }

  it("shows a denied-end notice without changing playback, capture, recovery, approvals or resending input", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, { type: "audio", data: "existing-playback" })
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "existing-approval",
      name: "file_feedback_for_team",
      args: {},
    })
    const approval = live().pendingApproval()
    const state = live().state()
    const flushes = mocks.audio.flushPlayback.mock.calls.length
    const stops = mocks.audio.stopCapture.mock.calls.length
    socket.send.mockClear()
    callNotice(socket)
    expect(live().callControlNotice()).toBe(true)
    expect(live().state()).toBe(state)
    expect(live().isActive()).toBe(true)
    expect(live().pendingApproval()).toBe(approval)
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().recoveryNeedsUnmute()).toBe(false)
    expect(mocks.audio.flushPlayback).toHaveBeenCalledTimes(flushes)
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()
    expect(socket.send).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(live().transcripts()).toEqual([])
  })

  it.each([
    { code: "empty_reply" },
    { status: "ended" },
    { id: "" },
    { id: "   " },
    { id: undefined },
    { id: 1 },
    { id: "not-a-server-uuid" },
    { id: "a".repeat(10_000) },
  ])("ignores unsupported call-control notice fields %j", async (invalid) => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "call_control_notice",
      id: callNoticeID,
      code: "end_call_denied",
      status: "active",
      ...invalid,
    })
    expect(live().callControlNotice()).toBe(false)
    expect(live().state()).toBe("listening")
  })

  it("deduplicates a denied decision even after fresh typed intent clears it", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    callNotice(socket)
    live().sendText("   ")
    expect(live().callControlNotice()).toBe(true)
    live().sendText("A genuinely new question")
    expect(live().callControlNotice()).toBe(false)
    callNotice(socket)
    expect(live().callControlNotice()).toBe(false)
    callNotice(socket, "66666666-7777-4888-8999-000000000000")
    expect(live().callControlNotice()).toBe(true)
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "text", text: "A genuinely new question" })
    )
  })

  it("bounds denial deduplication to the most recent 64 fixed-size server IDs", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const ids = Array.from(
      { length: 100 },
      (_, index) =>
        `${index.toString(16).padStart(8, "0")}-2222-4333-8444-555555555555`
    )
    for (const id of ids) {
      callNotice(socket, id)
      expect(live().callControlNotice()).toBe(true)
      live().sendText("A new question")
    }
    // All retained IDs stay deduplicated after the visible notice clears.
    for (const id of ids.slice(-64)) {
      callNotice(socket, id)
      expect(live().callControlNotice()).toBe(false)
    }
    // The oldest ID has been evicted instead of growing a call-long cache.
    callNotice(socket, ids[0])
    expect(live().callControlNotice()).toBe(true)
  })

  it.each([
    { type: "audio", data: "new-pcm" },
    { type: "transcript", role: "assistant", text: "Late real follow-up" },
  ])(
    "clears denied-end guidance on actual new input/output %j",
    async (output) => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      callNotice(socket)
      receiveMessage(socket, { type: "audio", data: "" })
      receiveMessage(socket, {
        type: "transcript",
        role: "assistant",
        text: "   ",
      })
      expect(live().callControlNotice()).toBe(true)
      receiveMessage(socket, output)
      expect(live().callControlNotice()).toBe(false)
      expect(live().isActive()).toBe(true)
    }
  )

  it("keeps denied-end guidance through ongoing PCM and clears only a new manual speech boundary", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const capture = mocks.audio.startCapture.mock.calls[0][0] as {
      onAudioChunk: (chunk: string) => void
      onActivityStart: () => void
      onActivityEnd: () => void
    }
    capture.onActivityStart()
    callNotice(socket)
    capture.onAudioChunk("old-ongoing-pcm")
    capture.onActivityStart()
    expect(live().callControlNotice()).toBe(true)
    capture.onActivityEnd()
    capture.onActivityStart()
    expect(live().callControlNotice()).toBe(false)
  })

  it("does not let ambient continuous PCM dismiss a denied-end notice", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const capture = mocks.audio.startCapture.mock.calls[0][0] as {
      onAudioChunk: (chunk: string) => void
    }
    callNotice(socket)
    capture.onAudioChunk("continuous-ambient-pcm")
    capture.onAudioChunk("continuous-ambient-pcm-again")
    expect(live().callControlNotice()).toBe(true)
    expect(live().isMuted()).toBe(false)
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "Next question",
    })
    expect(live().callControlNotice()).toBe(true)
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A reply to the next question",
    })
    expect(live().callControlNotice()).toBe(false)
  })

  it("does not let delayed user transcripts dismiss denied-end guidance", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    callNotice(socket)
    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "Earlier speech delivered after the denial",
    })
    expect(live().callControlNotice()).toBe(true)
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A subsequent response",
    })
    expect(live().callControlNotice()).toBe(false)
  })

  it("ignores denied-end events during meeting mode and terminal resume loss", async () => {
    const live = renderLiveModeProvider()
    await live().startMeetingMode()
    callNotice(openSocket())
    expect(live().callControlNotice()).toBe(false)
    live().stopLiveMode()
    await live().startLiveMode()
    const socket = openSocket(1)
    callNotice(socket)
    receiveMessage(socket, { type: "resume_unavailable" })
    expect(live().callControlNotice()).toBe(false)
    callNotice(socket, "66666666-7777-4888-8999-000000000000")
    expect(live().callControlNotice()).toBe(false)
  })

  it("clears denied-end notices on End/new call/unmount and fences both retired socket handlers", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const old = openSocket()
    const staleHandler = old.onmessage!
    callNotice(old)
    live().stopLiveMode()
    expect(live().callControlNotice()).toBe(false)
    await live().startLiveMode()
    const current = openSocket(1)
    expect(live().callControlNotice()).toBe(false)
    const event = {
      type: "call_control_notice",
      id: callNoticeID,
      code: "end_call_denied",
      status: "active",
    }
    receiveMessage(old, event)
    staleHandler({ data: JSON.stringify(event) } as MessageEvent)
    expect(live().callControlNotice()).toBe(false)
    callNotice(current)
    expect(live().callControlNotice()).toBe(true)
    cleanup()
    expect(live().callControlNotice()).toBe(false)
    expect(current.close).toHaveBeenCalledOnce()
  })

  it("records known transcript fallback once without interrupting audio or displaying server text", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const fallback = {
      type: "context_fallback",
      status: "native_context",
      message: "<script>private provider reason</script>",
      reason: "private diagnostic",
    }
    receiveMessage(socket, fallback)
    receiveMessage(socket, fallback)
    expect(live().transcriptMayBeIncomplete()).toBe(true)
    expect(live().isActive()).toBe(true)
    expect(live().state()).toBe("listening")
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
    expect(live().transcripts()).toEqual([])
    receiveMessage(socket, { type: "audio", data: "pcm" })
    expect(mocks.audio.playPCM).toHaveBeenCalledWith("pcm")
    expect(live().state()).toBe("speaking")
  })

  it.each([undefined, "managed", "native", 1, {}, null])(
    "ignores unsupported fallback status %j",
    async (status) => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      receiveMessage(socket, {
        type: "context_fallback",
        status,
        message: "unsafe copy",
      })
      expect(live().transcriptMayBeIncomplete()).toBe(false)
      expect(live().state()).toBe("listening")
    }
  )

  it.each([true, false])(
    "keeps transcript fallback across reconnect, including restored state=%s",
    async (restored) => {
      vi.useFakeTimers()
      try {
        const live = renderLiveModeProvider()
        await live().startLiveMode()
        const first = openSocket()
        if (!restored)
          receiveMessage(first, {
            type: "context_fallback",
            status: "native_context",
          })
        closeSocket(first, 1006)
        await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
        const next = webSockets[1]
        next.readyState = MockWebSocket.OPEN
        next.onopen?.()
        receiveMessage(next, {
          type: "session_started",
          resumed: true,
          resumeToken: "next",
          ...(restored ? { contextMode: "native_context" } : {}),
        })
        expect(live().transcriptMayBeIncomplete()).toBe(true)
        expect(live().state()).toBe("listening")
        expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it("clears the notice for End and fresh calls, ignoring retained old socket events", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const first = openSocket()
    const lateMessage = first.onmessage!
    receiveMessage(first, {
      type: "context_fallback",
      status: "native_context",
    })
    live().stopLiveMode()
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    // End waits for acknowledgement through this socket’s isolated handler.
    lateMessage({
      data: JSON.stringify({
        type: "context_fallback",
        status: "native_context",
      }),
    } as MessageEvent)
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    receiveMessage(first, { type: "session_ended" })
    await live().startLiveMode()
    openSocket(1)
    lateMessage({
      data: JSON.stringify({
        type: "context_fallback",
        status: "native_context",
      }),
    } as MessageEvent)
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    expect(live().state()).toBe("listening")
  })

  it("opens a fresh call immediately after End and ignores all retired socket messages", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const previous = openSocket()
    const lateOriginalHandler = previous.onmessage!
    live().stopLiveMode()
    expect(previous.close).not.toHaveBeenCalled()
    await live().startLiveMode()
    expect(webSockets).toHaveLength(2)
    const current = openSocket(1)
    const lateEvents = [
      {
        type: "session_started",
        resumed: true,
        resumeToken: "stale-token",
        contextMode: "native_context",
      },
      { type: "audio", data: "stale-audio" },
      { type: "transcript", role: "assistant", text: "stale transcript" },
      { type: "context_fallback", status: "native_context" },
      { type: "error", message: "balance depleted" },
      {
        type: "user_approval_request",
        id: "stale",
        name: "file_feedback_for_team",
        args: {},
      },
    ]
    for (const event of lateEvents) {
      receiveMessage(previous, event)
      lateOriginalHandler({ data: JSON.stringify(event) } as MessageEvent)
    }
    expect(mocks.audio.playPCM).not.toHaveBeenCalled()
    expect(live().transcripts()).toEqual([])
    expect(live().pendingApproval()).toBeNull()
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    expect(live().state()).toBe("listening")
    expect(toast.error).not.toHaveBeenCalled()
    live().sendText("fresh input")
    expect(current.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "text", text: "fresh input" })
    )
    expect(previous.send).toHaveBeenCalledTimes(1)
    const stops = mocks.audio.stopCapture.mock.calls.length
    receiveMessage(previous, { type: "session_ended" })
    expect(previous.close).toHaveBeenCalledOnce()
    expect(current.close).not.toHaveBeenCalled()
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)
    expect(live().isActive()).toBe(true)
  })

  it("times out retired sockets independently without closing the current call", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      live().stopLiveMode()
      await live().startLiveMode()
      const current = openSocket(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(first.close).toHaveBeenCalledOnce()
      expect(current.close).not.toHaveBeenCalled()
      expect(live().isActive()).toBe(true)
      expect(live().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("closes every pending finalization socket on provider unmount", async () => {
    const live = renderLiveModeProvider()
    for (let index = 0; index < 3; index++) {
      await live().startLiveMode()
      openSocket(index)
      live().stopLiveMode()
    }
    expect(webSockets).toHaveLength(3)
    webSockets.forEach((socket) => expect(socket.close).not.toHaveBeenCalled())
    cleanup()
    webSockets.forEach((socket) => {
      expect(socket.close).toHaveBeenCalledOnce()
      expect(socket.onmessage).toBeNull()
    })
  })

  it("retires a closed ending socket without affecting a newly started call", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const first = openSocket()
    live().stopLiveMode()
    await live().startLiveMode()
    const current = openSocket(1)
    closeSocket(first, 1000)
    expect(first.onmessage).toBeNull()
    expect(live().isActive()).toBe(true)
    expect(live().state()).toBe("listening")
    expect(current.close).not.toHaveBeenCalled()
  })

  it("adds activity_detection query param for client VAD capture", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    expect(webSockets).toHaveLength(1)
    const url = new URL(webSockets[0].url)
    expect(url.searchParams.get("token")).toBe("test-token")
    expect(url.searchParams.get("session_id")).toBe("thread-42")
    expect(url.searchParams.get("activity_detection")).toBe("client_vad")
  })

  it("omits activity_detection query param for continuous capture", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    expect(webSockets).toHaveLength(1)
    const url = new URL(webSockets[0].url)
    expect(url.searchParams.has("activity_detection")).toBe(false)
  })

  it("does not start capture or open a websocket when AI data consent is denied", async () => {
    mocks.ensureAIDataConsent.mockResolvedValue(false)
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    expect(mocks.audio.startCapture).not.toHaveBeenCalled()
    expect(webSockets).toHaveLength(0)
    expect(liveMode().isActive()).toBe(false)
  })

  it("offers native Settings recovery when microphone access is denied", async () => {
    mocks.isNative = true
    mocks.audio.startCapture.mockRejectedValue(
      new DOMException("Denied", "NotAllowedError")
    )
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    expect(webSockets).toHaveLength(0)
    expect(liveMode().isActive()).toBe(false)
    expect(toast.error).toHaveBeenCalledWith(
      "Microphone Permission Needed",
      expect.objectContaining({
        description:
          "Microphone access is disabled for Ditto. Open Settings to grant microphone permission.",
        action: expect.objectContaining({ label: "Open Settings" }),
      })
    )

    const permissionToast = vi
      .mocked(toast.error)
      .mock.calls.find(([title]) => title === "Microphone Permission Needed")
    const options = permissionToast?.[1] as
      | { action?: { onClick?: () => void } }
      | undefined
    options?.action?.onClick?.()
    expect(mocks.openNativeAppSettings).toHaveBeenCalledOnce()
  })

  it("does not change live conversation state when toggling mic mute", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    liveMode().toggleMute()

    expect(mocks.audio.toggleMute).toHaveBeenCalledOnce()
    expect(liveMode().state()).toBe("listening")
  })

  it("plays assistant audio while the mic is muted", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    receiveMessage(socket, { type: "audio", data: "pcm-data" })

    expect(mocks.audio.playPCM).toHaveBeenCalledWith("pcm-data")
    expect(liveMode().state()).toBe("speaking")
  })

  it("starts a passive meeting session with silent rolling notes", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startMeetingMode()
    const socket = openSocket()

    expect(liveMode().mode()).toBe("meeting")
    expect(new URL(socket.url).searchParams.get("mode")).toBe("meeting")

    receiveMessage(socket, { type: "audio", data: "silent-note-audio" })
    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "We will ship the beta on Friday.",
    })
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Is there anything else you want to cover?",
    })
    receiveMessage(socket, {
      type: "meeting_summary",
      text: "Summary\n- The beta ships Friday.",
    })

    expect(mocks.audio.playPCM).not.toHaveBeenCalled()
    expect(liveMode().state()).toBe("listening")
    expect(
      liveMode()
        .transcripts()
        .map((line) => line.text)
    ).toEqual(["We will ship the beta on Friday."])
    expect(liveMode().meetingSummary()).toBe(
      "Summary\n- The beta ships Friday."
    )

    liveMode().stopLiveMode()
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "stop_session" })
    )
    expect(liveMode().isSummarizing()).toBe(true)
    expect(socket.close).not.toHaveBeenCalled()

    receiveMessage(socket, { type: "session_ended" })
    expect(socket.close).toHaveBeenCalledOnce()
  })

  it("keeps the starting thread and graph through navigation and returns a durable save receipt", async () => {
    const live = renderLiveModeProvider()
    mocks.activeThreadId.mockReturnValue("starting-thread")
    mocks.activeGraph.mockReturnValue({
      ready: true,
      canWrite: true,
      status: "resolved",
      kgID: "app_starting_owner",
      label: "Team",
    })
    await live().startMeetingMode()
    const socket = openSocket()
    expect(new URL(socket.url).searchParams.get("kg")).toBe(
      "app_starting_owner"
    )
    expect(new URL(socket.url).searchParams.get("session_id")).toBe(
      "starting-thread"
    )
    mocks.activeThreadId.mockReturnValue("elsewhere")
    mocks.activeGraph.mockReturnValue({
      ready: true,
      canWrite: true,
      status: "main",
      kgID: "",
      label: "Personal",
    })
    live().stopLiveMode()
    expect(live().meetingSave()?.status).toBe("saving")
    receiveMessage(socket, {
      type: "session_ended",
      saveStatus: "saved",
      savedSession: {
        pairId: "meeting-pair",
        threadId: "starting-thread",
        kgId: "app_starting_owner",
        title: "Planning",
      },
    })
    expect(live().meetingSave()).toMatchObject({
      status: "saved",
      pairId: "meeting-pair",
      threadId: "starting-thread",
      kgId: "app_starting_owner",
      title: "Planning",
    })
    expect(live().isSummarizing()).toBe(false)
    live().dismissMeetingSave()
    expect(live().meetingSave()).toBeNull()
  })

  it.each(["failed", "empty"] as const)(
    "shows the backend %s save outcome without a success receipt",
    async (status) => {
      const live = renderLiveModeProvider()
      await live().startMeetingMode()
      const socket = openSocket()
      live().stopLiveMode()
      receiveMessage(socket, { type: "session_ended", saveStatus: status })
      expect(live().meetingSave()?.status).toBe(status)
      expect(live().meetingSave()?.pairId).toBeUndefined()
      expect(live().isSummarizing()).toBe(false)
    }
  )

  it("does not present a receipt for the wrong destination as success", async () => {
    const live = renderLiveModeProvider()
    await live().startMeetingMode()
    const socket = openSocket()
    live().stopLiveMode()
    receiveMessage(socket, {
      type: "session_ended",
      saveStatus: "saved",
      savedSession: {
        pairId: "wrong",
        threadId: "another-thread",
        kgId: "",
        title: "Wrong",
      },
    })
    expect(live().meetingSave()?.status).toBe("unconfirmed")
    expect(live().meetingSave()?.pairId).toBeUndefined()
  })

  it("keeps a disconnected save unconfirmed instead of silently clearing it", async () => {
    const live = renderLiveModeProvider()
    await live().startMeetingMode()
    const socket = openSocket()
    live().stopLiveMode()
    socket.onclose?.(new CloseEvent("close"))
    expect(live().meetingSave()?.status).toBe("unconfirmed")
  })

  it("rejects meeting startup while the selected graph is unresolved", async () => {
    const live = renderLiveModeProvider()
    mocks.activeGraph.mockReturnValue({
      ready: false,
      canWrite: false,
      status: "loading",
      kgID: "",
      label: "Loading",
    })
    await live().startMeetingMode()
    expect(webSockets).toHaveLength(0)
    expect(mocks.audio.startCapture).not.toHaveBeenCalled()
  })

  it("declines approval requests without interrupting a meeting", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startMeetingMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "meeting-tool-1",
      name: "file_feedback_for_team",
      args: {},
    })

    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "user_approval_response",
        id: "meeting-tool-1",
        approved: false,
      })
    )
    expect(liveMode().pendingApproval()).toBeNull()
  })

  const recoveryID = "live-recovery-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-1"
  function recovery(
    socket: MockWebSocket,
    status: "reconnecting" | "input_required",
    id = recoveryID
  ) {
    receiveMessage(socket, {
      type: "provider_recovery",
      id,
      status,
      contextMode: "native_context",
      message: "UNTRUSTED COPY",
    })
  }

  it("stops a lost partial answer and preserves its honest transcript and approval", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "An unfinished answer",
    })
    receiveMessage(socket, { type: "audio", data: "queued" })
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "approval-1",
      name: "file_feedback_for_team",
      args: {},
    })
    expect(live().state()).toBe("speaking")
    recovery(socket, "reconnecting")
    expect(mocks.audio.flushPlayback).toHaveBeenCalledOnce()
    expect(live().state()).toBe("reconnecting")
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().transcripts().at(-1)?.text).toBe("An unfinished answer")
    expect(live().pendingApproval()?.id).toBe("approval-1")
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()
    mocks.playbackHandlers?.onPlaybackStart?.()
    expect(live().state()).toBe("reconnecting")
    recovery(socket, "input_required")
    expect(live().state()).toBe("listening")
    expect(live().recoveryNeedsInput()).toBe(true)
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-1",
      status: "canceled",
    })
    expect(live().pendingApproval()).toBeNull()
    expect(live().approvalResolution()?.status).toBe("canceled")
    recovery(socket, "reconnecting")
    expect(live().state()).toBe("listening")
    expect(toast.info).toHaveBeenCalledOnce()
    expect(toast.info).toHaveBeenCalledWith(
      "Approval canceled",
      expect.objectContaining({ retention: "transient", duration: 6000 })
    )
  })

  it("drops old speech tails until silence and a genuine new speech start after recovery", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
      onActivityStart: () => void
      onActivityEnd: () => void
      onAudioChunk: (s: string) => void
    }
    handlers.onActivityStart()
    handlers.onAudioChunk("old input")
    recovery(socket, "reconnecting")
    recovery(socket, "input_required")
    socket.send.mockClear()
    handlers.onAudioChunk("old tail")
    handlers.onActivityStart()
    handlers.onAudioChunk("still old tail")
    expect(socket.send).not.toHaveBeenCalled()
    expect(live().recoveryNeedsInput()).toBe(true)
    handlers.onActivityEnd()
    handlers.onActivityStart()
    handlers.onAudioChunk("new question")
    handlers.onActivityEnd()
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "new question" },
      { type: "activity_end" },
    ])
    expect(live().recoveryNeedsInput()).toBe(true)
    receiveMessage(socket, { type: "audio", data: "new answer" })
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().state()).toBe("speaking")
  })

  it("does not accept a speech start during recovery or clear notice on stale output", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
      onActivityStart: () => void
      onActivityEnd: () => void
      onAudioChunk: (s: string) => void
    }
    recovery(socket, "reconnecting")
    handlers.onActivityStart()
    handlers.onAudioChunk("recovering input")
    recovery(socket, "input_required")
    socket.send.mockClear()
    handlers.onAudioChunk("tail after ready")
    receiveMessage(socket, { type: "audio", data: "stale answer" })
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "stale answer",
    })
    expect(live().recoveryNeedsInput()).toBe(true)
    expect(mocks.audio.playPCM).not.toHaveBeenCalled()
    expect(live().transcripts()).toEqual([])
    handlers.onActivityEnd()
    handlers.onActivityStart()
    handlers.onAudioChunk("fresh input")
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "fresh input" },
    ])
  })

  it("restores a pending recovery without inventing missing voice transcripts", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      closeSocket(first, 1006)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      const resumed = webSockets[1]
      resumed.readyState = MockWebSocket.OPEN
      receiveMessage(resumed, {
        type: "session_started",
        resumed: true,
        resumeToken: "new-token",
        contextMode: "native_context",
        recoveryId: recoveryID,
        recoveryStatus: "input_required",
      })
      expect(live().recoveryNeedsInput()).toBe(true)
      expect(live().transcriptMayBeIncomplete()).toBe(false)
      live().sendText("A genuine new question")
      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "A new answer",
      })
      expect(live().recoveryNeedsInput()).toBe(false)
      recovery(resumed, "input_required")
      expect(live().recoveryNeedsInput()).toBe(false)
      live().stopLiveMode()
      expect(live().recoveryNeedsInput()).toBe(false)
      await live().startLiveMode()
      openSocket(2)
      recovery(
        resumed,
        "reconnecting",
        "live-recovery-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-2"
      )
      expect(live().state()).toBe("listening")
      expect(live().recoveryNeedsInput()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("mutes continuous capture on loss and sends an explicit fresh-capture gesture before PCM", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    let muted = false
    mocks.audio.isMuted.mockImplementation(() => muted)
    mocks.audio.toggleMute.mockImplementation(() => {
      muted = !muted
    })
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
      onAudioChunk: (s: string) => void
    }
    recovery(socket, "reconnecting")
    expect(muted).toBe(true)
    live().toggleMute()
    expect(muted).toBe(true)
    expect(toast.info).toHaveBeenCalledWith(
      "Reconnecting — you can unmute once the call recovers."
    )
    vi.mocked(toast.info).mockClear()
    handlers.onAudioChunk("old tail")
    recovery(socket, "input_required")
    expect(live().recoveryNeedsUnmute()).toBe(true)
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
    expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
    socket.send.mockClear()
    live().sendText("New typed question")
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A typed reply",
    })
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().recoveryNeedsUnmute()).toBe(true)
    handlers.onAudioChunk("still gated")
    expect(socket.send).toHaveBeenCalledOnce()
    live().toggleMute()
    handlers.onAudioChunk("fresh continuous input")
    expect(muted).toBe(false)
    expect(toast.info).not.toHaveBeenCalled()
    expect(live().recoveryNeedsUnmute()).toBe(false)
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "text", text: "New typed question" },
      { type: "recovery_input_ready", id: recoveryID },
      { type: "audio", data: "fresh continuous input" },
    ])
  })

  it("preserves an already-muted continuous microphone and rejects older recovery IDs", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    mocks.audio.isMuted.mockReturnValue(true)
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    recovery(socket, "reconnecting")
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    const next = recoveryID.replace(/-1$/, "-2")
    recovery(socket, "reconnecting", next)
    recovery(socket, "input_required", recoveryID)
    expect(live().state()).toBe("reconnecting")
    expect(live().recoveryNeedsInput()).toBe(false)
    recovery(socket, "input_required", next)
    live().toggleMute()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "recovery_input_ready", id: next })
    )
  })

  it.each([
    "provider_recovery_incomplete_generation",
    "missing_input_transcription",
  ])("restores cause-specific fallback copy for %s", async (reason) => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "session_started",
      contextMode: "native_context",
      contextReason: reason,
      recoveryId: recoveryID,
      recoveryStatus: "input_required",
    })
    expect(live().transcriptMayBeIncomplete()).toBe(
      reason !== "provider_recovery_incomplete_generation"
    )
    expect(live().recoveryNeedsInput()).toBe(true)
  })

  it("restores a separate continuous audio gate after typed reply without reviving the generic notice", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    let muted = false
    mocks.audio.isMuted.mockImplementation(() => muted)
    mocks.audio.toggleMute.mockImplementation(() => {
      muted = !muted
    })
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "session_started",
      contextMode: "native_context",
      contextReason: "provider_recovery_incomplete_generation",
      audioRecoveryId: recoveryID,
    })
    expect(muted).toBe(true)
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().recoveryNeedsUnmute()).toBe(true)
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    live().toggleMute()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "recovery_input_ready", id: recoveryID })
    )
    expect(live().recoveryNeedsUnmute()).toBe(false)
    live().stopLiveMode()
    await live().startLiveMode()
    openSocket(1)
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().recoveryNeedsUnmute()).toBe(false)
    receiveMessage(socket, {
      type: "session_started",
      audioRecoveryId: recoveryID,
    })
    expect(live().recoveryNeedsUnmute()).toBe(false)
  })

  it("closes only the server-confirmed interrupted approval and preserves outcome uncertainty", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "approval-new",
      name: "file_feedback_for_team",
      args: {},
    })
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-old",
      status: "interrupted",
    })
    expect(live().pendingApproval()?.id).toBe("approval-new")
    expect(live().approvalResolution()).toBeNull()
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-new",
      status: "interrupted",
    })
    expect(live().pendingApproval()).toBeNull()
    expect(live().approvalResolution()?.status).toBe("interrupted")
    expect(toast.warning).toHaveBeenCalledWith(
      "Result not confirmed",
      expect.objectContaining({
        description:
          "The connection changed during the action. We can’t confirm whether feedback was sent.",
        retention: "transient",
        duration: 8000,
      })
    )
  })

  it.each([false, true])(
    "leaves reconnecting when restoring the same continuous recovery (typed notice consumed=%s)",
    async (typed) => {
      vi.useFakeTimers()
      try {
        mocks.audio.startCapture.mockResolvedValue("continuous")
        let muted = false
        mocks.audio.isMuted.mockImplementation(() => muted)
        mocks.audio.toggleMute.mockImplementation(() => {
          muted = !muted
        })
        const live = renderLiveModeProvider()
        await live().startLiveMode()
        const first = openSocket()
        recovery(first, "reconnecting")
        recovery(first, "input_required")
        if (typed) {
          live().sendText("A typed question")
          receiveMessage(first, {
            type: "transcript",
            role: "assistant",
            text: "New reply",
          })
        }
        closeSocket(first, 1006)
        expect(live().state()).toBe("reconnecting")
        await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
        const resumed = webSockets[1]
        resumed.readyState = MockWebSocket.OPEN
        receiveMessage(resumed, {
          type: "session_started",
          resumed: true,
          resumeToken: "resumed-token",
          contextMode: "native_context",
          contextReason: "provider_recovery_incomplete_generation",
          audioRecoveryId: recoveryID,
          ...(typed
            ? {}
            : { recoveryId: recoveryID, recoveryStatus: "input_required" }),
        })
        expect(live().state()).toBe("listening")
        expect(live().cameraAvailable()).toBe(true)
        expect(live().recoveryNeedsInput()).toBe(!typed)
        expect(live().recoveryNeedsUnmute()).toBe(true)
        expect(live().transcriptMayBeIncomplete()).toBe(false)
        live().toggleMute()
        expect(resumed.send).toHaveBeenLastCalledWith(
          JSON.stringify({ type: "recovery_input_ready", id: recoveryID })
        )
        const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
          onAudioChunk: (s: string) => void
        }
        handlers.onAudioChunk("fresh input")
        receiveMessage(resumed, { type: "audio", data: "fresh response" })
        expect(live().state()).toBe("speaking")
        recovery(resumed, "reconnecting")
        expect(live().state()).toBe("speaking")
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it.each([false, true])(
    "does not leak a recovery-forced mute into a fresh call (originally muted=%s)",
    async (originallyMuted) => {
      mocks.audio.startCapture.mockResolvedValue("continuous")
      let muted = originallyMuted
      mocks.audio.isMuted.mockImplementation(() => muted)
      mocks.audio.toggleMute.mockImplementation(() => {
        muted = !muted
      })
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      recovery(socket, "reconnecting")
      expect(muted).toBe(true)
      live().stopLiveMode()
      expect(muted).toBe(originallyMuted)
      expect(live().recoveryNeedsUnmute()).toBe(false)
      await live().startLiveMode()
      openSocket(1)
      expect(muted).toBe(originallyMuted)
      expect(live().recoveryNeedsInput()).toBe(false)
      expect(live().recoveryNeedsUnmute()).toBe(false)
    }
  )

  it("holds explicit new typed input during provider recovery and dispatches it only after ready", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    recovery(socket, "reconnecting")
    socket.send.mockClear()
    live().sendText("An explicit new question during reconnect")
    expect(socket.send).not.toHaveBeenCalled()
    recovery(socket, "input_required")
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "text",
        text: "An explicit new question during reconnect",
      })
    )
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A genuine reply to new input",
    })
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().transcripts().at(-1)?.text).toBe(
      "A genuine reply to new input"
    )
  })

  it("keeps recovery output gated until queued text reaches the new socket", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      recovery(first, "input_required")
      closeSocket(first, 1006)
      live().sendText("A new question queued while disconnected")
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      const resumed = webSockets[1]
      resumed.readyState = MockWebSocket.OPEN
      receiveMessage(resumed, { type: "audio", data: "stale output" })
      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "Stale answer before input dispatch",
      })
      expect(mocks.audio.playPCM).not.toHaveBeenCalled()
      expect(live().transcripts()).toEqual([])
      expect(live().recoveryNeedsInput()).toBe(true)
      receiveMessage(resumed, {
        type: "session_started",
        resumed: true,
        resumeToken: "resumed-token",
        recoveryId: recoveryID,
        recoveryStatus: "input_required",
        audioRecoveryId: recoveryID,
      })
      expect(resumed.send).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          type: "text",
          text: "A new question queued while disconnected",
        })
      )
      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "Fresh answer after dispatch",
      })
      expect(live().recoveryNeedsInput()).toBe(false)
      expect(live().transcripts().at(-1)?.text).toBe(
        "Fresh answer after dispatch"
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("retains the separate manual speech acknowledgment after typed recovery completes", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const capture = mocks.audio.startCapture.mock.calls[0][0] as {
      onActivityStart: () => void
      onActivityEnd: () => void
      onAudioChunk: (chunk: string) => void
    }
    capture.onActivityStart()
    recovery(socket, "reconnecting")
    recovery(socket, "input_required")
    live().sendText("A fresh typed request")
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A fresh typed reply",
    })
    expect(live().recoveryNeedsInput()).toBe(false)
    socket.send.mockClear()
    capture.onAudioChunk("old speech tail")
    capture.onActivityStart()
    expect(socket.send).not.toHaveBeenCalled()
    capture.onActivityEnd()
    capture.onActivityStart()
    capture.onAudioChunk("genuine fresh speech")
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "genuine fresh speech" },
    ])
  })

  it("flushes queued new text when the accepted resume has no remaining recovery gates", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      recovery(first, "reconnecting")
      live().sendText("A new question queued during recovery")
      closeSocket(first, 1006)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      const resumed = webSockets[1]
      resumed.readyState = MockWebSocket.OPEN
      receiveMessage(resumed, {
        type: "session_started",
        resumed: true,
        resumeToken: "resumed-token",
      })
      expect(live().state()).toBe("listening")
      expect(live().recoveryNeedsInput()).toBe(false)
      expect(live().recoveryNeedsUnmute()).toBe(false)
      expect(resumed.send).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          type: "text",
          text: "A new question queued during recovery",
        })
      )
      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "A reply after resume",
      })
      expect(live().transcripts().at(-1)?.text).toBe("A reply after resume")
    } finally {
      vi.useRealTimers()
    }
  })

  it("clears actionable recovery notices on terminal resume loss while retaining transcript and uncertain action outcome", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "An honest partial answer",
    })
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "action-1",
      name: "file_feedback_for_team",
      args: {},
    })
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "action-1",
      status: "interrupted",
    })
    recovery(socket, "reconnecting")
    recovery(socket, "input_required")
    expect(live().recoveryNeedsInput()).toBe(true)
    expect(live().recoveryNeedsUnmute()).toBe(true)
    receiveMessage(socket, { type: "resume_unavailable" })
    expect(live().state()).toBe("resume_unavailable")
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(live().recoveryNeedsUnmute()).toBe(false)
    expect(live().transcripts()[0].text).toBe("An honest partial answer")
    expect(live().approvalResolution()?.status).toBe("interrupted")
    expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()
    expect(mocks.camera.stopCamera).toHaveBeenCalledOnce()
  })

  it("restores the exact manual audio-only boundary and tags only the genuine new start", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
      onActivityStart: () => void
      onActivityEnd: () => void
      onAudioChunk: (s: string) => void
    }
    handlers.onActivityStart()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "activity_start" })
    )
    receiveMessage(socket, {
      type: "session_started",
      contextMode: "native_context",
      contextReason: "provider_recovery_incomplete_generation",
      audioRecoveryId: recoveryID,
    })
    expect(live().recoveryNeedsInput()).toBe(true)
    expect(live().recoveryNeedsUnmute()).toBe(false)
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    socket.send.mockClear()
    handlers.onAudioChunk("pre-restore tail")
    handlers.onActivityStart()
    expect(socket.send).not.toHaveBeenCalled()
    handlers.onActivityEnd()
    handlers.onActivityStart()
    handlers.onAudioChunk("new boundary input")
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "new boundary input" },
    ])
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A reply to the fresh boundary",
    })
    expect(live().recoveryNeedsInput()).toBe(false)
    handlers.onActivityEnd()
    handlers.onActivityStart()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "activity_start" })
    )
  })

  it.each(["client_vad", "continuous"])(
    "does not treat the audio gate as provider readiness during %s restoration",
    async (mode) => {
      mocks.audio.startCapture.mockResolvedValue(mode)
      let muted = false
      mocks.audio.isMuted.mockImplementation(() => muted)
      mocks.audio.toggleMute.mockImplementation(() => {
        muted = !muted
      })
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      receiveMessage(socket, {
        type: "session_started",
        contextMode: "native_context",
        contextReason: "provider_recovery_incomplete_generation",
        recoveryId: recoveryID,
        recoveryStatus: "reconnecting",
        audioRecoveryId: recoveryID,
      })
      expect(live().state()).toBe("reconnecting")
      expect(live().recoveryNeedsInput()).toBe(false)
      expect(live().recoveryNeedsUnmute()).toBe(false)
      expect(live().cameraAvailable()).toBe(false)
      if (mode === "continuous") {
        live().toggleMute()
        expect(muted).toBe(true)
        expect(socket.send).not.toHaveBeenCalled()
      }
      recovery(socket, "input_required")
      expect(live().state()).toBe("listening")
      expect(live().recoveryNeedsInput()).toBe(true)
      expect(live().recoveryNeedsUnmute()).toBe(mode === "continuous")
    }
  )

  it("keeps queued typed input undispatched through browser reattachment until the provider is ready", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      recovery(first, "reconnecting")
      live().sendText("An explicit question while the provider recovers")
      closeSocket(first, 1006)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      const restored = webSockets[1]
      restored.readyState = MockWebSocket.OPEN
      receiveMessage(restored, {
        type: "session_started",
        resumed: true,
        resumeToken: "resumed-token",
        contextMode: "native_context",
        contextReason: "provider_recovery_incomplete_generation",
        recoveryId: recoveryID,
        recoveryStatus: "reconnecting",
        audioRecoveryId: recoveryID,
      })
      expect(live().state()).toBe("reconnecting")
      expect(restored.send).not.toHaveBeenCalled()
      recovery(restored, "input_required")
      expect(restored.send).toHaveBeenCalledExactlyOnceWith(
        JSON.stringify({
          type: "text",
          text: "An explicit question while the provider recovers",
        })
      )
      receiveMessage(restored, {
        type: "transcript",
        role: "assistant",
        text: "New answer after accepted provider",
      })
      expect(live().recoveryNeedsInput()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("ignores unknown recovery states and keeps ordinary healthy sessions silent", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    for (const data of [
      {
        type: "provider_recovery",
        id: recoveryID,
        status: "finished",
        contextMode: "native_context",
      },
      {
        type: "provider_recovery",
        id: "malformed",
        status: "input_required",
        contextMode: "native_context",
      },
      {
        type: "provider_recovery",
        id: recoveryID,
        status: "input_required",
        contextMode: "unknown",
      },
    ])
      receiveMessage(socket, data)
    expect(live().recoveryNeedsInput()).toBe(false)
    expect(mocks.audio.flushPlayback).not.toHaveBeenCalled()
    expect(live().state()).toBe("listening")
  })

  it("reconnects after an unexpected websocket close and flushes queued audio", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()
      const firstSocket = openSocket()

      closeSocket(firstSocket, 1006)

      expect(liveMode().isActive()).toBe(true)
      expect(liveMode().state()).toBe("reconnecting")
      expect(mocks.audio.stopCapture).not.toHaveBeenCalled()

      const captureHandlers = mocks.audio.startCapture.mock.calls[0]?.[0] as {
        onAudioChunk: (base64: string) => void
      }
      captureHandlers.onAudioChunk("queued-audio")

      expect(webSockets).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)

      expect(webSockets).toHaveLength(2)
      const secondSocket = openSocket(1, true)

      const reconnectURL = new URL(secondSocket.url)
      expect(reconnectURL.searchParams.get("resume_token")).toBe(
        "resume-token-1"
      )

      expect(secondSocket.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "audio", data: "queued-audio" })
      )
      expect(liveMode().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps retrying after more than three consecutive failed dials", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()
      closeSocket(openSocket(), 1006)

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
        const socket = webSockets.at(-1)!
        expect(liveMode().isActive()).toBe(true)
        expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
        closeSocket(socket, 1006)
      }

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      openSocket(webSockets.length - 1, true)

      expect(webSockets.length).toBeGreaterThan(4)
      expect(liveMode().state()).toBe("listening")
      expect(liveMode().isActive()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("retries a normal close when no terminal session message was received", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()

      closeSocket(openSocket(), 1000)
      expect(liveMode().state()).toBe("reconnecting")

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      expect(webSockets).toHaveLength(2)
      expect(liveMode().isActive()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not silently replace an established session without a resume token", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()
      const socket = webSockets[0]
      socket.readyState = MockWebSocket.OPEN
      socket.onopen?.()
      receiveMessage(socket, {
        type: "session_started",
        sessionId: "legacy-live-session",
      })

      closeSocket(socket, 1006)

      expect(liveMode().state()).toBe("resume_unavailable")
      expect(liveMode().isActive()).toBe(true)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      expect(webSockets).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it("refreshes auth for a reconnect and parks retries while offline", async () => {
    vi.useFakeTimers()
    mocks.getToken.mockResolvedValueOnce("initial-token")
    mocks.getToken.mockResolvedValueOnce("fresh-token")

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()
      const firstSocket = openSocket()
      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: false,
      })

      closeSocket(firstSocket, 1006)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      expect(webSockets).toHaveLength(1)

      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: true,
      })
      window.dispatchEvent(new Event("online"))
      document.dispatchEvent(new Event("visibilitychange"))
      await vi.advanceTimersByTimeAsync(0)

      expect(webSockets).toHaveLength(2)
      expect(new URL(webSockets[1].url).searchParams.get("token")).toBe(
        "fresh-token"
      )
      expect(mocks.getToken).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("preserves the overlay and transcript when exact resume is unavailable", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()
      const firstSocket = openSocket()
      receiveMessage(firstSocket, {
        type: "transcript",
        role: "user",
        text: "Can you still hear me?",
      })
      closeSocket(firstSocket, 1006)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      const reconnectSocket = webSockets[1]
      reconnectSocket.readyState = MockWebSocket.OPEN
      reconnectSocket.onopen?.()
      receiveMessage(reconnectSocket, {
        type: "resume_unavailable",
        message: "This live session can no longer be resumed.",
      })

      expect(liveMode().state()).toBe("resume_unavailable")
      expect(liveMode().isActive()).toBe(true)
      expect(liveMode().transcripts()[0]?.text).toBe("Can you still hear me?")
      expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it("returns to listening only after queued assistant audio finishes", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Here is the answer.",
    })

    expect(liveMode().state()).toBe("speaking")

    mocks.playbackHandlers?.onPlaybackEnd?.()

    expect(liveMode().state()).toBe("listening")
  })

  it("does not stop speaking when assistant transcript arrives before audio ends", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Here is the answer.",
    })

    expect(liveMode().state()).toBe("speaking")
  })

  it("finishes audible speech before showing a queued tool call", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    receiveMessage(socket, {
      type: "tool_call",
      id: "tool-1",
      name: "search_memories",
      args: { query: "release notes" },
    })

    expect(liveMode().state()).toBe("speaking")

    mocks.audio.isPlaying.mockReturnValue(false)
    mocks.playbackHandlers?.onPlaybackEnd?.()

    expect(liveMode().state()).toBe("tool_calling")
  })

  it("leaves tool calling state after a tool result if no audio follows", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()
      const socket = openSocket()

      receiveMessage(socket, {
        type: "tool_call",
        id: "tool-1",
        name: "search_memories",
        args: {},
      })
      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-1",
        result: "done",
      })

      expect(liveMode().state()).toBe("tool_calling")

      vi.advanceTimersByTime(700)

      expect(liveMode().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ["sent", "success", "Feedback sent", "", 3000],
    [
      "declined",
      "info",
      "Feedback not sent",
      "You declined the request.",
      6000,
    ],
    [
      "expired",
      "info",
      "Approval expired",
      "Approval timed out. No feedback was sent.",
      6000,
    ],
    [
      "canceled",
      "info",
      "Approval canceled",
      "Connection changed before approval. No feedback was sent.",
      6000,
    ],
    [
      "interrupted",
      "warning",
      "Result not confirmed",
      "The connection changed during the action. We can’t confirm whether feedback was sent.",
      8000,
    ],
    [
      "failed",
      "error",
      "Couldn’t send feedback",
      "The server couldn’t file the report.",
      6000,
    ],
  ] as const)(
    "replaces approval %s with one transient drawer receipt",
    async (status, method, title, description, duration) => {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()
      const socket = openSocket()

      receiveMessage(socket, {
        type: "user_approval_request",
        id: "feedback-1",
        name: "file_feedback_for_team",
        args: { title: "Voice feedback" },
      })
      expect(liveMode().pendingApproval()?.id).toBe("feedback-1")

      receiveMessage(socket, {
        type: "user_approval_resolved",
        id: "feedback-1",
        name: "file_feedback_for_team",
        status,
      })

      expect(liveMode().pendingApproval()).toBeNull()
      expect(liveMode().approvalResolution()).toEqual({
        id: "feedback-1",
        name: "file_feedback_for_team",
        args: { title: "Voice feedback" },
        status,
      })
      expect(toast[method]).toHaveBeenCalledWith(title, {
        id: "live-approval:feedback-1",
        description,
        retention: "transient",
        duration,
      })
      receiveMessage(socket, {
        type: "user_approval_resolved",
        id: "feedback-1",
        name: "file_feedback_for_team",
        status,
      })
      expect(toast[method]).toHaveBeenCalledOnce()
    }
  )

  it("clears terminal approval bookkeeping after three seconds", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()
      const socket = openSocket()
      receiveMessage(socket, {
        type: "user_approval_request",
        id: "feedback-dismiss",
        name: "file_feedback_for_team",
        args: {},
      })
      receiveMessage(socket, {
        type: "user_approval_resolved",
        id: "feedback-dismiss",
        name: "file_feedback_for_team",
        status: "sent",
      })

      await vi.advanceTimersByTimeAsync(
        LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS - 1
      )
      expect(liveMode().approvalResolution()?.status).toBe("sent")

      await vi.advanceTimersByTimeAsync(1)
      expect(liveMode().approvalResolution()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows progress for a button approval until the backend confirms success", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "feedback-2",
      name: "file_feedback_for_team",
      args: {},
    })

    liveMode().respondToApproval(true)

    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "user_approval_response",
        id: "feedback-2",
        approved: true,
      })
    )
    expect(liveMode().pendingApproval()).toBeNull()
    expect(liveMode().approvalResolution()?.status).toBe("sending")
    expect(toast.loading).toHaveBeenCalledWith("Sending feedback…", {
      id: "live-approval:feedback-2",
      description: "Waiting for confirmation.",
      retention: "transient",
      duration: Infinity,
    })

    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "feedback-2",
      name: "file_feedback_for_team",
      status: "sent",
    })
    expect(liveMode().approvalResolution()?.status).toBe("sent")
    expect(toast.success).toHaveBeenCalledWith(
      "Feedback sent",
      expect.objectContaining({
        id: "live-approval:feedback-2",
        retention: "transient",
        duration: 3000,
      })
    )
  })

  it("uses the actual tool result as a terminal fallback", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "feedback-3",
      name: "file_feedback_for_team",
      args: {},
    })
    receiveMessage(socket, {
      type: "tool_result",
      id: "feedback-3",
      result: JSON.stringify({ reportId: "report-3", status: "new" }),
    })

    expect(liveMode().pendingApproval()).toBeNull()
    expect(liveMode().approvalResolution()?.status).toBe("sent")
  })

  it("leaves tool calling state when assistant transcript arrives without audio", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()
    const socket = openSocket()

    receiveMessage(socket, {
      type: "tool_call",
      id: "tool-1",
      name: "search_memories",
      args: {},
    })
    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "I found it.",
    })

    expect(liveMode().state()).toBe("listening")
  })

  it("stays tool_calling when a new tool_call arrives before the prior grace timer fires", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()
      const socket = openSocket()

      receiveMessage(socket, {
        type: "tool_call",
        id: "tool-1",
        name: "search_memories",
        args: {},
      })
      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-1",
        result: "done",
      })
      receiveMessage(socket, {
        type: "tool_call",
        id: "tool-2",
        name: "search_memories",
        args: {},
      })

      expect(liveMode().state()).toBe("tool_calling")

      vi.advanceTimersByTime(700)

      expect(liveMode().state()).toBe("tool_calling")

      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-2",
        result: "done",
      })
      vi.advanceTimersByTime(700)

      expect(liveMode().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("Live camera connection safety", () => {
  it("reports a rejected camera acquisition once", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    mocks.camera.startCamera.mockRejectedValueOnce(
      new DOMException("Camera stopped sharing", "NotReadableError")
    )
    await live.toggleCamera()
    expect(toast.error).toHaveBeenCalledOnce()
  })

  it("explains why an unidentified camera cannot flip while sharing stays on", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    mocks.camera.cameraOn.mockReturnValue(true)
    mocks.camera.flipCamera.mockRejectedValueOnce(
      new CameraCaptureError({
        reason: "unknown",
        title: "Camera Switch Unavailable",
        message:
          "This browser can't reliably switch cameras. Camera sharing is still on.",
        canOpenSettings: false,
      })
    )
    await live.flipCamera()
    expect(toast.error).toHaveBeenCalledWith("Camera Switch Unavailable", {
      description: expect.stringContaining("Camera sharing is still on"),
    })
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()
  })

  it("stops a camera or pending permission request even without a connected socket", async () => {
    const live = renderLiveModeProvider()()
    mocks.camera.cameraOn.mockReturnValue(true)
    mocks.camera.cameraBusy.mockReturnValue(true)
    expect(live.cameraAvailable()).toBe(false)
    await live.toggleCamera()
    expect(mocks.camera.stopCamera).toHaveBeenCalledOnce()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
  })

  it("does not request camera permission until a live connection is established", async () => {
    const live = renderLiveModeProvider()()
    await live.toggleCamera()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
    await live.startLiveMode()
    await live.toggleCamera()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    await live.toggleCamera()
    expect(mocks.camera.startCamera).toHaveBeenCalledOnce()
    live.stopLiveMode()
    await live.toggleCamera()
    expect(mocks.camera.startCamera).toHaveBeenCalledOnce()
  })

  it("drops disposable camera frames during backpressure and after a terminal provider error", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    await live.toggleCamera()
    const options = mocks.camera.startCamera.mock.calls[0][0] as {
      onFrame: (data: string, mime: string) => void
      canSendFrame: () => boolean
    }
    socket.send.mockClear()
    options.onFrame("one", "image/jpeg")
    expect(socket.send).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ type: "image", data: "one", mimeType: "image/jpeg" })
    )
    socket.bufferedAmount = 256 * 1024
    expect(options.canSendFrame()).toBe(false)
    options.onFrame("drop", "image/jpeg")
    expect(socket.send).toHaveBeenCalledOnce()
    socket.bufferedAmount = 0
    socket.onmessage?.({
      data: JSON.stringify({ type: "resume_unavailable" }),
    } as MessageEvent)
    expect(mocks.camera.stopCamera).toHaveBeenCalled()
    expect(options.canSendFrame()).toBe(false)
    options.onFrame("stale", "image/jpeg")
    await live.selectCamera("back")
    await live.flipCamera()
    expect(mocks.camera.selectCamera).not.toHaveBeenCalled()
    expect(mocks.camera.flipCamera).not.toHaveBeenCalled()
    expect(socket.send).toHaveBeenCalledOnce()
  })
})
