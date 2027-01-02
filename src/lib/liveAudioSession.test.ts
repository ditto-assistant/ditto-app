import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  isNative: false,
  isNativeIOS: false,
  isNativeAndroid: false,
  plugin: {
    start: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    addListener: vi.fn(),
  },
  listeners: new Map<string, (event: unknown) => void>(),
}))

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => mocks.plugin,
}))

vi.mock("@/lib/platform", () => ({
  isNativePlatform: () => mocks.isNative,
  isNativeIOSPlatform: () => mocks.isNativeIOS,
  isNativeAndroidPlatform: () => mocks.isNativeAndroid,
}))

import {
  createKeepaliveWavBytes,
  createLiveAudioSession,
} from "./liveAudioSession"

describe("createKeepaliveWavBytes", () => {
  it("produces a valid 2-second 8 kHz mono 16-bit PCM WAV with loop-seamless non-zero samples", () => {
    const bytes = createKeepaliveWavBytes()
    const view = new DataView(bytes.buffer)
    const header = String.fromCharCode(...bytes.slice(0, 4))
    const wave = String.fromCharCode(...bytes.slice(8, 12))
    const dataTag = String.fromCharCode(...bytes.slice(36, 40))

    expect(header).toBe("RIFF")
    expect(wave).toBe("WAVE")
    expect(dataTag).toBe("data")
    expect(view.getUint16(20, true)).toBe(1) // PCM
    expect(view.getUint16(22, true)).toBe(1) // mono
    expect(view.getUint32(24, true)).toBe(8000) // sample rate
    expect(view.getUint16(34, true)).toBe(16) // 16-bit
    expect(view.getUint32(40, true)).toBe(32000) // 2s * 8000 * 2 bytes
    expect(bytes.byteLength).toBe(32044)

    // First and last samples sit near zero crossing (no loop click) while
    // internal samples carry non-zero sub-audible energy.
    const first = view.getInt16(44, true)
    let peak = 0
    for (let i = 0; i < 16000; i++) {
      peak = Math.max(peak, Math.abs(view.getInt16(44 + i * 2, true)))
    }
    expect(first).toBe(0)
    expect(peak).toBeGreaterThanOrEqual(100)
    expect(peak).toBeLessThanOrEqual(250)
  })
})

