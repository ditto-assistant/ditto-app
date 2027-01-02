import { flush } from "solid-js"
import { cleanup, render } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createComponent } from "@solidjs/web"
import { toast } from "@/lib/toast"
import { notifyError } from "@/lib/errors"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CameraCaptureError } from "@/lib/cameraErrors"
import { activeChatEmote, resetChatEmotes } from "@/lib/chatEmote"
import {
  LIVE_QUIET_CALL_GRACE_MS,
  LIVE_QUIET_CALL_MS,
} from "@/lib/liveQuietCall"
import {
  setComputerLiveAvailable,
  setDesktopComputerEnabled,
} from "@/desktop/liveLauncherState"
import {
  LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS,
  LIVE_MODE_HEARTBEAT_INTERVAL_MS,
  LIVE_MODE_HEARTBEAT_TIMEOUT_MS,
  LIVE_MODE_MAX_RECONNECT_DELAY_MS,
  LIVE_MODE_MAX_RESUME_DELAY_MS,
  LIVE_MODE_MIN_RECONNECT_DELAY_MS,
  LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS,
  LIVE_MODE_RESUME_WINDOW_MS,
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
  activeThreadId: vi.fn(),
  audio: {
    startCapture: vi.fn(),
    stopCapture: vi.fn(),
    preparePlayback: vi.fn(),
    ensureActive: vi.fn(async () => {}),
    playPCM: vi.fn(),
    flushPlayback: vi.fn(),
    amplitude: () => 0,
    playbackAmplitude: () => 0,
    isPlaying: vi.fn(() => false),
    isMuted: vi.fn(() => false),
    toggleMute: vi.fn(),
  },
  liveAudioSession: {
    prime: vi.fn(),
    start: vi.fn(async () => {}),
    update: vi.fn(),
    ensureActive: vi.fn(),
    stop: vi.fn(async () => {}),
  },
  liveAudioSessionCallbacks: undefined as
    | {
        onToggleMute: () => void
        onEndSession: () => void
        onInterruptionBegan?: () => void
        onInterruptionEnded?: () => void
      }
    | undefined,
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
  isDesktop: false,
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

vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    isCurrentPrincipal: () => true,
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

vi.mock("@/hooks/useUser", () => ({
  useUser: () => mocks.userQuery,
}))

vi.mock("@/lib/analytics", () => ({
  track: mocks.track,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
  isDesktopApp: () => mocks.isDesktop,
  isNativeIOSPlatform: () => false,
  isNativeAndroidPlatform: () => false,
  getPlatformString: () => "web",
}))

vi.mock("@/lib/liveAudioSession", () => ({
  createLiveAudioSession: (
    callbacks: NonNullable<typeof mocks.liveAudioSessionCallbacks>
  ) => {
    mocks.liveAudioSessionCallbacks = callbacks
    return mocks.liveAudioSession
  },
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

  constructor(
    public readonly url: string,
    public readonly protocols: string[] = []
  ) {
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
  mocks.camera.stopCamera.mockReset()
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
    flush()
  })
  flush()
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
  mocks.isDesktop = false
  mocks.openNativeAppSettings.mockReset()
  mocks.openNativeAppSettings.mockResolvedValue(true)
  Object.values(toast).forEach((method) => vi.mocked(method).mockClear())
  vi.mocked(notifyError).mockReset()
})

afterEach(() => {
  cleanup()
  flush()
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
      flush()

      consent.resolve(true)
      token.resolve("old-token")
      await first

      flush()
      expect(mocks.audio.startCapture).not.toHaveBeenCalled()

      flush()
      expect(webSockets).toHaveLength(0)

      flush()
      expect(live().isActive()).toBe(false)
      await live().startLiveMode()

      flush()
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

      flush()
      expect(lock.release).toHaveBeenCalledOnce()

      flush()
      expect(mocks.audio.startCapture).not.toHaveBeenCalled()

      flush()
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
    flush()

    await live().startMeetingMode()

    flush()
    expect(live().mode()).toBe("meeting")

    flush()
    expect(webSockets).toHaveLength(1)

    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.send.mockClear()
    oldHandlers.onAudioChunk("stale")
    oldHandlers.onActivityStart()
    flush()
    oldHandlers.onActivityEnd()
    flush()

    flush()
    expect(socket.send).not.toHaveBeenCalled()
    const stops = mocks.audio.stopCapture.mock.calls.length
    pending.reject(new DOMException("late denied", "NotAllowedError"))
    await first

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(live().mode()).toBe("meeting")

    flush()
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)

    flush()
    expect(toast.error).not.toHaveBeenCalled()

    flush()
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
    flush()
    pending.resolve("client_vad")
    await start

    flush()
    expect(webSockets).toHaveLength(0)

    flush()
    expect(listener).not.toHaveBeenCalledWith("online", expect.any(Function))
    await live().startLiveMode()

    flush()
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
    flush()

    await live().startLiveMode()

    pending.resolve(oldLock)
    await first

    flush()
    expect(oldLock.release).toHaveBeenCalledOnce()

    flush()
    expect(live().isActive()).toBe(true)

    live().stopLiveMode()
    flush()

    flush()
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
    flush()

    await live().startLiveMode()

    oldLock.releaseEvent()

    live().stopLiveMode()
    flush()

    flush()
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

    flush()
    expect(request).toHaveBeenCalledTimes(2)

    live().stopLiveMode()
    flush()

    const lateLock = mockWakeLock()
    pending.resolve(lateLock)
    await vi.waitFor(() => expect(lateLock.release).toHaveBeenCalledOnce())

    flush()
    expect(live().isActive()).toBe(false)
  })
})

describe("shouldPollForLiveSessionSummary", () => {
  it("does not poll when the live session has no transcript text", () => {
    flush()
    expect(
      shouldPollForLiveSessionSummary([], MIN_SUMMARIZABLE_LIVE_SESSION_MS)
    ).toBe(false)

    flush()
    expect(
      shouldPollForLiveSessionSummary(
        [{ role: "user", text: "   ", timestamp: 1 }],
        MIN_SUMMARIZABLE_LIVE_SESSION_MS
      )
    ).toBe(false)
  })

  it("does not poll for a too-short live session", () => {
    flush()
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
    flush()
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

    flush()
    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)

    flush()
    expect(pendingMessages[0]).toEqual({ type: "activity_start" })

    const audioMessages = pendingMessages.filter(
      (message): message is Extract<LiveClientMessage, { type: "audio" }> =>
        message.type === "audio"
    )

    flush()
    expect(audioMessages[0]?.data).toBe("1")

    flush()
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

    flush()
    expect(pendingMessages).toHaveLength(MAX_PENDING_CLIENT_MESSAGES)

    flush()
    expect(pendingMessages.at(-1)).toEqual({ type: "activity_end" })
  })
})