describe("createLiveAudioSession", () => {
  let createdAudioElements: Array<{
    loop: boolean
    muted: boolean
    volume: number
    paused: boolean
    src: string
    play: ReturnType<typeof vi.fn>
    pause: ReturnType<typeof vi.fn>
    load: ReturnType<typeof vi.fn>
    setAttribute: ReturnType<typeof vi.fn>
    removeAttribute: ReturnType<typeof vi.fn>
  }>
  let mediaSessionHandlers: Map<string, (() => void) | null>
  let mockMediaSession: {
    metadata: unknown
    playbackState: string
    setActionHandler: ReturnType<typeof vi.fn>
    setMicrophoneActive: ReturnType<typeof vi.fn>
  }
  let mockAudioSession: { type: string }
  let lockReleases: Array<() => void>
  let lockRequests: ReturnType<typeof vi.fn>
  let createObjectURL: ReturnType<typeof vi.fn>
  let revokeObjectURL: ReturnType<typeof vi.fn>
  let originalCreateElement: typeof document.createElement

  beforeEach(() => {
    mocks.isNative = false
    mocks.isNativeIOS = false
    mocks.isNativeAndroid = false
    mocks.listeners.clear()
    mocks.plugin.start.mockReset().mockResolvedValue(undefined)
    mocks.plugin.update.mockReset().mockResolvedValue(undefined)
    mocks.plugin.stop.mockReset().mockResolvedValue(undefined)
    mocks.plugin.addListener
      .mockReset()
      .mockImplementation(
        async (eventName: string, cb: (event: unknown) => void) => {
          mocks.listeners.set(eventName, cb)
          return {
            remove: vi.fn(async () => {
              if (mocks.listeners.get(eventName) === cb) {
                mocks.listeners.delete(eventName)
              }
            }),
          }
        }
      )

    createdAudioElements = []
    originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      if (tag.toLowerCase() === "audio") {
        const el = {
          loop: false,
          preload: "",
          muted: false,
          volume: 1,
          paused: true,
          src: "",
          play: vi.fn(async () => {
            el.paused = false
          }),
          pause: vi.fn(() => {
            el.paused = true
          }),
          load: vi.fn(),
          setAttribute: vi.fn(),
          removeAttribute: vi.fn((attr: string) => {
            if (attr === "src") el.src = ""
          }),
        }
        createdAudioElements.push(el)
        return el as unknown as HTMLAudioElement
      }
      return originalCreateElement(tag)
    }) as typeof document.createElement)

    createObjectURL = vi.fn(() => "blob:keepalive-wav")
    revokeObjectURL = vi.fn()
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectURL,
    })
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    })

    mediaSessionHandlers = new Map()
    mockMediaSession = {
      metadata: null,
      playbackState: "none",
      setActionHandler: vi.fn(
        (action: string, handler: (() => void) | null) => {
          mediaSessionHandlers.set(action, handler)
        }
      ),
      setMicrophoneActive: vi.fn(),
    }
    Object.defineProperty(navigator, "mediaSession", {
      configurable: true,
      value: mockMediaSession,
    })

    mockAudioSession = { type: "auto" }
    Object.defineProperty(navigator, "audioSession", {
      configurable: true,
      value: mockAudioSession,
    })

    lockReleases = []
    lockRequests = vi.fn(
      (_name: string, callback: () => Promise<void>) =>
        new Promise<void>((resolve) => {
          void callback().then(() => {
            lockReleases.push(() => {})
            resolve()
          })
        })
    )
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: lockRequests },
    })

    Object.defineProperty(globalThis, "MediaMetadata", {
      configurable: true,
      value: class MockMediaMetadata {
        title: string
        artist: string
        album: string
        artwork: unknown
        constructor(init: {
          title?: string
          artist?: string
          album?: string
          artwork?: unknown
        }) {
          this.title = init.title ?? ""
          this.artist = init.artist ?? ""
          this.album = init.album ?? ""
          this.artwork = init.artwork ?? []
        }
      },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("activates web keepalive audio, audioSession, MediaSession, and Web Lock on web/PWA and cleans up on stop", async () => {
    const onToggleMute = vi.fn()
    const onEndSession = vi.fn()
    const session = createLiveAudioSession({ onToggleMute, onEndSession })

    session.prime()
    expect(createdAudioElements).toHaveLength(1)
    expect(createdAudioElements[0].loop).toBe(true)
    expect(createdAudioElements[0].play).toHaveBeenCalledOnce()
    expect(mockAudioSession.type).toBe("play-and-record")

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(lockRequests).toHaveBeenCalledWith(
      "ditto-live-mode-session",
      expect.any(Function)
    )
    expect(mockMediaSession.playbackState).toBe("playing")
    expect(mockMediaSession.setMicrophoneActive).toHaveBeenCalledWith(true)
    expect(
      (mockMediaSession.metadata as { title: string; artist: string }).title
    ).toBe("Ditto Live")

    // Lock-screen pause mutes rather than killing the session and keeps audio playing.
    createdAudioElements[0].paused = true
    mediaSessionHandlers.get("pause")?.()
    expect(onToggleMute).toHaveBeenCalledTimes(1)
    expect(createdAudioElements[0].play).toHaveBeenCalledTimes(2)

    // Lock-screen togglemicrophone & hangup dispatch callbacks.
    mediaSessionHandlers.get("togglemicrophone")?.()
    expect(onToggleMute).toHaveBeenCalledTimes(2)
    mediaSessionHandlers.get("hangup")?.()
    expect(onEndSession).toHaveBeenCalledTimes(1)

    // ensureActive resumes keepalive audio if the browser paused it on screen lock.
    createdAudioElements[0].paused = true
    session.ensureActive()
    expect(createdAudioElements[0].play).toHaveBeenCalledTimes(3)

    await session.stop()
    expect(createdAudioElements[0].pause).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:keepalive-wav")
    expect(mockAudioSession.type).toBe("auto")
    expect(mockMediaSession.playbackState).toBe("none")
    expect(mockMediaSession.metadata).toBeNull()
    expect(mediaSessionHandlers.get("hangup")).toBeNull()
    expect(lockReleases).toHaveLength(1)
  })

  it("uses DittoLiveAudioSession on native iOS without competing web keepalive audio or MediaSession", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const onToggleMute = vi.fn()
    const onEndSession = vi.fn()
    const onInterruptionEnded = vi.fn()

    const session = createLiveAudioSession({
      onToggleMute,
      onEndSession,
      onInterruptionEnded,
    })

    session.prime()
    expect(createdAudioElements).toHaveLength(0)
    expect(mockAudioSession.type).toBe("auto")

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(mocks.plugin.start).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })
    expect(mockMediaSession.setActionHandler).not.toHaveBeenCalled()
    expect(mockAudioSession.type).toBe("auto")

    session.ensureActive()
    expect(mockAudioSession.type).toBe("auto")

    session.update({
      title: "Ditto Live",
      status: "Speaking",
      muted: false,
      mode: "live",
    })
    expect(mocks.plugin.update).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Speaking",
      muted: false,
      mode: "live",
    })

    mocks.listeners.get("action")?.({ action: "toggleMute" })
    expect(onToggleMute).toHaveBeenCalledOnce()
    mocks.listeners.get("interruption")?.({
      state: "ended",
      shouldResume: false,
    })
    expect(onInterruptionEnded).toHaveBeenCalledWith({ shouldResume: false })
    mocks.listeners.get("interruption")?.({
      state: "ended",
      shouldResume: true,
    })
    expect(onInterruptionEnded).toHaveBeenLastCalledWith({ shouldResume: true })
    mocks.listeners.get("action")?.({ action: "endSession" })
    expect(onEndSession).toHaveBeenCalledOnce()

    await session.stop()
    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
    expect(mocks.listeners.size).toBe(0)
    expect(mockAudioSession.type).toBe("auto")
  })

  it("removes the registered action listener if interruption listener registration fails", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const removeActionListener = vi.fn(async () => {})
    mocks.plugin.addListener
      .mockReset()
      .mockImplementationOnce(async () => ({ remove: removeActionListener }))
      .mockImplementationOnce(async () => {
        throw new Error("interruption registration failed")
      })

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(removeActionListener).toHaveBeenCalledOnce()
    expect(mocks.plugin.start).not.toHaveBeenCalled()
  })

  it("flushes native state updates received while native start is still in flight", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const startCalled = Promise.withResolvers<void>()
    const finishStart = Promise.withResolvers<void>()
    mocks.plugin.start.mockImplementationOnce(() => {
      startCalled.resolve()
      return finishStart.promise
    })

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const startPromise = session.start({
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live",
    })

    await startCalled.promise
    session.update({
      title: "Ditto Live",
      status: "Listening",
      muted: true,
      mode: "live",
    })
    expect(mocks.plugin.update).not.toHaveBeenCalled()

    finishStart.resolve()
    await startPromise

    expect(mocks.plugin.update).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Listening",
      muted: true,
      mode: "live",
    })
  })

  it("does not let a stale stop tear down a retried native session started while removing listeners", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const removeCalled = Promise.withResolvers<void>()
    const finishRemove = Promise.withResolvers<void>()
    const slowRemove = vi.fn(() => {
      removeCalled.resolve()
      return finishRemove.promise
    })
    mocks.plugin.addListener
      .mockReset()
      .mockImplementationOnce(async () => ({ remove: slowRemove }))
      .mockImplementationOnce(async () => ({ remove: vi.fn(async () => {}) }))
      .mockImplementation(async () => ({ remove: vi.fn(async () => {}) }))

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    const stopPromise = session.stop()
    await removeCalled.promise

    const restartPromise = session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    finishRemove.resolve()
    await Promise.all([stopPromise, restartPromise])

    expect(mocks.plugin.stop).not.toHaveBeenCalled()
    expect(mocks.plugin.start).toHaveBeenCalledTimes(2)
  })

  it("does not let a stale native start tear down a newer active session or its listeners", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const firstStartCalled = Promise.withResolvers<void>()
    const finishFirstStart = Promise.withResolvers<void>()
    const firstActionRemove = vi.fn(async () => {})
    const firstInterruptionRemove = vi.fn(async () => {})
    const secondActionRemove = vi.fn(async () => {})
    const secondInterruptionRemove = vi.fn(async () => {})

    mocks.plugin.addListener
      .mockReset()
      .mockImplementationOnce(async () => ({ remove: firstActionRemove }))
      .mockImplementationOnce(async () => ({ remove: firstInterruptionRemove }))
      .mockImplementationOnce(async () => ({ remove: secondActionRemove }))
      .mockImplementationOnce(async () => ({
        remove: secondInterruptionRemove,
      }))

    mocks.plugin.start
      .mockReset()
      .mockImplementationOnce(() => {
        firstStartCalled.resolve()
        return finishFirstStart.promise
      })
      .mockResolvedValueOnce(undefined)

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const firstStart = session.start({
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live",
    })
    await firstStartCalled.promise

    await session.stop()
    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    finishFirstStart.resolve()
    await firstStart

    expect(mocks.plugin.stop).not.toHaveBeenCalled()
    expect(firstActionRemove).toHaveBeenCalled()
    expect(firstInterruptionRemove).toHaveBeenCalled()
    expect(secondActionRemove).not.toHaveBeenCalled()
    expect(secondInterruptionRemove).not.toHaveBeenCalled()
  })

  it("flushes startup updates even when the caller mutates and reuses the same state object", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const startCalled = Promise.withResolvers<void>()
    const finishStart = Promise.withResolvers<void>()
    mocks.plugin.start.mockImplementationOnce(() => {
      startCalled.resolve()
      return finishStart.promise
    })

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const state = {
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live" as const,
    }
    const startPromise = session.start(state)
    await startCalled.promise

    state.status = "Muted"
    state.muted = true
    session.update(state)

    finishStart.resolve()
    await startPromise

    expect(mocks.plugin.update).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Muted",
      muted: true,
      mode: "live",
    })
  })

  it("falls back to web keepalive audio and MediaSession controls on native iOS when DittoLiveAudioSession.start rejects", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.plugin.start.mockRejectedValueOnce(
      new Error("AVAudioPlayer failed to start")
    )

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(createdAudioElements).toHaveLength(1)
    expect(createdAudioElements[0].play).toHaveBeenCalledOnce()
    expect(mockMediaSession.playbackState).toBe("playing")
    expect(mockMediaSession.setActionHandler).toHaveBeenCalledWith(
      "togglemicrophone",
      expect.any(Function)
    )
    expect(mockMediaSession.setActionHandler).toHaveBeenCalledWith(
      "hangup",
      expect.any(Function)
    )

    await session.stop()
    expect(createdAudioElements[0].pause).toHaveBeenCalledOnce()
    expect(mockMediaSession.playbackState).toBe("none")
    expect(mediaSessionHandlers.get("hangup")).toBeNull()
  })

  it("stops the native session when the call ends while a rejected native start is pending (DITTO-3194)", async () => {
    mocks.isNative = true
    mocks.isNativeAndroid = true
    const startCalled = Promise.withResolvers<void>()
    const nativeStart = Promise.withResolvers<void>()
    mocks.plugin.start.mockImplementationOnce(() => {
      startCalled.resolve()
      return nativeStart.promise
    })
    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const started = session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })
    await startCalled.promise
    expect(mocks.plugin.start).toHaveBeenCalledOnce()
    await session.stop()
    expect(mocks.plugin.stop).not.toHaveBeenCalled()

    nativeStart.reject(new Error("ForegroundServiceStartNotAllowedException"))
    await started

    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
  })

  it("keeps web keepalive audio running on native Android while letting the native foreground service own notification controls", async () => {
    mocks.isNative = true
    mocks.isNativeAndroid = true
    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(createdAudioElements).toHaveLength(1)
    expect(createdAudioElements[0].play).toHaveBeenCalledOnce()
    expect(mocks.plugin.start).toHaveBeenCalledOnce()
    expect(mockMediaSession.setActionHandler).not.toHaveBeenCalled()

    await session.stop()
    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
    expect(createdAudioElements[0].pause).toHaveBeenCalledOnce()
  })

  it("stops a late stale native start when the newer session fell back to web (TLA+ invNoDualNativeAndWebSession)", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const firstStartCalled = Promise.withResolvers<void>()
    const finishFirstStart = Promise.withResolvers<void>()
    mocks.plugin.start
      .mockReset()
      .mockImplementationOnce(() => {
        firstStartCalled.resolve()
        return finishFirstStart.promise
      })
      .mockRejectedValueOnce(new Error("native start failed"))

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const first = session.start({
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live",
    })
    await firstStartCalled.promise

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })
    expect(mockMediaSession.playbackState).toBe("playing")

    finishFirstStart.resolve()
    await first

    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
  })

  it("stops the prior native service and avoids dual native/web updates when a restart fails (TLA+ invNoContradictoryNativeFlags)", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.plugin.start
      .mockReset()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("native restart failed"))

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    await session.start({
      title: "Ditto Live",
      status: "Reconnecting",
      muted: false,
      mode: "live",
    })

    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
    expect(mockMediaSession.playbackState).toBe("playing")

    mocks.plugin.update.mockClear()
    session.update({
      title: "Ditto Live",
      status: "Muted",
      muted: true,
      mode: "live",
    })
    expect(mocks.plugin.update).not.toHaveBeenCalled()
  })

  it("does not drop native stop when two stop calls overlap during listener removal (TLA+ invNoOrphanedNativeServiceWhenIdle)", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const removeCalled = Promise.withResolvers<void>()
    const finishRemove = Promise.withResolvers<void>()
    mocks.plugin.addListener
      .mockReset()
      .mockImplementationOnce(async () => ({
        remove: vi.fn(() => {
          removeCalled.resolve()
          return finishRemove.promise
        }),
      }))
      .mockImplementationOnce(async () => ({ remove: vi.fn(async () => {}) }))

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    const stop1 = session.stop()
    await removeCalled.promise
    const stop2 = session.stop()
    finishRemove.resolve()
    await Promise.all([stop1, stop2])

    expect(mocks.plugin.stop).toHaveBeenCalledOnce()
  })

  it("clears prior web fallback keepalive and MediaSession when a retry succeeds natively (TLA+ invNoDualNativeAndWebSession)", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    mocks.plugin.start
      .mockReset()
      .mockRejectedValueOnce(new Error("transient native error"))
      .mockResolvedValueOnce(undefined)

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })
    expect(createdAudioElements).toHaveLength(1)
    expect(mockMediaSession.playbackState).toBe("playing")

    await session.start({
      title: "Ditto Live",
      status: "Listening",
      muted: false,
      mode: "live",
    })

    expect(createdAudioElements[0].pause).toHaveBeenCalledOnce()
    expect(mockMediaSession.playbackState).toBe("none")
    expect(mediaSessionHandlers.get("hangup")).toBeNull()
  })

  it("re-syncs latest state when an older native start resolves after a newer start already succeeded (TLA+ invNativeStateUpToDate)", async () => {
    mocks.isNative = true
    mocks.isNativeIOS = true
    const firstStartCalled = Promise.withResolvers<void>()
    const finishFirstStart = Promise.withResolvers<void>()
    mocks.plugin.start
      .mockReset()
      .mockImplementationOnce(() => {
        firstStartCalled.resolve()
        return finishFirstStart.promise
      })
      .mockResolvedValueOnce(undefined)

    const session = createLiveAudioSession({
      onToggleMute: vi.fn(),
      onEndSession: vi.fn(),
    })

    const first = session.start({
      title: "Ditto Live",
      status: "Connecting",
      muted: false,
      mode: "live",
    })
    await firstStartCalled.promise

    await session.start({
      title: "Ditto Live",
      status: "Muted",
      muted: true,
      mode: "live",
    })

    mocks.plugin.update.mockClear()
    finishFirstStart.resolve()
    await first

    expect(mocks.plugin.stop).not.toHaveBeenCalled()
    expect(mocks.plugin.update).toHaveBeenCalledWith({
      title: "Ditto Live",
      status: "Muted",
      muted: true,
      mode: "live",
    })
  })
})