describe("liveModeReconnectDelayMs", () => {
  it("starts quickly and caps exponential backoff with bounded jitter", () => {
    flush()
    expect(liveModeReconnectDelayMs(0, () => 0)).toBe(
      LIVE_MODE_MIN_RECONNECT_DELAY_MS
    )

    flush()
    expect(liveModeReconnectDelayMs(1, () => 0)).toBe(250)

    flush()
    expect(liveModeReconnectDelayMs(1, () => 1)).toBe(500)

    flush()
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
    flush()

    receiveMessage(socket, {
      type: "session_started",
      sessionId: "live-session-1",
      resumeToken: `resume-token-${index + 1}`,
      resumed,
    })
    flush()

    return socket
  }

  function receiveMessage(
    socket: MockWebSocket,
    data: Record<string, unknown>
  ): void {
    socket.onmessage?.({
      data: JSON.stringify(data),
    } as MessageEvent)
    flush()
  }

  function closeSocket(socket: MockWebSocket, code: number): void {
    socket.readyState = MockWebSocket.CLOSED
    socket.onclose?.({ code } as CloseEvent)
    flush()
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
    flush()
  }

  it("releases the screen wake lock and stops re-acquiring it once a call cannot resume (DITTO-3194)", async () => {
    const lock = mockWakeLock()
    const request = vi.fn().mockResolvedValue(lock)
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    })
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())

    receiveMessage(socket, { type: "resume_unavailable" })
    flush()
    expect(live().state()).toBe("resume_unavailable")
    expect(lock.release).toHaveBeenCalledOnce()

    document.dispatchEvent(new Event("visibilitychange"))
    await Promise.resolve()
    flush()
    expect(request).toHaveBeenCalledOnce()
  })

  it("shows a denied-end notice without changing playback, capture, recovery, approvals or resending input", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    const socket = openSocket()

    receiveMessage(socket, { type: "audio", data: "existing-playback" })
    flush()

    receiveMessage(socket, {
      type: "user_approval_request",
      id: "existing-approval",
      name: "file_feedback_for_team",
      args: {},
    })
    flush()

    const approval = live().pendingApproval()

    const state = live().state()
    const flushes = mocks.audio.flushPlayback.mock.calls.length
    const stops = mocks.audio.stopCapture.mock.calls.length
    socket.send.mockClear()

    callNotice(socket)

    flush()
    expect(live().callControlNotice()).toBe(true)

    flush()
    expect(live().state()).toBe(state)

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(live().pendingApproval()).toBe(approval)

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    flush()
    expect(mocks.audio.flushPlayback).toHaveBeenCalledTimes(flushes)

    flush()
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)

    flush()
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()

    flush()
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()

    flush()
    expect(socket.send).not.toHaveBeenCalled()

    flush()
    expect(toast.error).not.toHaveBeenCalled()

    flush()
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
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)

    flush()
    expect(live().state()).toBe("listening")
  })

  it("deduplicates a denied decision even after fresh typed intent clears it", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    const socket = openSocket()

    callNotice(socket)

    live().sendText("   ")
    flush()

    flush()
    expect(live().callControlNotice()).toBe(true)

    live().sendText("A genuinely new question")
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)

    callNotice(socket)

    flush()
    expect(live().callControlNotice()).toBe(false)

    callNotice(socket, "66666666-7777-4888-8999-000000000000")

    flush()
    expect(live().callControlNotice()).toBe(true)

    flush()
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

      flush()
      expect(live().callControlNotice()).toBe(true)

      live().sendText("A new question")
      flush()
    }
    // All retained IDs stay deduplicated after the visible notice clears.
    for (const id of ids.slice(-64)) {
      callNotice(socket, id)

      flush()
      expect(live().callControlNotice()).toBe(false)
    }
    // The oldest ID has been evicted instead of growing a call-long cache.

    callNotice(socket, ids[0])

    flush()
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
      flush()

      receiveMessage(socket, {
        type: "transcript",
        role: "assistant",
        text: "   ",
      })
      flush()

      flush()
      expect(live().callControlNotice()).toBe(true)

      receiveMessage(socket, output)
      flush()

      flush()
      expect(live().callControlNotice()).toBe(false)

      flush()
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
    flush()

    callNotice(socket)
    capture.onAudioChunk("old-ongoing-pcm")
    capture.onActivityStart()
    flush()

    flush()
    expect(live().callControlNotice()).toBe(true)
    capture.onActivityEnd()
    flush()
    capture.onActivityStart()
    flush()

    flush()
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

    flush()
    expect(live().callControlNotice()).toBe(true)

    flush()
    expect(live().isMuted()).toBe(false)

    flush()
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()

    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "Next question",
    })
    flush()

    flush()
    expect(live().callControlNotice()).toBe(true)

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A reply to the next question",
    })
    flush()

    flush()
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
    flush()

    flush()
    expect(live().callControlNotice()).toBe(true)

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A subsequent response",
    })
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)
  })

  it("ignores denied-end events during meeting mode and terminal resume loss", async () => {
    const live = renderLiveModeProvider()
    await live().startMeetingMode()

    callNotice(openSocket())

    flush()
    expect(live().callControlNotice()).toBe(false)

    live().stopLiveMode()
    flush()

    await live().startLiveMode()

    const socket = openSocket(1)

    callNotice(socket)

    receiveMessage(socket, { type: "resume_unavailable" })
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)

    callNotice(socket, "66666666-7777-4888-8999-000000000000")

    flush()
    expect(live().callControlNotice()).toBe(false)
  })

  it("clears denied-end notices on End/new call/unmount and fences both retired socket handlers", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    const old = openSocket()
    const staleHandler = old.onmessage!

    callNotice(old)

    live().stopLiveMode()
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)
    await live().startLiveMode()

    const current = openSocket(1)

    flush()
    expect(live().callControlNotice()).toBe(false)
    const event = {
      type: "call_control_notice",
      id: callNoticeID,
      code: "end_call_denied",
      status: "active",
    }

    receiveMessage(old, event)
    flush()

    staleHandler({ data: JSON.stringify(event) } as MessageEvent)

    flush()
    expect(live().callControlNotice()).toBe(false)

    callNotice(current)

    flush()
    expect(live().callControlNotice()).toBe(true)
    cleanup()
    flush()

    flush()
    expect(live().callControlNotice()).toBe(false)

    flush()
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
    flush()

    receiveMessage(socket, fallback)
    flush()

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(true)

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()

    flush()
    expect(toast.error).not.toHaveBeenCalled()

    flush()
    expect(live().transcripts()).toEqual([])

    receiveMessage(socket, { type: "audio", data: "pcm" })
    flush()

    flush()
    expect(mocks.audio.playPCM).toHaveBeenCalledWith("pcm")

    flush()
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
      flush()

      flush()
      expect(live().transcriptMayBeIncomplete()).toBe(false)

      flush()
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
        flush()

        const next = webSockets[1]
        next.readyState = MockWebSocket.OPEN
        next.onopen?.()
        flush()

        receiveMessage(next, {
          type: "session_started",
          resumed: true,
          resumeToken: "next",
          ...(restored ? { contextMode: "native_context" } : {}),
        })
        flush()

        flush()
        expect(live().transcriptMayBeIncomplete()).toBe(true)

        flush()
        expect(live().state()).toBe("listening")

        flush()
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
    flush()

    live().stopLiveMode()
    flush()

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)
    // End waits for acknowledgement through this socket’s isolated handler.
    lateMessage({
      data: JSON.stringify({
        type: "context_fallback",
        status: "native_context",
      }),
    } as MessageEvent)

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)

    receiveMessage(first, { type: "session_ended" })
    flush()

    await live().startLiveMode()

    openSocket(1)
    lateMessage({
      data: JSON.stringify({
        type: "context_fallback",
        status: "native_context",
      }),
    } as MessageEvent)

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)

    flush()
    expect(live().state()).toBe("listening")
  })

  it("opens a fresh call immediately after End and ignores all retired socket messages", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    const previous = openSocket()
    const lateOriginalHandler = previous.onmessage!

    live().stopLiveMode()
    flush()

    flush()
    expect(previous.close).not.toHaveBeenCalled()
    await live().startLiveMode()

    flush()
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
      flush()

      lateOriginalHandler({ data: JSON.stringify(event) } as MessageEvent)
    }

    flush()
    expect(mocks.audio.playPCM).not.toHaveBeenCalled()

    flush()
    expect(live().transcripts()).toEqual([])

    flush()
    expect(live().pendingApproval()).toBeNull()

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(toast.error).not.toHaveBeenCalled()

    live().sendText("fresh input")
    flush()

    flush()
    expect(current.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "text", text: "fresh input" })
    )

    flush()
    expect(previous.send).toHaveBeenCalledTimes(1)
    const stops = mocks.audio.stopCapture.mock.calls.length

    receiveMessage(previous, { type: "session_ended" })
    flush()

    flush()
    expect(previous.close).toHaveBeenCalledOnce()

    flush()
    expect(current.close).not.toHaveBeenCalled()

    flush()
    expect(mocks.audio.stopCapture).toHaveBeenCalledTimes(stops)

    flush()
    expect(live().isActive()).toBe(true)
  })

  it("times out retired sockets independently without closing the current call", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()

      const first = openSocket()

      live().stopLiveMode()
      flush()

      await live().startLiveMode()

      const current = openSocket(1)

      await vi.advanceTimersByTimeAsync(60_000)
      flush()

      flush()
      expect(first.close).toHaveBeenCalledOnce()

      flush()
      expect(current.close).not.toHaveBeenCalled()

      flush()
      expect(live().isActive()).toBe(true)

      flush()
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
      flush()
    }

    flush()
    expect(webSockets).toHaveLength(3)
    webSockets.forEach((socket) => expect(socket.close).not.toHaveBeenCalled())
    cleanup()
    flush()
    webSockets.forEach((socket) => {
      flush()
      expect(socket.close).toHaveBeenCalledOnce()

      flush()
      expect(socket.onmessage).toBeNull()
    })
    flush()
  })

  it("retires a closed ending socket without affecting a newly started call", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    const first = openSocket()

    live().stopLiveMode()
    flush()

    await live().startLiveMode()

    const current = openSocket(1)
    closeSocket(first, 1000)

    flush()
    expect(first.onmessage).toBeNull()

    flush()
    expect(live().isActive()).toBe(true)

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(current.close).not.toHaveBeenCalled()
  })

  it("adds activity_detection query param for client VAD capture", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    flush()
    expect(webSockets).toHaveLength(1)
    const url = new URL(webSockets[0].url)

    flush()
    expect(url.searchParams.has("token")).toBe(false)
    expect(webSockets[0].protocols).toEqual([
      "ditto-realtime.v1",
      "firebase-token.test-token",
    ])

    flush()
    expect(url.searchParams.get("session_id")).toBe("thread-42")

    flush()
    expect(url.searchParams.get("activity_detection")).toBe("client_vad")
  })

  it("sends device, app version and platform on the websocket URL", async () => {
    // A WebSocket upgrade cannot carry the X-Device-ID / X-App-Version /
    // X-Platform headers, so Live Mode feedback reached the team without them.
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    flush()
    expect(webSockets).toHaveLength(1)
    const url = new URL(webSockets[0].url)
    expect(url.searchParams.get("device_id")).toBeTruthy()
    expect(url.searchParams.get("app_version")).toBeTruthy()
    expect(url.searchParams.get("platform")).toBe("web")
  })

  it("omits activity_detection query param for continuous capture", async () => {
    mocks.audio.startCapture.mockResolvedValue("continuous")
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    flush()
    expect(webSockets).toHaveLength(1)
    const url = new URL(webSockets[0].url)

    flush()
    expect(url.searchParams.has("activity_detection")).toBe(false)
  })

  it("does not start capture or open a websocket when AI data consent is denied", async () => {
    mocks.ensureAIDataConsent.mockResolvedValue(false)
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    flush()
    expect(mocks.audio.startCapture).not.toHaveBeenCalled()

    flush()
    expect(webSockets).toHaveLength(0)

    flush()
    expect(liveMode().isActive()).toBe(false)
  })

  it("gives Desktop app-level guidance when microphone access is denied", async () => {
    mocks.isDesktop = true
    mocks.audio.startCapture.mockRejectedValue(
      new DOMException("Denied", "NotAllowedError")
    )
    const liveMode = renderLiveModeProvider()
    await liveMode().startLiveMode()
    flush()
    expect(webSockets).toHaveLength(0)
    expect(liveMode().isActive()).toBe(false)
    expect(toast.error).toHaveBeenCalledWith("Microphone permission needed", {
      description:
        "Microphone access is disabled for Ditto. Enable it in your system settings, then try again.",
    })
  })

  it("offers native Settings recovery when microphone access is denied", async () => {
    mocks.isNative = true
    mocks.audio.startCapture.mockRejectedValue(
      new DOMException("Denied", "NotAllowedError")
    )
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    flush()
    expect(webSockets).toHaveLength(0)

    flush()
    expect(liveMode().isActive()).toBe(false)

    flush()
    expect(toast.error).toHaveBeenCalledWith(
      "Microphone permission needed",
      expect.objectContaining({
        description:
          "Microphone access is disabled for Ditto. Open Settings to grant microphone permission.",
        action: expect.objectContaining({ label: "Open Settings" }),
      })
    )

    const permissionToast = vi
      .mocked(toast.error)
      .mock.calls.find(([title]) => title === "Microphone permission needed")
    const options = permissionToast?.[1] as
      | { action?: { onClick?: () => void } }
      | undefined
    options?.action?.onClick?.()

    flush()
    expect(mocks.openNativeAppSettings).toHaveBeenCalledOnce()
  })

  it("does not change live conversation state when toggling mic mute", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    liveMode().toggleMute()

    flush()
    expect(mocks.audio.toggleMute).toHaveBeenCalledOnce()

    flush()
    expect(liveMode().state()).toBe("listening")
  })

  it("plays assistant audio while the mic is muted", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    const socket = openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    flush()

    flush()
    expect(mocks.audio.playPCM).toHaveBeenCalledWith("pcm-data")

    flush()
    expect(liveMode().state()).toBe("speaking")
  })

  describe("a call nobody is on (DITTO-3196)", () => {
    const asked = () =>
      vi
        .mocked(toast.info)
        .mock.calls.filter(([title]) => title === "Still there?")
    const ended = (socket: MockWebSocket) =>
      socket.send.mock.calls.some(
        ([data]) => data === JSON.stringify({ type: "stop_session" })
      )

    beforeEach(() => {
      vi.mocked(toast.info).mockClear()
      vi.mocked(toast.dismiss).mockClear()
    })
    afterEach(() => vi.useRealTimers())

    async function quietCall(kind: "live" | "meeting" = "live") {
      const live = renderLiveModeProvider()
      await (kind === "live"
        ? live().startLiveMode()
        : live().startMeetingMode())
      vi.useFakeTimers()
      const socket = openSocket()
      return { live, socket }
    }
    const pass = (ms: number) => {
      vi.advanceTimersByTime(ms)
      flush()
    }

    it.each(["live", "meeting"] as const)(
      "asks after ten silent minutes of a %s call, then hangs up",
      async (kind) => {
        const { live, socket } = await quietCall(kind)
        pass(LIVE_QUIET_CALL_MS - 1)
        expect(asked()).toHaveLength(0)
        pass(1)
        expect(asked()).toHaveLength(1)
        expect(live().isActive()).toBe(true)

        pass(LIVE_QUIET_CALL_GRACE_MS)
        expect(ended(socket)).toBe(true)
        expect(live().isActive()).toBe(false)
        expect(toast.dismiss).toHaveBeenCalledWith("live-quiet-call")
        expect(toast.info).toHaveBeenLastCalledWith(
          "Call ended because it was quiet",
          expect.objectContaining({ duration: Infinity })
        )
      }
    )

    it("keeps the call when someone speaks, types or taps the button", async () => {
      const { live, socket } = await quietCall()
      const answers = [
        () => mocks.audio.startCapture.mock.lastCall![0].onActivityStart(),
        () => live().sendText("Still here"),
        () => asked().at(-1)![1]!.action!.onClick!({} as MouseEvent),
        () =>
          receiveMessage(socket, {
            type: "transcript",
            role: "user",
            text: "Hello",
          }),
      ]
      for (const [index, answer] of answers.entries()) {
        pass(LIVE_QUIET_CALL_MS)
        expect(asked()).toHaveLength(index + 1)
        answer()
        flush()
        expect(toast.dismiss).toHaveBeenCalledTimes(index + 1)
        pass(LIVE_QUIET_CALL_MS - 1)
        expect(live().isActive()).toBe(true)
        expect(asked()).toHaveLength(index + 1)
        answer()
      }
    })

    it("counts one long stretch of speech, but not silence from an open mic", async () => {
      await quietCall()
      const capture = mocks.audio.startCapture.mock.lastCall![0]
      capture.onActivityStart()
      for (let minute = 0; minute < 30; minute++) {
        pass(60_000)
        capture.onAudioChunk("speech")
      }
      capture.onActivityEnd()
      expect(asked()).toHaveLength(0)
      for (let minute = 0; minute < 10; minute++) {
        pass(60_000)
        capture.onAudioChunk("silence")
      }
      expect(asked()).toHaveLength(1)
    })

    it("never asks during a conversation, or after the call is over", async () => {
      const { live, socket } = await quietCall()
      for (let minute = 0; minute < 30; minute += 9) {
        pass(9 * 60_000)
        receiveMessage(socket, { type: "audio", data: "reply" })
      }
      expect(asked()).toHaveLength(0)
      live().stopLiveMode()
      flush()
      pass(LIVE_QUIET_CALL_MS * 2)
      expect(asked()).toHaveLength(0)
    })
  })

  it("starts a passive meeting session with silent rolling notes", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startMeetingMode()

    const socket = openSocket()

    flush()
    expect(liveMode().mode()).toBe("meeting")

    flush()
    expect(new URL(socket.url).searchParams.get("mode")).toBe("meeting")

    receiveMessage(socket, { type: "audio", data: "silent-note-audio" })
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "We will ship the beta on Friday.",
    })
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Is there anything else you want to cover?",
    })
    flush()

    receiveMessage(socket, {
      type: "meeting_summary",
      text: "Summary\n- The beta ships Friday.",
    })
    flush()

    flush()
    expect(mocks.audio.playPCM).not.toHaveBeenCalled()

    flush()
    expect(liveMode().state()).toBe("listening")

    flush()
    expect(
      liveMode()
        .transcripts()
        .map((line) => line.text)
    ).toEqual(["We will ship the beta on Friday."])

    flush()
    expect(liveMode().meetingSummary()).toBe(
      "Summary\n- The beta ships Friday."
    )

    liveMode().stopLiveMode()
    flush()

    flush()
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "stop_session" })
    )

    flush()
    expect(liveMode().isSummarizing()).toBe(true)

    flush()
    expect(socket.close).not.toHaveBeenCalled()

    receiveMessage(socket, { type: "session_ended" })
    flush()

    flush()
    expect(socket.close).toHaveBeenCalledOnce()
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
    flush()

    flush()
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "user_approval_response",
        id: "meeting-tool-1",
        approved: false,
      })
    )

    flush()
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
    flush()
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
    flush()

    receiveMessage(socket, { type: "audio", data: "queued" })
    flush()

    receiveMessage(socket, {
      type: "user_approval_request",
      id: "approval-1",
      name: "file_feedback_for_team",
      args: {},
    })
    flush()

    flush()
    expect(live().state()).toBe("speaking")
    recovery(socket, "reconnecting")

    flush()
    expect(mocks.audio.flushPlayback).toHaveBeenCalledOnce()

    flush()
    expect(live().state()).toBe("reconnecting")

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().transcripts().at(-1)?.text).toBe("An unfinished answer")

    flush()
    expect(live().pendingApproval()?.id).toBe("approval-1")

    flush()
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()

    flush()
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()
    mocks.playbackHandlers?.onPlaybackStart?.()
    flush()

    flush()
    expect(live().state()).toBe("reconnecting")
    recovery(socket, "input_required")

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)

    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-1",
      status: "canceled",
    })
    flush()

    flush()
    expect(live().pendingApproval()).toBeNull()

    flush()
    expect(live().approvalResolution()?.status).toBe("canceled")
    recovery(socket, "reconnecting")

    flush()
    expect(live().state()).toBe("listening")

    flush()
    expect(toast.info).toHaveBeenCalledOnce()

    flush()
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
    flush()
    handlers.onAudioChunk("old input")
    recovery(socket, "reconnecting")
    recovery(socket, "input_required")
    socket.send.mockClear()
    handlers.onAudioChunk("old tail")
    handlers.onActivityStart()
    flush()
    handlers.onAudioChunk("still old tail")

    flush()
    expect(socket.send).not.toHaveBeenCalled()

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)
    handlers.onActivityEnd()
    flush()
    handlers.onActivityStart()
    flush()
    handlers.onAudioChunk("new question")
    handlers.onActivityEnd()
    flush()

    flush()
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "new question" },
      { type: "activity_end" },
    ])

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)

    receiveMessage(socket, { type: "audio", data: "new answer" })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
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
    flush()
    handlers.onAudioChunk("recovering input")
    recovery(socket, "input_required")
    socket.send.mockClear()
    handlers.onAudioChunk("tail after ready")

    receiveMessage(socket, { type: "audio", data: "stale answer" })
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "stale answer",
    })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)

    flush()
    expect(mocks.audio.playPCM).not.toHaveBeenCalled()

    flush()
    expect(live().transcripts()).toEqual([])
    handlers.onActivityEnd()
    flush()
    handlers.onActivityStart()
    flush()
    handlers.onAudioChunk("fresh input")

    flush()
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
      flush()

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
      flush()

      flush()
      expect(live().recoveryNeedsInput()).toBe(true)

      flush()
      expect(live().transcriptMayBeIncomplete()).toBe(false)

      live().sendText("A genuine new question")
      flush()

      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "A new answer",
      })
      flush()

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)
      recovery(resumed, "input_required")

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)

      live().stopLiveMode()
      flush()

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)
      await live().startLiveMode()

      openSocket(2)
      recovery(
        resumed,
        "reconnecting",
        "live-recovery-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-2"
      )

      flush()
      expect(live().state()).toBe("listening")

      flush()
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

    flush()
    expect(muted).toBe(true)

    live().toggleMute()

    flush()
    expect(muted).toBe(true)

    flush()
    expect(toast.info).toHaveBeenCalledWith(
      "Reconnecting — you can unmute once the call recovers."
    )
    vi.mocked(toast.info).mockClear()
    handlers.onAudioChunk("old tail")
    recovery(socket, "input_required")

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(true)

    flush()
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()

    flush()
    expect(mocks.audio.startCapture).toHaveBeenCalledOnce()
    socket.send.mockClear()

    live().sendText("New typed question")
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A typed reply",
    })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(true)
    handlers.onAudioChunk("still gated")

    flush()
    expect(socket.send).toHaveBeenCalledOnce()

    live().toggleMute()

    handlers.onAudioChunk("fresh continuous input")

    flush()
    expect(muted).toBe(false)

    flush()
    expect(toast.info).not.toHaveBeenCalled()

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    flush()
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

    flush()
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    const next = recoveryID.replace(/-1$/, "-2")
    recovery(socket, "reconnecting", next)
    recovery(socket, "input_required", recoveryID)

    flush()
    expect(live().state()).toBe("reconnecting")

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)
    recovery(socket, "input_required", next)

    live().toggleMute()

    flush()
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
    flush()

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(
      reason !== "provider_recovery_incomplete_generation"
    )

    flush()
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
    flush()

    flush()
    expect(muted).toBe(true)

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(true)

    flush()
    expect(live().transcriptMayBeIncomplete()).toBe(false)

    live().toggleMute()

    flush()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "recovery_input_ready", id: recoveryID })
    )

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    live().stopLiveMode()
    flush()

    await live().startLiveMode()

    openSocket(1)

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    receiveMessage(socket, {
      type: "session_started",
      audioRecoveryId: recoveryID,
    })
    flush()

    flush()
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
    flush()

    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-old",
      status: "interrupted",
    })
    flush()

    flush()
    expect(live().pendingApproval()?.id).toBe("approval-new")

    flush()
    expect(live().approvalResolution()).toBeNull()

    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-new",
      status: "interrupted",
    })
    flush()

    flush()
    expect(live().pendingApproval()).toBeNull()

    flush()
    expect(live().approvalResolution()?.status).toBe("interrupted")

    flush()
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
          flush()

          receiveMessage(first, {
            type: "transcript",
            role: "assistant",
            text: "New reply",
          })
          flush()
        }
        closeSocket(first, 1006)

        flush()
        expect(live().state()).toBe("reconnecting")

        await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
        flush()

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
        flush()

        flush()
        expect(live().state()).toBe("listening")

        flush()
        expect(live().cameraAvailable()).toBe(true)

        flush()
        expect(live().recoveryNeedsInput()).toBe(!typed)

        flush()
        expect(live().recoveryNeedsUnmute()).toBe(true)

        flush()
        expect(live().transcriptMayBeIncomplete()).toBe(false)

        live().toggleMute()

        flush()
        expect(resumed.send).toHaveBeenLastCalledWith(
          JSON.stringify({ type: "recovery_input_ready", id: recoveryID })
        )
        const handlers = mocks.audio.startCapture.mock.calls[0][0] as {
          onAudioChunk: (s: string) => void
        }
        handlers.onAudioChunk("fresh input")

        receiveMessage(resumed, { type: "audio", data: "fresh response" })
        flush()

        flush()
        expect(live().state()).toBe("speaking")
        recovery(resumed, "reconnecting")

        flush()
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

      flush()
      expect(muted).toBe(true)

      live().stopLiveMode()
      flush()

      flush()
      expect(muted).toBe(originallyMuted)

      flush()
      expect(live().recoveryNeedsUnmute()).toBe(false)
      await live().startLiveMode()

      openSocket(1)

      flush()
      expect(muted).toBe(originallyMuted)

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)

      flush()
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
    flush()

    flush()
    expect(socket.send).not.toHaveBeenCalled()
    recovery(socket, "input_required")

    flush()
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
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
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
      flush()

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

      const resumed = webSockets[1]
      resumed.readyState = MockWebSocket.OPEN

      receiveMessage(resumed, { type: "audio", data: "stale output" })
      flush()

      receiveMessage(resumed, {
        type: "transcript",
        role: "assistant",
        text: "Stale answer before input dispatch",
      })
      flush()

      flush()
      expect(mocks.audio.playPCM).not.toHaveBeenCalled()

      flush()
      expect(live().transcripts()).toEqual([])

      flush()
      expect(live().recoveryNeedsInput()).toBe(true)

      receiveMessage(resumed, {
        type: "session_started",
        resumed: true,
        resumeToken: "resumed-token",
        recoveryId: recoveryID,
        recoveryStatus: "input_required",
        audioRecoveryId: recoveryID,
      })
      flush()

      flush()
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
      flush()

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)

      flush()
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
    flush()
    recovery(socket, "reconnecting")
    recovery(socket, "input_required")

    live().sendText("A fresh typed request")
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A fresh typed reply",
    })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)
    socket.send.mockClear()
    capture.onAudioChunk("old speech tail")
    capture.onActivityStart()
    flush()

    flush()
    expect(socket.send).not.toHaveBeenCalled()
    capture.onActivityEnd()
    flush()
    capture.onActivityStart()
    flush()
    capture.onAudioChunk("genuine fresh speech")

    flush()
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
      flush()
      closeSocket(first, 1006)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

      const resumed = webSockets[1]
      resumed.readyState = MockWebSocket.OPEN

      receiveMessage(resumed, {
        type: "session_started",
        resumed: true,
        resumeToken: "resumed-token",
      })
      flush()

      flush()
      expect(live().state()).toBe("listening")

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)

      flush()
      expect(live().recoveryNeedsUnmute()).toBe(false)

      flush()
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
      flush()

      flush()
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
    flush()

    receiveMessage(socket, {
      type: "user_approval_request",
      id: "action-1",
      name: "file_feedback_for_team",
      args: {},
    })
    flush()

    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "action-1",
      status: "interrupted",
    })
    flush()

    recovery(socket, "reconnecting")
    recovery(socket, "input_required")

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(true)

    receiveMessage(socket, { type: "resume_unavailable" })
    flush()

    flush()
    expect(live().state()).toBe("resume_unavailable")

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    flush()
    expect(live().transcripts()[0].text).toBe("An honest partial answer")

    flush()
    expect(live().approvalResolution()?.status).toBe("interrupted")

    flush()
    expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()

    flush()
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
    flush()

    flush()
    expect(socket.send).toHaveBeenLastCalledWith(
      JSON.stringify({ type: "activity_start" })
    )

    receiveMessage(socket, {
      type: "session_started",
      contextMode: "native_context",
      contextReason: "provider_recovery_incomplete_generation",
      audioRecoveryId: recoveryID,
    })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(true)

    flush()
    expect(live().recoveryNeedsUnmute()).toBe(false)

    flush()
    expect(mocks.audio.toggleMute).not.toHaveBeenCalled()
    socket.send.mockClear()
    handlers.onAudioChunk("pre-restore tail")
    handlers.onActivityStart()
    flush()

    flush()
    expect(socket.send).not.toHaveBeenCalled()
    handlers.onActivityEnd()
    flush()
    handlers.onActivityStart()
    flush()
    handlers.onAudioChunk("new boundary input")

    flush()
    expect(socket.send.mock.calls.map(([text]) => JSON.parse(text))).toEqual([
      { type: "activity_start", id: recoveryID },
      { type: "audio", data: "new boundary input" },
    ])

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "A reply to the fresh boundary",
    })
    flush()

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)
    handlers.onActivityEnd()
    flush()
    handlers.onActivityStart()
    flush()

    flush()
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
      flush()

      flush()
      expect(live().state()).toBe("reconnecting")

      flush()
      expect(live().recoveryNeedsInput()).toBe(false)

      flush()
      expect(live().recoveryNeedsUnmute()).toBe(false)

      flush()
      expect(live().cameraAvailable()).toBe(false)
      if (mode === "continuous") {
        live().toggleMute()

        flush()
        expect(muted).toBe(true)

        flush()
        expect(socket.send).not.toHaveBeenCalled()
      }
      recovery(socket, "input_required")

      flush()
      expect(live().state()).toBe("listening")

      flush()
      expect(live().recoveryNeedsInput()).toBe(true)

      flush()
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
      flush()
      closeSocket(first, 1006)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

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
      flush()

      flush()
      expect(live().state()).toBe("reconnecting")

      flush()
      expect(restored.send).not.toHaveBeenCalled()
      recovery(restored, "input_required")

      flush()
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
      flush()

      flush()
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

    flush()
    expect(live().recoveryNeedsInput()).toBe(false)

    flush()
    expect(mocks.audio.flushPlayback).not.toHaveBeenCalled()

    flush()
    expect(live().state()).toBe("listening")
  })

  it("reconnects after an unexpected websocket close and flushes queued audio", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()

      await liveMode().startLiveMode()

      const firstSocket = openSocket()

      closeSocket(firstSocket, 1006)

      flush()
      expect(liveMode().isActive()).toBe(true)

      flush()
      expect(liveMode().state()).toBe("reconnecting")

      flush()
      expect(mocks.audio.stopCapture).not.toHaveBeenCalled()

      const captureHandlers = mocks.audio.startCapture.mock.calls[0]?.[0] as {
        onAudioChunk: (base64: string) => void
      }
      captureHandlers.onAudioChunk("queued-audio")

      flush()
      expect(webSockets).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

      flush()
      expect(webSockets).toHaveLength(2)
      const secondSocket = openSocket(1, true)

      const reconnectURL = new URL(secondSocket.url)

      flush()
      expect(reconnectURL.searchParams.get("resume_token")).toBe(
        "resume-token-1"
      )

      flush()
      expect(secondSocket.send).toHaveBeenCalledWith(
        JSON.stringify({ type: "audio", data: "queued-audio" })
      )

      flush()
      expect(liveMode().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("stops after five failed dials when a call never started", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()
      closeSocket(webSockets[0], 1006)

      for (let attempt = 0; attempt < 5; attempt += 1) {
        // The fifth try waits at most 4 seconds, well inside the dial timeout.
        await vi.advanceTimersByTimeAsync(4_000)
        flush()
        expect(webSockets).toHaveLength(attempt + 2)
        expect(liveMode().isActive()).toBe(true)
        expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
        closeSocket(webSockets.at(-1)!, 1006)
      }

      window.dispatchEvent(new Event("online"))
      document.dispatchEvent(new Event("visibilitychange"))
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      flush()

      expect(webSockets).toHaveLength(6)
      expect(liveMode().state()).toBe("idle")
      expect(liveMode().isActive()).toBe(false)
      expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()
      expect(notifyError).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  /** Fails every dial for a while, the way a phone does without signal. */
  async function loseSignalFor(ms: number): Promise<void> {
    const until = Date.now() + ms
    while (Date.now() < until) {
      const dials = webSockets.length
      await vi.advanceTimersByTimeAsync(1000)
      flush()
      if (webSockets.length > dials) closeSocket(webSockets.at(-1)!, 1006)
    }
  }

  it("brings a running call back after four minutes without signal", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      closeSocket(openSocket(), 1006)

      await loseSignalFor(4 * 60_000)
      expect(live().state()).toBe("reconnecting")
      expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
      expect(notifyError).not.toHaveBeenCalled()

      const dials = webSockets.length
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RESUME_DELAY_MS)
      flush()
      expect(webSockets).toHaveLength(dials + 1)
      expect(webSockets.at(-1)!.url).toContain("resume_token=resume-token-1")
      openSocket(dials, true)
      expect(live().state()).toBe("listening")

      // The next loss gets the whole window again.
      closeSocket(webSockets.at(-1)!, 1006)
      await loseSignalFor(4 * 60_000)
      expect(live().state()).toBe("reconnecting")
    } finally {
      vi.useRealTimers()
    }
  })

  it("ends a running call once the server no longer holds it", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      closeSocket(openSocket(), 1006)
      await loseSignalFor(
        LIVE_MODE_RESUME_WINDOW_MS + 2 * LIVE_MODE_MAX_RESUME_DELAY_MS
      )
      expect(live().state()).toBe("idle")
      expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()
      expect(notifyError).toHaveBeenCalledOnce()

      const dials = webSockets.length
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      expect(webSockets).toHaveLength(dials)
    } finally {
      vi.useRealTimers()
    }
  })

  it("dials again when a reconnect hangs without answering", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      closeSocket(openSocket(), 1006)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()
      expect(webSockets).toHaveLength(2)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS)
      flush()
      expect(webSockets[1].close).toHaveBeenCalledOnce()
      expect(live().state()).toBe("reconnecting")
      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RESUME_DELAY_MS)
      flush()
      expect(webSockets).toHaveLength(3)
      openSocket(2, true)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_RECONNECT_DIAL_TIMEOUT_MS)
      flush()
      expect(webSockets).toHaveLength(3)
      expect(live().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  function startHeartbeatSocket(): MockWebSocket {
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    receiveMessage(socket, {
      type: "session_started",
      sessionId: "live-session-1",
      resumeToken: "resume-token-1",
      resumed: false,
      heartbeat: true,
    })
    return socket
  }

  function pings(socket: MockWebSocket): number {
    return socket.send.mock.calls.filter(
      ([frame]) => JSON.parse(frame as string).type === "ping"
    ).length
  }

  it("reconnects when the server stops answering on an open socket", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = startHeartbeatSocket()

      // Answered pings keep a silent call on its connection.
      for (let tick = 0; tick < 12; tick += 1) {
        await vi.advanceTimersByTimeAsync(LIVE_MODE_HEARTBEAT_INTERVAL_MS)
        receiveMessage(socket, { type: "pong" })
      }
      expect(pings(socket)).toBe(12)
      expect(webSockets).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(
        LIVE_MODE_HEARTBEAT_TIMEOUT_MS + 2 * LIVE_MODE_HEARTBEAT_INTERVAL_MS
      )
      flush()
      expect(socket.close).toHaveBeenCalledOnce()
      expect(webSockets).toHaveLength(2)
      expect(webSockets[1].url).toContain("resume_token=resume-token-1")
      expect(live().isActive()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("asks again after the page slept instead of dropping the call", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = startHeartbeatSocket()
      await vi.advanceTimersByTimeAsync(LIVE_MODE_HEARTBEAT_INTERVAL_MS)
      expect(pings(socket)).toBe(1)

      vi.setSystemTime(Date.now() + 60_000)
      await vi.advanceTimersByTimeAsync(LIVE_MODE_HEARTBEAT_INTERVAL_MS)
      flush()
      expect(pings(socket)).toBe(2)
      expect(webSockets).toHaveLength(1)
      expect(live().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not ping a server that does not answer pings", async () => {
    vi.useFakeTimers()

    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      await vi.advanceTimersByTimeAsync(5 * LIVE_MODE_HEARTBEAT_TIMEOUT_MS)
      expect(pings(socket)).toBe(0)
      expect(webSockets).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(["live", "meeting"] as const)(
    "stops a legacy %s setup error before close can redial and recovers only on explicit retry",
    async (mode) => {
      vi.useFakeTimers()
      try {
        const live = renderLiveModeProvider()
        await (mode === "live"
          ? live().startLiveMode()
          : live().startMeetingMode())
        const socket = webSockets[0]
        socket.readyState = MockWebSocket.OPEN
        socket.onopen?.()
        const lateClose = socket.onclose!
        receiveMessage(socket, {
          type: "error",
          message: "failed to connect to voice service",
        })
        lateClose({ code: 1000 } as CloseEvent)
        window.dispatchEvent(new Event("online"))
        document.dispatchEvent(new Event("visibilitychange"))
        await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
        flush()

        expect(webSockets).toHaveLength(1)
        expect(live().isActive()).toBe(false)
        expect(mocks.audio.stopCapture).toHaveBeenCalledOnce()
        expect(mocks.camera.stopCamera).toHaveBeenCalledOnce()
        expect(socket.close).toHaveBeenCalledOnce()
        expect(notifyError).toHaveBeenCalledOnce()
        expect(toast.error).not.toHaveBeenCalled()

        // Simulate funds/service becoming available; a user gesture starts a
        // fresh session, without replaying audio or a resume token.
        const options = vi.mocked(notifyError).mock.calls[0][2]!
        options.onRetry!()
        await vi.advanceTimersByTimeAsync(0)
        flush()
        expect(webSockets).toHaveLength(2)
        expect(
          new URL(webSockets[1].url).searchParams.has("resume_token")
        ).toBe(false)
        expect(new URL(webSockets[1].url).searchParams.get("mode")).toBe(
          mode === "meeting" ? "meeting" : null
        )
        openSocket(1)
        expect(live().state()).toBe("listening")
        expect(webSockets[1].send).not.toHaveBeenCalledWith(
          expect.stringContaining('"type":"audio"')
        )
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it("preserves machine error fields and transcripts without displaying raw server errors", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "transcript",
      role: "user",
      text: "Keep this transcript",
    })
    const failure = {
      type: "error",
      code: "payment_required",
      action: "add_credits",
      retryable: false,
      ref: "live-error-ref",
      message: "PRIVATE SQLSTATE DQ001 reserved or exhausted",
    }
    receiveMessage(socket, failure)
    expect(live().isActive()).toBe(false)
    expect(live().transcripts()[0].text).toBe("Keep this transcript")
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining(failure),
      expect.any(Function),
      expect.objectContaining({ onRetry: expect.any(Function) })
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("keeps a coalesced retry action usable after a second failed attempt", async () => {
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      receiveMessage(webSockets[0], { type: "error" })
      const retry = vi.mocked(notifyError).mock.calls[0][2]!.onRetry!
      retry()
      await vi.advanceTimersByTimeAsync(0)
      receiveMessage(webSockets[1], { type: "error" })
      // The inbox coalesces matching failures for 30 seconds, retaining the
      // first action. It must still work after this second rejection.
      retry()
      await vi.advanceTimersByTimeAsync(0)
      expect(webSockets).toHaveLength(3)
      openSocket(2)
      expect(live().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("files safe recovery copy in the real drawer and retries through its action", async () => {
    const { notifyError: realNotifyError } = await vi.importActual<
      typeof import("@/lib/errors/notifyError")
    >("@/lib/errors/notifyError")
    const {
      notificationList,
      resetNotificationsForTest,
      runNotificationAction,
    } = await import("@/components/notifications/notificationList")
    resetNotificationsForTest()
    vi.mocked(notifyError).mockImplementation(realNotifyError)
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      receiveMessage(webSockets[0], {
        type: "error",
        ref: "live-drawer-test",
        message: "PRIVATE SQLSTATE DQ001 reserved or exhausted",
      })
      flush()
      const [entry] = notificationList()
      expect(entry.title).toBe("Live Mode disconnected")
      expect(entry.body).toContain("Automatic retries have stopped")
      expect(entry.body).not.toMatch(/PRIVATE|SQLSTATE|exhausted/)
      expect(entry.error?.ref).toBe("live-drawer-test")
      expect(entry.feedback?.actions).toContainEqual(
        expect.objectContaining({ id: "primary", label: "Try again" })
      )
      await runNotificationAction(entry.id, "primary")
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(webSockets).toHaveLength(2)
      openSocket(1)
      expect(live().state()).toBe("listening")
    } finally {
      resetNotificationsForTest()
      flush()
      vi.useRealTimers()
    }
  })

  // DITTO-1912: a held wallet is told to wait, never to buy credits, makes
  // one admission attempt, and recovers through the drawer's Try again.
  it("files held-funds copy without redialing and retries only from the drawer", async () => {
    const { notifyError: realNotifyError } = await vi.importActual<
      typeof import("@/lib/errors/notifyError")
    >("@/lib/errors/notifyError")
    const {
      notificationList,
      resetNotificationsForTest,
      runNotificationAction,
    } = await import("@/components/notifications/notificationList")
    resetNotificationsForTest()
    vi.mocked(notifyError).mockImplementation(realNotifyError)
    vi.useFakeTimers()
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      receiveMessage(webSockets[0], {
        type: "error",
        code: "wallet_funds_reserved",
        status: 409,
        action: "wait",
        retryable: true,
        retryAfterMs: 30000,
        ref: "live-held-funds",
        message: "PRIVATE SQLSTATE DQ001 reserved or exhausted",
      })
      flush()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(webSockets).toHaveLength(1)
      const [entry] = notificationList()
      expect(entry.body).toContain("Try again in a moment")
      expect(entry.body).not.toMatch(/PRIVATE|SQLSTATE|out of credits/i)
      expect(entry.feedback?.actions).toContainEqual(
        expect.objectContaining({ id: "primary", label: "Try again" })
      )
      await runNotificationAction(entry.id, "primary")
      await vi.advanceTimersByTimeAsync(0)
      flush()
      expect(webSockets).toHaveLength(2)
      openSocket(1)
      expect(live().state()).toBe("listening")
    } finally {
      resetNotificationsForTest()
      flush()
      vi.useRealTimers()
    }
  })

  it("redials the called agent from a failure notification in another thread, never after disposal", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    receiveMessage(webSockets[0], { type: "error" })
    const retry = vi.mocked(notifyError).mock.calls[0][2]!.onRetry!
    mocks.activeThreadId.mockReturnValue("another-thread")
    retry()
    await vi.waitFor(() => expect(webSockets).toHaveLength(2))
    expect(new URL(webSockets[1].url).searchParams.get("session_id")).toBe(
      "thread-42"
    )
    live().stopLiveMode()
    flush()
    cleanup()
    flush()
    retry()
    await Promise.resolve()
    expect(webSockets).toHaveLength(2)
  })

  describe("call stays with the agent it was started on (DITTO-1898)", () => {
    it("binds the call to the thread on screen when Call was pressed, not one opened during setup", async () => {
      const consent = deferred<boolean>()
      mocks.ensureAIDataConsent.mockReturnValueOnce(consent.promise)
      const live = renderLiveModeProvider()
      const starting = live().startLiveMode()
      // The user opens agent B while the consent/mic prompt is up.
      mocks.activeThreadId.mockReturnValue("thread-b")
      consent.resolve(true)
      await starting
      flush()

      expect(live().callThreadId()).toBe("thread-42")
      expect(new URL(webSockets[0].url).searchParams.get("session_id")).toBe(
        "thread-42"
      )
    })

    it("keeps the session on agent A while the user views agent B", async () => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSocket()
      expect(live().callThreadId()).toBe("thread-42")
      expect(live().callStartedAt()).toEqual(expect.any(Number))

      mocks.activeThreadId.mockReturnValue("thread-b")
      flush()

      expect(live().isActive()).toBe(true)
      expect(live().callThreadId()).toBe("thread-42")
      expect(webSockets).toHaveLength(1)
      expect(socket.close).not.toHaveBeenCalled()
    })

    it("reconnects to agent A after a drop while agent B is on screen", async () => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const first = openSocket()
      mocks.activeThreadId.mockReturnValue("thread-b")
      first.readyState = MockWebSocket.CLOSED
      first.onclose?.({ code: 1006, reason: "" } as CloseEvent)
      flush()
      window.dispatchEvent(new Event("online"))
      await vi.waitFor(() => expect(webSockets).toHaveLength(2))

      const url = new URL(webSockets[1].url)
      expect(url.searchParams.get("session_id")).toBe("thread-42")
      expect(live().callThreadId()).toBe("thread-42")
    })

    it("refreshes agent A's history when a call ends from agent B", async () => {
      const invalidate = vi.spyOn(queryClient, "invalidateQueries")
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      openSocket()
      mocks.activeThreadId.mockReturnValue("thread-b")
      invalidate.mockClear()

      live().stopLiveMode()
      flush()

      expect(live().callThreadId()).toBeUndefined()
      expect(live().callStartedAt()).toBeNull()
      const filters = invalidate.mock.calls.map(([filter]) => filter!)
      expect(filters.length).toBeGreaterThan(0)
      for (const filter of filters) {
        const matches = filter.predicate!
        expect(
          matches({
            queryKey: ["conversations", "user-1", "", "thread-42"],
          } as never)
        ).toBe(true)
        expect(
          matches({
            queryKey: ["conversations", "user-1", "", "thread-b"],
          } as never)
        ).toBe(false)
      }
    })

    it("keeps polling agent A's history for the summary after cleanup", async () => {
      vi.useFakeTimers()
      try {
        const invalidate = vi.spyOn(queryClient, "invalidateQueries")
        const live = renderLiveModeProvider()
        await live().startLiveMode()
        const socket = openSocket()
        // Enough of a call to be worth summarizing.
        vi.advanceTimersByTime(MIN_SUMMARIZABLE_LIVE_SESSION_MS + 1000)
        receiveMessage(socket, {
          type: "transcript",
          role: "user",
          text: "Please plan the release checklist for Friday.",
        })
        mocks.activeThreadId.mockReturnValue("thread-b")
        live().stopLiveMode()
        flush()
        expect(live().isSummarizing()).toBe(true)
        invalidate.mockClear()

        vi.advanceTimersByTime(2500)
        const polls = invalidate.mock.calls.map(([filter]) => filter!)
        expect(polls.length).toBeGreaterThan(0)
        for (const filter of polls) {
          expect(
            filter.predicate!({
              queryKey: ["conversations", "user-1", "", "thread-42"],
            } as never)
          ).toBe(true)
          expect(
            filter.predicate!({
              queryKey: ["conversations", "user-1", "", "main"],
            } as never)
          ).toBe(false)
        }
      } finally {
        vi.useRealTimers()
      }
    })

    it("records the graph the call was started in", async () => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      expect(live().callGraph()).toEqual({ alias: "main", kgID: "" })
      live().stopLiveMode()
      flush()
      expect(live().callGraph()).toBeUndefined()
    })

    it("restarts a lost call with the same agent", async () => {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      openSocket()
      mocks.activeThreadId.mockReturnValue("thread-b")
      await live().restartLiveMode()
      flush()

      expect(webSockets).toHaveLength(2)
      expect(new URL(webSockets[1].url).searchParams.get("session_id")).toBe(
        "thread-42"
      )
      expect(live().callThreadId()).toBe("thread-42")
    })
  })

  it("counts foreground dials while a call has not started yet", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    closeSocket(webSockets[0], 1006)
    // Visibility/online retries can skip backoff, but never the dial limit.
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(live().isActive()).toBe(true)
      window.dispatchEvent(new Event("online"))
      await Promise.resolve()
      flush()
      const socket = webSockets.at(-1)!
      socket.readyState = MockWebSocket.OPEN
      socket.onopen?.()
      closeSocket(socket, 1006)
    }
    expect(webSockets).toHaveLength(6)
    expect(live().isActive()).toBe(false)
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it("retries a normal close when no terminal session message was received", async () => {
    vi.useFakeTimers()

    try {
      const liveMode = renderLiveModeProvider()
      await liveMode().startLiveMode()

      closeSocket(openSocket(), 1000)

      flush()
      expect(liveMode().state()).toBe("reconnecting")

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

      flush()
      expect(webSockets).toHaveLength(2)

      flush()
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
      flush()

      receiveMessage(socket, {
        type: "session_started",
        sessionId: "legacy-live-session",
      })
      flush()

      closeSocket(socket, 1006)

      flush()
      expect(liveMode().state()).toBe("resume_unavailable")

      flush()
      expect(liveMode().isActive()).toBe(true)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MAX_RECONNECT_DELAY_MS)
      flush()

      flush()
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
      flush()

      flush()
      expect(webSockets).toHaveLength(1)

      Object.defineProperty(navigator, "onLine", {
        configurable: true,
        value: true,
      })
      window.dispatchEvent(new Event("online"))
      document.dispatchEvent(new Event("visibilitychange"))

      await vi.advanceTimersByTimeAsync(0)
      flush()

      flush()
      expect(webSockets).toHaveLength(2)

      flush()
      expect(webSockets[1].protocols).toContain("firebase-token.fresh-token")

      flush()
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
      flush()

      closeSocket(firstSocket, 1006)

      await vi.advanceTimersByTimeAsync(LIVE_MODE_MIN_RECONNECT_DELAY_MS)
      flush()

      const reconnectSocket = webSockets[1]
      reconnectSocket.readyState = MockWebSocket.OPEN
      reconnectSocket.onopen?.()
      flush()

      receiveMessage(reconnectSocket, {
        type: "resume_unavailable",
        message: "This live session can no longer be resumed.",
      })
      flush()

      flush()
      expect(liveMode().state()).toBe("resume_unavailable")

      flush()
      expect(liveMode().isActive()).toBe(true)

      flush()
      expect(liveMode().transcripts()[0]?.text).toBe("Can you still hear me?")

      flush()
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
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Here is the answer.",
    })
    flush()

    flush()
    expect(liveMode().state()).toBe("speaking")

    mocks.playbackHandlers?.onPlaybackEnd?.()
    flush()

    flush()
    expect(liveMode().state()).toBe("listening")
  })

  it("does not stop speaking when assistant transcript arrives before audio ends", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    const socket = openSocket()
    mocks.audio.isMuted.mockReturnValue(true)

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "Here is the answer.",
    })
    flush()

    flush()
    expect(liveMode().state()).toBe("speaking")
  })

  it("finishes audible speech before showing a queued tool call", async () => {
    const liveMode = renderLiveModeProvider()

    await liveMode().startLiveMode()

    const socket = openSocket()

    receiveMessage(socket, { type: "audio", data: "pcm-data" })
    flush()

    receiveMessage(socket, {
      type: "tool_call",
      id: "tool-1",
      name: "search_memories",
      args: { query: "release notes" },
    })
    flush()

    flush()
    expect(liveMode().state()).toBe("speaking")

    mocks.audio.isPlaying.mockReturnValue(false)
    mocks.playbackHandlers?.onPlaybackEnd?.()
    flush()

    flush()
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
      flush()

      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-1",
        result: "done",
      })
      flush()

      flush()
      expect(liveMode().state()).toBe("tool_calling")

      vi.advanceTimersByTime(700)
      flush()

      flush()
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
      flush()

      flush()
      expect(liveMode().pendingApproval()?.id).toBe("feedback-1")

      receiveMessage(socket, {
        type: "user_approval_resolved",
        id: "feedback-1",
        name: "file_feedback_for_team",
        status,
      })
      flush()

      flush()
      expect(liveMode().pendingApproval()).toBeNull()

      flush()
      expect(liveMode().approvalResolution()).toEqual({
        id: "feedback-1",
        name: "file_feedback_for_team",
        args: { title: "Voice feedback" },
        status,
      })

      flush()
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
      flush()

      flush()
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
      flush()

      receiveMessage(socket, {
        type: "user_approval_resolved",
        id: "feedback-dismiss",
        name: "file_feedback_for_team",
        status: "sent",
      })
      flush()

      await vi.advanceTimersByTimeAsync(
        LIVE_MODE_APPROVAL_RESOLUTION_DURATION_MS - 1
      )
      flush()

      flush()
      expect(liveMode().approvalResolution()?.status).toBe("sent")

      await vi.advanceTimersByTimeAsync(1)
      flush()

      flush()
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
    flush()

    liveMode().respondToApproval(true)
    flush()

    flush()
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "user_approval_response",
        id: "feedback-2",
        approved: true,
      })
    )

    flush()
    expect(liveMode().pendingApproval()).toBeNull()

    flush()
    expect(liveMode().approvalResolution()?.status).toBe("sending")

    flush()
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
    flush()

    flush()
    expect(liveMode().approvalResolution()?.status).toBe("sent")

    flush()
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
    flush()

    receiveMessage(socket, {
      type: "tool_result",
      id: "feedback-3",
      result: JSON.stringify({ reportId: "report-3", status: "new" }),
    })
    flush()

    flush()
    expect(liveMode().pendingApproval()).toBeNull()

    flush()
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
    flush()

    receiveMessage(socket, {
      type: "transcript",
      role: "assistant",
      text: "I found it.",
    })
    flush()

    flush()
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
      flush()

      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-1",
        result: "done",
      })
      flush()

      receiveMessage(socket, {
        type: "tool_call",
        id: "tool-2",
        name: "search_memories",
        args: {},
      })
      flush()

      flush()
      expect(liveMode().state()).toBe("tool_calling")

      vi.advanceTimersByTime(700)
      flush()

      flush()
      expect(liveMode().state()).toBe("tool_calling")

      receiveMessage(socket, {
        type: "tool_result",
        id: "tool-2",
        result: "done",
      })
      flush()

      vi.advanceTimersByTime(700)
      flush()

      flush()
      expect(liveMode().state()).toBe("listening")
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows each delegated task as one notification updated in place", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()

    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-1",
      status: "queued",
      name: "Wife",
      text: "Email Bob that I'm running late",
    })
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-1",
      status: "running",
      name: "Wife",
    })
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-1",
      status: "failed",
      name: "Wife",
      text: "HighLevel is not connected.",
    })
    // An unknown status is never rendered.
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-1",
      status: "exploded",
    })

    expect(toast.loading).toHaveBeenCalledTimes(2)
    expect(toast.loading).toHaveBeenLastCalledWith(
      "Wife is working on it",
      expect.objectContaining({
        id: "live-task:task-1",
        description: "Email Bob that I'm running late",
      })
    )
    expect(toast.error).toHaveBeenCalledOnce()
    expect(toast.error).toHaveBeenCalledWith(
      "Wife couldn’t do it",
      expect.objectContaining({
        id: "live-task:task-1",
        description: "HighLevel is not connected.",
      })
    )
    expect(live().delegatedTasks()).toEqual([
      {
        id: "task-1",
        status: "failed",
        agent: "Wife",
        text: "HighLevel is not connected.",
      },
    ])
  })

  it("surfaces voice_main_task handoff updates and replies in place", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()

    receiveMessage(socket, {
      type: "voice_main_task",
      id: "vmt-1",
      status: "queued",
      name: "Main Agent",
      text: "Check open PR status",
    })
    receiveMessage(socket, {
      type: "voice_main_task",
      id: "vmt-1",
      status: "running",
      name: "Main Agent",
    })
    receiveMessage(socket, {
      type: "voice_main_task",
      id: "vmt-1",
      status: "completed",
      name: "Main Agent",
      text: "All 3 PRs are green.",
    })

    expect(toast.loading).toHaveBeenCalledTimes(2)
    expect(toast.success).toHaveBeenCalledOnce()
    expect(toast.success).toHaveBeenCalledWith(
      "Main Agent finished",
      expect.objectContaining({
        id: "live-task:vmt-1",
        description: "All 3 PRs are green.",
      })
    )
    expect(live().delegatedTasks()).toEqual([
      {
        id: "vmt-1",
        status: "completed",
        agent: "Main Agent",
        text: "All 3 PRs are green.",
      },
    ])
  })

  it("dismisses a running delegated task's notification when the call ends", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-2",
      status: "running",
      name: "Wife",
    })
    live().stopLiveMode()
    flush()
    expect(toast.dismiss).toHaveBeenCalledWith("live-task:task-2")
    expect(live().delegatedTasks()).toEqual([])
  })

  it("routes a delegated card's tap through user_approval_response and reports server outcomes", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()

    receiveMessage(socket, {
      type: "user_approval_request",
      id: "11111111-aaaa-4bbb-8ccc-222222222222",
      name: "GMAIL_SEND_EMAIL",
      delegated: true,
      args: {
        taskId: "task-3",
        title: "Send an email — to bob@example.com",
        agent: "Wife",
      },
    })
    expect(live().pendingApproval()?.args.title).toBe(
      "Send an email — to bob@example.com"
    )

    live().respondToApproval(true)
    flush()
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "user_approval_response",
        id: "11111111-aaaa-4bbb-8ccc-222222222222",
        approved: true,
      })
    )
    // Only the server's resolution marks it done.
    expect(toast.success).not.toHaveBeenCalled()
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "11111111-aaaa-4bbb-8ccc-222222222222",
      status: "sent",
    })
    // The server's resolution keeps the delegated wording, not "Feedback sent".
    expect(toast.success).toHaveBeenCalledWith(
      "Done",
      expect.objectContaining({
        id: "live-approval:11111111-aaaa-4bbb-8ccc-222222222222",
      })
    )
    expect(toast.success).not.toHaveBeenCalledWith(
      "Feedback sent",
      expect.anything()
    )
  })

  it("settles a delegated card that needs one more confirmation instead of leaving it sending", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "approval-confirm",
      name: "GMAIL_DELETE_THREAD",
      delegated: true,
      args: { title: "Delete a thread", agent: "Wife" },
    })
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-confirm",
      status: "awaiting_confirmation",
    })
    expect(live().pendingApproval()).toBeNull()
    expect(live().approvalResolution()?.status).toBe("awaiting_confirmation")
    expect(toast.info).toHaveBeenCalledWith(
      "Confirm it in the chat",
      expect.objectContaining({
        description: "One more confirmation is needed before it runs.",
      })
    )
  })

  it("re-opens a delegated card whose answer was not recorded instead of showing a failure", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "approval-retry",
      name: "GMAIL_SEND_EMAIL",
      delegated: true,
      args: { title: "Send an email", agent: "Wife" },
    })
    live().respondToApproval(true)
    flush()
    expect(live().pendingApproval()).toBeNull()
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-retry",
      status: "not_recorded",
    })
    expect(live().pendingApproval()?.id).toBe("approval-retry")
    expect(live().pendingApproval()?.delegated).toBe(true)
    expect(live().approvalResolution()).toBeNull()
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(
      "Your answer wasn’t recorded",
      expect.objectContaining({
        id: "live-approval-retry:approval-retry",
        description: "Nothing changed. Try again, or answer it in the chat.",
      })
    )
    // Clearing the resolution dismisses only the pending receipt, never the
    // warning just shown.
    expect(toast.dismiss).not.toHaveBeenCalledWith(
      "live-approval-retry:approval-retry"
    )
  })

  it("never treats a tool argument as the server's delegated marker", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_request",
      id: "feedback-spoof",
      name: "file_feedback_for_team",
      args: { delegated: true, title: "Feedback" },
    })
    expect(live().pendingApproval()?.delegated).toBeUndefined()
  })

  it("does not offer a retry when no card could be restored", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "user_approval_resolved",
      id: "approval-gone",
      status: "not_recorded",
    })
    expect(live().pendingApproval()).toBeNull()
    expect(toast.warning).toHaveBeenCalledWith(
      "Your answer wasn’t recorded",
      expect.objectContaining({
        description: "Nothing changed. You can answer it in the chat.",
      })
    )
  })

  it("keeps a task's request text, agent name and identity across updates", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-old",
      status: "queued",
      name: "Wife",
      text: "Book the dentist",
    })
    // Five newer tasks push it out of the visible list.
    for (let i = 0; i < 5; i++) {
      receiveMessage(socket, {
        type: "delegated_task",
        id: `task-new-${i}`,
        status: "queued",
        name: "Wife",
        text: `Task ${i}`,
      })
    }
    expect(
      live()
        .delegatedTasks()
        .some((task) => task.id === "task-old")
    ).toBe(false)
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-old",
      status: "canceled",
      name: "Wife",
    })
    expect(toast.info).toHaveBeenCalledWith(
      "Wife’s task was canceled",
      expect.objectContaining({
        id: "live-task:task-old",
        description: "Book the dentist",
      })
    )
    // Two failed hand-offs without ids stay two separate notifications.
    receiveMessage(socket, {
      type: "delegated_task",
      status: "failed",
      name: "Wife",
      text: "Couldn't hand that to Wife.",
    })
    receiveMessage(socket, {
      type: "delegated_task",
      status: "failed",
      name: "Wife",
      text: "Couldn't hand that to Wife.",
    })
    const ids = vi
      .mocked(toast.error)
      .mock.calls.map((call) => (call[1] as { id: string }).id)
    expect(new Set(ids).size).toBe(2)
  })

  it("keeps a running task's request through a burst of settled tasks", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-active",
      status: "queued",
      name: "Wife",
      text: "Book the dentist",
    })
    for (let i = 0; i < 60; i++) {
      receiveMessage(socket, {
        type: "delegated_task",
        id: `task-done-${i}`,
        status: "queued",
        name: "Wife",
        text: `Request ${i}`,
      })
      receiveMessage(socket, {
        type: "delegated_task",
        id: `task-done-${i}`,
        status: "completed",
        name: "Wife",
        text: `Result ${i}`,
      })
    }
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-active",
      status: "running",
      name: "Wife",
    })
    expect(toast.loading).toHaveBeenLastCalledWith(
      "Wife is working on it",
      expect.objectContaining({
        id: "live-task:task-active",
        description: "Book the dentist",
      })
    )
  })

  it("keeps the request through an approval and a later text-less frame", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSocket()
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-held",
      status: "queued",
      name: "Wife",
      text: "Email Bob that I'm late",
    })
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-held",
      status: "awaiting_approval",
      name: "Wife",
      text: "Waiting for your approval.",
    })
    receiveMessage(socket, {
      type: "delegated_task",
      id: "task-held",
      status: "canceled",
      name: "Wife",
    })
    expect(toast.info).toHaveBeenLastCalledWith(
      "Wife’s task was canceled",
      expect.objectContaining({
        id: "live-task:task-held",
        description: "Email Bob that I'm late",
      })
    )
  })
})

describe("Live camera connection safety", () => {
  it("keeps Desktop calls connected without offering camera capture", async () => {
    mocks.isDesktop = true
    const live = renderLiveModeProvider()()
    await live.startLiveMode()
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    flush()

    expect(live.isActive()).toBe(true)
    expect(live.cameraAvailable()).toBe(false)
    await live.toggleCamera()
    await live.selectCamera("fixture-camera")
    await live.flipCamera()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
    expect(mocks.camera.selectCamera).not.toHaveBeenCalled()
    expect(mocks.camera.flipCamera).not.toHaveBeenCalled()
    expect(live.state()).toBe("listening")
  })

  it("reports a rejected camera acquisition once", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()

    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    flush()

    mocks.camera.startCamera.mockRejectedValueOnce(
      new DOMException("Camera stopped sharing", "NotReadableError")
    )
    await live.toggleCamera()

    flush()
    expect(toast.error).toHaveBeenCalledOnce()
  })

  it("explains why an unidentified camera cannot flip while sharing stays on", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()

    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    flush()

    mocks.camera.cameraOn.mockReturnValue(true)
    mocks.camera.flipCamera.mockRejectedValueOnce(
      new CameraCaptureError({
        reason: "unknown",
        title: "Camera switch unavailable",
        message:
          "This browser can't reliably switch cameras. Camera sharing is still on.",
        canOpenSettings: false,
      })
    )
    await live.flipCamera()

    flush()
    expect(toast.error).toHaveBeenCalledWith("Camera switch unavailable", {
      description: expect.stringContaining("Camera sharing is still on"),
    })

    flush()
    expect(mocks.camera.stopCamera).not.toHaveBeenCalled()
  })

  it("stops a camera or pending permission request even without a connected socket", async () => {
    const live = renderLiveModeProvider()()
    mocks.camera.cameraOn.mockReturnValue(true)
    mocks.camera.cameraBusy.mockReturnValue(true)

    flush()
    expect(live.cameraAvailable()).toBe(false)
    await live.toggleCamera()

    flush()
    expect(mocks.camera.stopCamera).toHaveBeenCalledOnce()

    flush()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
  })

  it("does not request camera permission until a live connection is established", async () => {
    const live = renderLiveModeProvider()()
    await live.toggleCamera()

    flush()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()
    await live.startLiveMode()

    await live.toggleCamera()

    flush()
    expect(mocks.camera.startCamera).not.toHaveBeenCalled()

    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    flush()

    await live.toggleCamera()

    flush()
    expect(mocks.camera.startCamera).toHaveBeenCalledOnce()
    live.stopLiveMode()
    flush()

    await live.toggleCamera()

    flush()
    expect(mocks.camera.startCamera).toHaveBeenCalledOnce()
  })

  it("drops disposable camera frames during backpressure and after a terminal provider error", async () => {
    const live = renderLiveModeProvider()()
    await live.startLiveMode()

    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({ type: "session_started" }),
    } as MessageEvent)
    flush()

    await live.toggleCamera()
    const options = mocks.camera.startCamera.mock.calls[0][0] as {
      onFrame: (data: string, mime: string) => void
      canSendFrame: () => boolean
    }
    socket.send.mockClear()
    options.onFrame("one", "image/jpeg")

    flush()
    expect(socket.send).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ type: "image", data: "one", mimeType: "image/jpeg" })
    )
    socket.bufferedAmount = 256 * 1024

    flush()
    expect(options.canSendFrame()).toBe(false)
    options.onFrame("drop", "image/jpeg")

    flush()
    expect(socket.send).toHaveBeenCalledOnce()
    socket.bufferedAmount = 0
    socket.onmessage?.({
      data: JSON.stringify({ type: "resume_unavailable" }),
    } as MessageEvent)
    flush()

    flush()
    expect(mocks.camera.stopCamera).toHaveBeenCalled()

    flush()
    expect(options.canSendFrame()).toBe(false)
    options.onFrame("stale", "image/jpeg")
    await live.selectCamera("back")
    await live.flipCamera()

    flush()
    expect(mocks.camera.selectCamera).not.toHaveBeenCalled()

    flush()
    expect(mocks.camera.flipCamera).not.toHaveBeenCalled()

    flush()
    expect(socket.send).toHaveBeenCalledOnce()
  })

  it("keeps the live session connected when camera mode is toggled on and off", async () => {
    let cameraActive = false
    let capturedCameraOptions:
      | {
          onFrame: (data: string, mime: string) => void
          canSendFrame: () => boolean
        }
      | undefined
    mocks.camera.cameraOn.mockImplementation(() => cameraActive)
    mocks.camera.startCamera.mockImplementation(async (opts: unknown) => {
      cameraActive = true
      capturedCameraOptions = opts as typeof capturedCameraOptions
    })
    mocks.camera.stopCamera.mockImplementation(() => {
      cameraActive = false
      capturedCameraOptions = undefined
    })

    const live = renderLiveModeProvider()()
    await live.startLiveMode()

    const audioHandlers = mocks.audio.startCapture.mock.calls[0][0] as {
      onAudioChunk: (base64: string) => void
    }
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({
        type: "session_started",
        sessionId: "live-video-toggle-1",
        resumeToken: "resume-token-video-toggle",
        resumed: false,
      }),
    } as MessageEvent)
    flush()

    socket.send.mockClear()

    // Toggle video on and emit a camera frame on the active socket.
    await live.toggleCamera()
    flush()
    expect(live.cameraOn()).toBe(true)
    expect(capturedCameraOptions?.canSendFrame()).toBe(true)
    capturedCameraOptions?.onFrame("frame-1", "image/jpeg")
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "image",
        data: "frame-1",
        mimeType: "image/jpeg",
      })
    )

    // Toggle video off: only camera capture stops; socket and audio stay active.
    await live.toggleCamera()
    flush()
    expect(live.cameraOn()).toBe(false)
    expect(mocks.camera.stopCamera).toHaveBeenCalledOnce()
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
    expect(socket.close).not.toHaveBeenCalled()
    expect(webSockets).toHaveLength(1)
    expect(live.isActive()).toBe(true)
    expect(live.state()).toBe("listening")

    // Continue audio and transcript traffic after video is turned off.
    audioHandlers.onAudioChunk("cGNt")
    live.sendText("still here")
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "audio", data: "cGNt" })
    )
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({ type: "text", text: "still here" })
    )

    socket.onmessage?.({
      data: JSON.stringify({
        type: "transcript",
        role: "assistant",
        text: "Still connected.",
      }),
    } as MessageEvent)
    socket.onmessage?.({
      data: JSON.stringify({ type: "audio", data: "YXVkaW8=" }),
    } as MessageEvent)
    flush()

    expect(live.transcripts()).toEqual([
      expect.objectContaining({ role: "assistant", text: "Still connected." }),
    ])
    expect(mocks.audio.playPCM).toHaveBeenCalledWith("YXVkaW8=")
    expect(live.state()).toBe("speaking")

    // Toggle video on and off a second time while speaking on the same connection.
    await live.toggleCamera()
    flush()
    expect(live.cameraOn()).toBe(true)
    expect(capturedCameraOptions?.canSendFrame()).toBe(true)
    capturedCameraOptions?.onFrame("frame-2", "image/jpeg")
    expect(socket.send).toHaveBeenCalledWith(
      JSON.stringify({
        type: "image",
        data: "frame-2",
        mimeType: "image/jpeg",
      })
    )
    await live.toggleCamera()
    flush()

    expect(live.cameraOn()).toBe(false)
    expect(mocks.camera.stopCamera).toHaveBeenCalledTimes(2)
    expect(mocks.audio.stopCapture).not.toHaveBeenCalled()
    expect(socket.close).not.toHaveBeenCalled()
    expect(webSockets).toHaveLength(1)
    expect(live.isActive()).toBe(true)
    expect(live.state()).toBe("speaking")

    mocks.playbackHandlers?.onPlaybackEnd?.()
    flush()
    expect(live.state()).toBe("listening")
  })
})

describe("live session lifecycle", () => {
  function openSession(): MockWebSocket {
    const socket = webSockets[0]
    socket.readyState = MockWebSocket.OPEN
    socket.onopen?.()
    flush()

    socket.onmessage?.({
      data: JSON.stringify({
        type: "session_started",
        sessionId: "live-session-1",
        resumeToken: "resume-token-1",
        resumed: false,
      }),
    } as MessageEvent)
    flush()

    return socket
  }

  it("clears the action caption when the session ends", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()

    openSession()

    live().setActionCaption("Opening Memory settings…")
    flush()

    flush()
    expect(live().actionCaption()).toBe("Opening Memory settings…")

    live().stopLiveMode()
    flush()

    flush()
    expect(live().isActive()).toBe(false)

    flush()
    expect(live().actionCaption()).toBeNull()
  })

  it("keeps live audio session alive across screen-off visibility transitions and handles lock-screen actions", async () => {
    mocks.liveAudioSession.prime.mockClear()
    mocks.liveAudioSession.start.mockClear()
    mocks.liveAudioSession.update.mockClear()
    mocks.liveAudioSession.ensureActive.mockClear()
    mocks.liveAudioSession.stop.mockClear()
    mocks.audio.preparePlayback.mockClear()
    mocks.audio.ensureActive.mockClear()
    mocks.audio.toggleMute.mockClear()

    const live = renderLiveModeProvider()
    await live().startLiveMode()
    openSession()

    expect(mocks.liveAudioSession.prime).toHaveBeenCalledOnce()
    expect(mocks.audio.preparePlayback).toHaveBeenCalledOnce()
    expect(mocks.liveAudioSession.start).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live",
    })

    // Screen turns off -> document becomes hidden; keepalive and AudioContexts
    // are immediately re-asserted rather than letting the call suspend.
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    })
    document.dispatchEvent(new Event("visibilitychange"))
    expect(mocks.liveAudioSession.ensureActive).toHaveBeenCalledTimes(1)
    expect(mocks.audio.ensureActive).toHaveBeenCalledTimes(1)

    // Native/OS audio interruption ends -> re-assert audio and session.
    mocks.liveAudioSessionCallbacks?.onInterruptionEnded?.()
    expect(mocks.liveAudioSession.ensureActive).toHaveBeenCalledTimes(2)
    expect(mocks.audio.ensureActive).toHaveBeenCalledTimes(2)

    // Lock-screen / notification Mute and End buttons drive the session.
    mocks.liveAudioSessionCallbacks?.onToggleMute()
    expect(mocks.audio.toggleMute).toHaveBeenCalledOnce()

    mocks.liveAudioSessionCallbacks?.onEndSession()
    flush()
    expect(live().isActive()).toBe(false)
    expect(mocks.liveAudioSession.stop).toHaveBeenCalled()
  })

  it("advertises delegated_task capability on WS connect and logs deduplicated warnings for unknown frames", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSession()

      const parsedUrl = new URL(socket.url)
      expect(parsedUrl.searchParams.get("client_caps")).toBe("delegated_task")

      const unknownEvent = {
        data: JSON.stringify({
          type: "future_rollout_frame",
          secretText: "should-not-be-logged",
        }),
      } as MessageEvent
      socket.onmessage?.(unknownEvent)
      socket.onmessage?.(unknownEvent)
      flush()

      const unknownWarnings = warnSpy.mock.calls.filter(
        (call) =>
          typeof call[0] === "string" &&
          call[0].includes("Ignored unknown server frame type")
      )
      expect(unknownWarnings).toHaveLength(1)
      expect(unknownWarnings[0]?.[1]).toMatchObject({
        type: "future_rollout_frame",
      })
      expect(JSON.stringify(unknownWarnings[0])).not.toContain(
        "should-not-be-logged"
      )

      live().stopLiveMode()
      flush()
    } finally {
      warnSpy.mockRestore()
    }
  })

  it("attaches desktop Computer Use on Ditto Desktop, runs client_tool_call, handles chat.emote, and upgrades/downgrades mid-call", async () => {
    const voice = vi.fn(async (_step: string) => ({
      ok: true as const,
      value: true,
    }))
    resetChatEmotes()
    const started = vi.fn(async () => ({ ok: true as const, value: true }))
    const stopped = vi.fn(async () => ({ ok: true as const, value: true }))
    const captureScreen = vi.fn(async () => ({
      ok: true as const,
      value: {
        data: "screen-jpg",
        mimeType: "image/jpeg",
        width: 1280,
        height: 720,
        display: { x: 0, y: 0, width: 1280, height: 720, scaleFactor: 2 },
      },
    }))
    const frontmost = vi.fn(async () => ({
      ok: true as const,
      value: { app: "Safari", title: "Docs", isDitto: false },
    }))
    const runComputerTool = vi.fn(async (name: string) => ({
      ok: true as const,
      value: { ok: true, result: { ran: name } },
    }))
    const openSetup = vi.fn(async () => ({ ok: true as const, value: true }))
    const revoke = vi.fn(async () => ({
      ok: true as const,
      value: {
        available: true,
        computer: {
          enabled: false,
          running: false,
          accessibility: false,
          screenRecording: false,
        },
        live: { active: false },
      },
    }))
    const prevDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      computerLive: {
        status: async () => ({ ok: true, value: {} as never }),
        setAvailable: async () => ({ ok: true, value: {} as never }),
        openSetup,
        revoke,
        liveToggle: async () => ({ ok: true, value: false }),
        liveStatus: async () => ({ ok: true, value: { active: false } }),
        liveStop: async () => ({ ok: true, value: true }),
        liveTokenReply: async () => ({ ok: true, value: true }),
        openVoiceSocket: (url, relay) => {
          const socket = new MockWebSocket(url)
          socket.onopen = () => relay("open")
          socket.onmessage = (event) =>
            relay("message", event.data, () =>
              voice(
                JSON.parse(event.data).type === "desktop_offer"
                  ? "offer"
                  : "accept"
              )
            )
          return {
            readyState: () => socket.readyState,
            bufferedAmount: () => 0,
            send: socket.send,
            close: socket.close,
          }
        },
        computerSessionStart: started,
        computerSessionStop: stopped,
        captureScreen,
        frontmost,
        runComputerTool,
        liveClientContext: () => {},
        onEvent: () => () => {},
      },
      clearAuthSession: async () => ({ ok: true }),
      openExternal: async () => ({ ok: true }),
      persistWindowStateForSmoke: async () => ({ ok: true }),
      onCommand: () => () => {},
    }

    try {
      setComputerLiveAvailable(true)
      setDesktopComputerEnabled(true)
      flush()

      const live = renderLiveModeProvider()
      await live().startLiveMode()
      const socket = openSession()

      expect(started).toHaveBeenCalledOnce()
      expect(new URL(socket.url).searchParams.get("client")).toBe(
        "ditto-desktop"
      )
      expect(live().desktopComputerActive()).toBe(true)

      // chat.emote frame updates Pixel's emotion store for the active call thread.
      socket.onmessage?.({
        data: JSON.stringify({
          type: "chat.emote",
          mood: "celebrate",
          phase: "response",
        }),
      } as MessageEvent)
      flush()
      expect(activeChatEmote("", "thread-42")?.mood).toBe("celebrate")

      // client_tool_call executes through the desktop bridge and responds with result.
      socket.onmessage?.({
        data: JSON.stringify({
          type: "client_tool_call",
          id: "dt-1",
          name: "computer_click",
          args: { x: 100, y: 200 },
        }),
      } as MessageEvent)
      await vi.waitFor(
        () => {
          expect(runComputerTool).toHaveBeenCalledWith("computer_click", {
            x: 100,
            y: 200,
          })
          expect(
            socket.send.mock.calls.some(([raw]) => {
              const msg = JSON.parse(String(raw))
              return (
                msg.type === "client_tool_result" &&
                msg.id === "dt-1" &&
                msg.ok === true
              )
            })
          ).toBe(true)
        },
        { timeout: 4000 }
      )

      // Disabling Computer Use mid-call downgrades cleanly to voice-only without ending the call.
      setDesktopComputerEnabled(false)
      flush()
      await vi.waitFor(() => {
        expect(stopped).toHaveBeenCalled()
        expect(webSockets).toHaveLength(2)
      })
      expect(new URL(webSockets[1].url).searchParams.has("client")).toBe(false)
      expect(live().isActive()).toBe(true)
      expect(live().desktopComputerActive()).toBe(false)

      // toggleDesktopComputer opens setup when disabled and surfaces failures via toast.
      await live().toggleDesktopComputer()
      expect(openSetup).toHaveBeenCalledOnce()

      openSetup.mockResolvedValueOnce({
        ok: false as const,
        code: "unavailable",
      } as never)
      await live().toggleDesktopComputer()
      expect(toast.error).toHaveBeenCalled()

      vi.mocked(toast.error).mockClear()
      openSetup.mockRejectedValueOnce(new Error("ipc boom"))
      await live().toggleDesktopComputer()
      expect(toast.error).toHaveBeenCalled()

      const voiceSocket = webSockets[1]
      voiceSocket.readyState = MockWebSocket.OPEN
      voiceSocket.onopen?.()
      const send = (type: string) =>
        voiceSocket.onmessage?.({
          data: JSON.stringify({ type }),
        } as MessageEvent)
      expect(
        new URL(voiceSocket.url).searchParams.get("client_caps")
      ).toContain("desktop_offer")
      send("session_started")
      flush()
      send("desktop_offer_accepted")
      expect(voice).not.toHaveBeenCalled()
      send("desktop_offer")
      await vi.waitFor(() => expect(voice).toHaveBeenCalledWith("offer"))
      send("desktop_offer_accepted")
      await vi.waitFor(() => expect(webSockets).toHaveLength(3))
      expect(voice).toHaveBeenCalledWith("accept")
      expect(new URL(webSockets[2].url).searchParams.get("client")).toBe(
        "ditto-desktop"
      )
      expect(live().desktopComputerActive()).toBe(true)
      live().stopLiveMode()
      flush()
    } finally {
      setComputerLiveAvailable(false)
      setDesktopComputerEnabled(false)
      window.dittoDesktop = prevDesktop
      resetChatEmotes()
      flush()
    }
  })

  it("applies Computer Use consent toggled while the live call is still connecting once connected", async () => {
    const started = vi.fn(async () => ({ ok: true as const, value: true }))
    const prevDesktop = window.dittoDesktop
    window.dittoDesktop = {
      platform: "electron",
      computerLive: {
        status: async () => ({ ok: true, value: {} as never }),
        setAvailable: async () => ({ ok: true, value: {} as never }),
        openSetup: async () => ({ ok: true, value: true }),
        revoke: async () => ({ ok: true, value: {} as never }),
        liveToggle: async () => ({ ok: true, value: false }),
        liveStatus: async () => ({ ok: true, value: { active: false } }),
        liveStop: async () => ({ ok: true, value: true }),
        liveTokenReply: async () => ({ ok: true, value: true }),
        computerSessionStart: started,
        computerSessionStop: async () => ({ ok: true, value: true }),
        captureScreen: async () => ({ ok: true, value: {} as never }),
        frontmost: async () => ({ ok: true, value: {} as never }),
        runComputerTool: async () => ({ ok: true, value: { ok: true } }),
        liveClientContext: () => {},
        onEvent: () => () => {},
      },
      clearAuthSession: async () => ({ ok: true }),
      openExternal: async () => ({ ok: true }),
      persistWindowStateForSmoke: async () => ({ ok: true }),
      onCommand: () => () => {},
    }

    try {
      setComputerLiveAvailable(true)
      setDesktopComputerEnabled(false)
      flush()

      const live = renderLiveModeProvider()
      await live().startLiveMode()
      expect(live().state()).toBe("connecting")
      expect(webSockets).toHaveLength(1)
      expect(new URL(webSockets[0].url).searchParams.has("client")).toBe(false)

      // Consent granted while still connecting must be applied once session_started arrives.
      setDesktopComputerEnabled(true)
      flush()
      openSession()

      await vi.waitFor(() => {
        expect(started).toHaveBeenCalledOnce()
        expect(webSockets).toHaveLength(2)
      })
      expect(new URL(webSockets[1].url).searchParams.get("client")).toBe(
        "ditto-desktop"
      )
      expect(live().desktopComputerActive()).toBe(true)

      live().stopLiveMode()
      flush()
    } finally {
      setComputerLiveAvailable(false)
      setDesktopComputerEnabled(false)
      window.dittoDesktop = prevDesktop
      flush()
    }
  })

  it("tracks call context snapshots, refresh requests, shown approval cards, and read-back acks", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSession()

    const snapshot = {
      generatedAt: "2026-12-02T10:00:00Z",
      activeT3Threads: [
        {
          id: "t3-1",
          title: "Voice coherence",
          status: "running",
          hostConnected: true,
          updatedAt: "2026-12-02T09:59:00Z",
        },
      ],
      pendingApprovals: [
        {
          id: "appr-1",
          toolName: "CALENDAR_CREATE_EVENT",
          action: "Create calendar event",
          target: "Dentist",
          status: "pending",
          tapOnly: false,
          createdAt: "2026-12-02T09:58:00Z",
        },
      ],
      lastReceipts: [],
    }
    socket.onmessage?.({
      data: JSON.stringify({ type: "call_context_snapshot", snapshot }),
    } as MessageEvent)
    flush()
    expect(live().callContextSnapshot()).toEqual(snapshot)

    socket.onmessage?.({
      data: JSON.stringify({
        type: "user_approval_request",
        id: "appr-send-1",
        name: "GMAIL_SEND_EMAIL",
        delegated: true,
        tapOnly: true,
        tapOnlyReason: "send",
        approvalAction: "Send an email",
        approvalTarget: "teammate@example.com",
        args: { title: "Send an email" },
      }),
    } as MessageEvent)
    flush()
    expect(live().pendingApproval()).toMatchObject({
      id: "appr-send-1",
      delegated: true,
      tapOnly: true,
      tapOnlyReason: "send",
      approvalAction: "Send an email",
      approvalTarget: "teammate@example.com",
    })

    socket.send.mockClear()
    live().refreshCallContext()
    live().reportShownApprovalCard("appr-1", true)
    live().reportApprovalReadBack("appr-1", "Create calendar event", "Dentist")
    live().reportShownApprovalCard("appr-1", false)

    const sent = socket.send.mock.calls.map(([raw]) =>
      JSON.parse(raw as string)
    )
    expect(sent).toEqual([
      { type: "refresh_context" },
      { type: "shown_approval_cards", cardIds: ["appr-1"] },
      {
        type: "approval_read_back",
        id: "appr-1",
        action: "Create calendar event",
        target: "Dentist",
      },
      { type: "shown_approval_cards", cardIds: [] },
    ])

    live().stopLiveMode()
    flush()
    expect(live().callContextSnapshot()).toBeNull()
  })

  it("emits approval_read_back once assistant transcript reads back exact action and target", async () => {
    const live = renderLiveModeProvider()
    await live().startLiveMode()
    const socket = openSession()

    socket.onmessage?.({
      data: JSON.stringify({
        type: "user_approval_request",
        id: "appr-cal-9",
        name: "CALENDAR_CREATE_EVENT",
        delegated: true,
        tapOnly: false,
        approvalAction: "Create calendar event",
        approvalTarget: "Dentist on Tuesday",
        args: { title: "Create calendar event — Dentist on Tuesday" },
      }),
    } as MessageEvent)
    flush()
    socket.send.mockClear()

    // Partial assistant transcript missing target must NOT emit approval_read_back.
    socket.onmessage?.({
      data: JSON.stringify({
        type: "transcript",
        role: "assistant",
        text: "I am ready to Create calendar event.",
      }),
    } as MessageEvent)
    flush()
    expect(socket.send).not.toHaveBeenCalled()

    // Completing the exact action and target emits approval_read_back exactly once.
    socket.onmessage?.({
      data: JSON.stringify({
        type: "transcript",
        role: "assistant",
        text: "It is for Dentist on Tuesday. Say approve to continue.",
      }),
    } as MessageEvent)
    flush()
    const sent = socket.send.mock.calls.map(([raw]) =>
      JSON.parse(raw as string)
    )
    expect(sent).toEqual([
      {
        type: "approval_read_back",
        id: "appr-cal-9",
        action: "Create calendar event",
        target: "Dentist on Tuesday",
      },
    ])

    // Subsequent assistant speech does not duplicate approval_read_back.
    socket.send.mockClear()
    socket.onmessage?.({
      data: JSON.stringify({
        type: "transcript",
        role: "assistant",
        text: "Create calendar event for Dentist on Tuesday.",
      }),
    } as MessageEvent)
    flush()
    expect(socket.send).not.toHaveBeenCalled()

    live().stopLiveMode()
    flush()
  })
})
