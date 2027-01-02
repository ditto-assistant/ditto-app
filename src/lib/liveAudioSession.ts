import { type PluginListenerHandle, registerPlugin } from "@capacitor/core"
import {
  isNativeAndroidPlatform,
  isNativeIOSPlatform,
  isNativePlatform,
} from "@/lib/platform"

export type LiveAudioSessionMode = "live" | "meeting"

export interface LiveAudioSessionState {
  title: string
  status: string
  muted: boolean
  mode: LiveAudioSessionMode
}

export type LiveAudioSessionAction = "toggleMute" | "endSession"
export type LiveAudioSessionInterruptionState = "began" | "ended"

interface DittoLiveAudioSessionPlugin {
  start(options: LiveAudioSessionState): Promise<void>
  update(options: LiveAudioSessionState): Promise<void>
  stop(): Promise<void>
  addListener(
    eventName: "action",
    listenerFunc: (event: { action: LiveAudioSessionAction }) => void
  ): Promise<PluginListenerHandle>
  addListener(
    eventName: "interruption",
    listenerFunc: (event: {
      state: LiveAudioSessionInterruptionState
      shouldResume?: boolean
    }) => void
  ): Promise<PluginListenerHandle>
}

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: string
  }
}

type LiveMediaSessionAction = MediaSessionAction | "hangup" | "togglemicrophone"

const DittoLiveAudioSession = registerPlugin<DittoLiveAudioSessionPlugin>(
  "DittoLiveAudioSession"
)

const LIVE_AUDIO_LOCK_NAME = "ditto-live-mode-session"
const KEEPALIVE_WAV_SAMPLE_RATE = 8000
const KEEPALIVE_WAV_DURATION_SECONDS = 2
// 16 Hz is below human hearing (~20 Hz) and mobile speaker response (~150 Hz+)
// as well as below Silero VAD's 62.5 Hz STFT bin resolution, while 32 exact
// cycles in 2 seconds guarantee zero click at the loop boundary. Peak 180/32767
// (-45.2 dBFS peak, -48.2 dBFS RMS) clears Chromium's audibility detector so
// Android Chrome and PWAs keep MediaSession and the background renderer active
// with the screen off.
const KEEPALIVE_WAV_FREQUENCY_HZ = 16
const KEEPALIVE_WAV_AMPLITUDE = 180

const MEDIA_SESSION_ARTWORK: MediaImage[] = [
  {
    src: "/icons/round/android-chrome-192x192.png?v=brand-kit-tide-v2026.09.10",
    sizes: "192x192",
    type: "image/png",
  },
  {
    src: "/icons/round/ditto-icon-512x512.png?v=brand-kit-tide-v2026.09.10",
    sizes: "512x512",
    type: "image/png",
  },
]

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}

/**
 * Generates a loop-seamless mono 16-bit PCM WAV containing a sub-audible 16 Hz
 * keepalive carrier so mobile browsers keep the audio/media session alive
 * between spoken turns when the device screen is turned off.
 */
export function createKeepaliveWavBytes(): Uint8Array<ArrayBuffer> {
  const sampleCount = KEEPALIVE_WAV_SAMPLE_RATE * KEEPALIVE_WAV_DURATION_SECONDS
  const dataByteLength = sampleCount * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  writeAscii(view, 0, "RIFF")
  view.setUint32(4, 36 + dataByteLength, true)
  writeAscii(view, 8, "WAVE")
  writeAscii(view, 12, "fmt ")
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, KEEPALIVE_WAV_SAMPLE_RATE, true)
  view.setUint32(28, KEEPALIVE_WAV_SAMPLE_RATE * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, "data")
  view.setUint32(40, dataByteLength, true)

  const angularStep =
    (2 * Math.PI * KEEPALIVE_WAV_FREQUENCY_HZ) / KEEPALIVE_WAV_SAMPLE_RATE
  for (let i = 0; i < sampleCount; i++) {
    const sample = Math.round(
      Math.sin(angularStep * i) * KEEPALIVE_WAV_AMPLITUDE
    )
    view.setInt16(44 + i * 2, sample, true)
  }

  return new Uint8Array(buffer)
}

function bytesToDataUrl(bytes: Uint8Array<ArrayBuffer>): string {
  let binary = ""
  const chunkSize = 0x4000
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength))
    binary += String.fromCharCode(...slice)
  }
  return `data:audio/wav;base64,${btoa(binary)}`
}

function createKeepaliveMediaUrl(): { url: string; revoke: () => void } {
  const bytes = createKeepaliveWavBytes()
  if (
    typeof Blob !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function"
  ) {
    const blob = new Blob([bytes], { type: "audio/wav" })
    const url = URL.createObjectURL(blob)
    return {
      url,
      revoke: () => {
        try {
          URL.revokeObjectURL(url)
        } catch {
          // Best-effort cleanup
        }
      },
    }
  }
  return { url: bytesToDataUrl(bytes), revoke: () => {} }
}

export interface LiveAudioSessionCallbacks {
  onToggleMute: () => void
  onEndSession: () => void
  onInterruptionBegan?: () => void
  onInterruptionEnded?: (options?: { shouldResume?: boolean }) => void
}

export interface LiveAudioSessionController {
  /**
   * Synchronously primes the web keepalive audio element during the user's
   * start gesture so mobile autoplay policies allow playback before async
   * setup completes or the user locks the screen.
   */
  prime: () => void
  /** Starts web + native background audio session keepalive and lock-screen controls. */
  start: (state: LiveAudioSessionState) => Promise<void>
  /** Updates lock-screen / ongoing notification status and mute state. */
  update: (state: LiveAudioSessionState) => void
  /** Re-asserts keepalive playback if the OS/browser paused it during a screen transition. */
  ensureActive: () => void
  /** Tears down web keepalive, MediaSession, audioSession, Web Lock, and native service. */
  stop: () => Promise<void>
}

const MEDIA_SESSION_ACTIONS: readonly LiveMediaSessionAction[] = [
  "play",
  "pause",
  "stop",
  "hangup",
  "togglemicrophone",
]

function setMediaSessionHandler(
  mediaSession: MediaSession,
  action: LiveMediaSessionAction,
  handler: MediaSessionActionHandler | null
): void {
  try {
    mediaSession.setActionHandler(action as MediaSessionAction, handler)
  } catch {
    // Browsers only accept the subset of MediaSessionAction values they implement.
  }
}

export function createLiveAudioSession(
  callbacks: LiveAudioSessionCallbacks
): LiveAudioSessionController {
  let active = false
  let generation = 0
  let currentState: LiveAudioSessionState | null = null
  let keepaliveAudio: HTMLAudioElement | null = null
  let revokeKeepaliveUrl: (() => void) | null = null
  let previousAudioSessionType: string | null = null
  let releaseWebLock: (() => void) | null = null
  let nativeStarted = false
  let nativeFailed = false
  let nativeHasActiveService = false
  let pendingNativeStop = false
  let stateUpdatedDuringStart = false
  let nativeListeners: PluginListenerHandle[] = []

  // Native iOS owns MPNowPlayingInfoCenter and AVAudioPlayer keepalive via
  // DittoLiveAudioSessionPlugin; running a competing <audio> element inside
  // WKWebView would overwrite lock-screen metadata unless native startup failed.
  function shouldUseWebKeepaliveAudio(): boolean {
    if (typeof document === "undefined" || typeof Audio === "undefined") {
      return false
    }
    return !isNativeIOSPlatform() || nativeFailed
  }

  // Native iOS and Android each provide OS-native lock-screen/notification
  // controls via DittoLiveAudioSessionPlugin, so avoid duplicating them with
  // browser MediaSession controls on native shells unless native startup failed.
  function shouldUseWebMediaSession(): boolean {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) {
      return false
    }
    return (
      (!isNativeIOSPlatform() && !isNativeAndroidPlatform()) || nativeFailed
    )
  }

  function ensureKeepaliveAudioElement(): HTMLAudioElement | null {
    if (!shouldUseWebKeepaliveAudio()) return null
    if (keepaliveAudio) return keepaliveAudio
    try {
      const { url, revoke } = createKeepaliveMediaUrl()
      const audio = document.createElement("audio")
      audio.loop = true
      audio.preload = "auto"
      audio.muted = false
      audio.volume = 1
      audio.setAttribute("playsinline", "")
      audio.setAttribute("webkit-playsinline", "")
      audio.src = url
      keepaliveAudio = audio
      revokeKeepaliveUrl = revoke
      return audio
    } catch {
      return null
    }
  }

  function playKeepaliveAudio(): void {
    const audio = ensureKeepaliveAudioElement()
    if (!audio || typeof audio.play !== "function") return
    if (!audio.paused) return
    try {
      const result = audio.play()
      if (result && typeof result.catch === "function") {
        void result.catch(() => {
          // Autoplay may reject if primed outside a user gesture; retried on ensureActive().
        })
      }
    } catch {
      // Non-fatal in environments without HTMLMediaElement playback.
    }
  }

  function stopKeepaliveAudio(): void {
    const audio = keepaliveAudio
    keepaliveAudio = null
    if (audio) {
      try {
        audio.pause?.()
        audio.removeAttribute?.("src")
        audio.load?.()
      } catch {
        // Best-effort cleanup
      }
    }
    revokeKeepaliveUrl?.()
    revokeKeepaliveUrl = null
  }

  function activateWebAudioSession(): void {
    // On native iOS, DittoLiveAudioSessionPlugin owns AVAudioSession with
    // .playAndRecord, .voiceChat mode, and Bluetooth HFP/A2DP options; setting
    // WKWebView's navigator.audioSession.type would overwrite that configuration.
    if (typeof navigator === "undefined" || isNativeIOSPlatform()) return
    const nav = navigator as NavigatorWithAudioSession
    if (!nav.audioSession || typeof nav.audioSession.type !== "string") return
    try {
      if (previousAudioSessionType === null) {
        previousAudioSessionType = nav.audioSession.type
      }
      nav.audioSession.type = "play-and-record"
    } catch {
      // Some WebKit/browser builds expose audioSession as read-only or restrict values.
    }
  }

  function restoreWebAudioSession(): void {
    if (
      previousAudioSessionType === null ||
      typeof navigator === "undefined" ||
      isNativeIOSPlatform()
    ) {
      previousAudioSessionType = null
      return
    }
    const nav = navigator as NavigatorWithAudioSession
    const restoreType = previousAudioSessionType
    previousAudioSessionType = null
    if (!nav.audioSession) return
    try {
      nav.audioSession.type = restoreType
    } catch {
      // Non-fatal
    }
  }

  function acquireWebLock(expectedGeneration: number): void {
    if (
      releaseWebLock ||
      typeof navigator === "undefined" ||
      typeof navigator.locks?.request !== "function"
    ) {
      return
    }
    try {
      void navigator.locks
        .request(LIVE_AUDIO_LOCK_NAME, () => {
          if (!active || generation !== expectedGeneration) {
            return Promise.resolve()
          }
          return new Promise<void>((resolve) => {
            releaseWebLock = resolve
          })
        })
        .catch(() => {
          // Web Locks unavailable in opaque/restricted contexts — non-fatal.
        })
    } catch {
      // Non-fatal
    }
  }

  function freeWebLock(): void {
    const release = releaseWebLock
    releaseWebLock = null
    release?.()
  }

  function applyMediaSession(state: LiveAudioSessionState): void {
    if (!shouldUseWebMediaSession()) return
    const mediaSession = navigator.mediaSession
    try {
      if (typeof MediaMetadata === "function") {
        mediaSession.metadata = new MediaMetadata({
          title: state.title,
          artist: state.status,
          album: "Ditto",
          artwork: MEDIA_SESSION_ARTWORK,
        })
      }
      mediaSession.playbackState = "playing"
      if (typeof mediaSession.setMicrophoneActive === "function") {
        void Promise.resolve(
          mediaSession.setMicrophoneActive(!state.muted)
        ).catch(() => {})
      }
    } catch {
      // Non-fatal
    }

    setMediaSessionHandler(mediaSession, "togglemicrophone", () => {
      if (active) callbacks.onToggleMute()
    })
    setMediaSessionHandler(mediaSession, "hangup", () => {
      if (active) callbacks.onEndSession()
    })
    setMediaSessionHandler(mediaSession, "stop", () => {
      if (active) callbacks.onEndSession()
    })
    setMediaSessionHandler(mediaSession, "pause", () => {
      if (!active) return
      if (currentState && !currentState.muted) {
        callbacks.onToggleMute()
      }
      // Keep the media keepalive playing so Android Chrome does not freeze the
      // tab when a user taps pause on a headset or lock screen to mute.
      playKeepaliveAudio()
    })
    setMediaSessionHandler(mediaSession, "play", () => {
      if (!active) return
      if (currentState?.muted) {
        callbacks.onToggleMute()
      }
      playKeepaliveAudio()
    })
  }

  function clearMediaSession(): void {
    if (!shouldUseWebMediaSession()) return
    const mediaSession = navigator.mediaSession
    for (const action of MEDIA_SESSION_ACTIONS) {
      setMediaSessionHandler(mediaSession, action, null)
    }
    try {
      mediaSession.metadata = null
      mediaSession.playbackState = "none"
    } catch {
      // Non-fatal
    }
  }

  async function removeListenerHandles(
    handles: PluginListenerHandle[]
  ): Promise<void> {
    await Promise.all(handles.map((handle) => handle.remove().catch(() => {})))
  }

  async function removeNativeListeners(): Promise<void> {
    const handles = nativeListeners
    nativeListeners = []
    await removeListenerHandles(handles)
  }

  async function startNative(
    initialState: LiveAudioSessionState,
    expectedGeneration: number
  ): Promise<void> {
    if (!isNativePlatform()) return
    await removeNativeListeners()
    if (!active || generation !== expectedGeneration) return

    const localHandles: PluginListenerHandle[] = []
    try {
      const actionHandle = await DittoLiveAudioSession.addListener(
        "action",
        (event) => {
          if (!active || generation !== expectedGeneration) return
          if (event?.action === "toggleMute") {
            callbacks.onToggleMute()
          } else if (event?.action === "endSession") {
            callbacks.onEndSession()
          }
        }
      )
      localHandles.push(actionHandle)
      if (!active || generation !== expectedGeneration) {
        await removeListenerHandles(localHandles)
        return
      }
      const interruptionHandle = await DittoLiveAudioSession.addListener(
        "interruption",
        (event) => {
          if (!active || generation !== expectedGeneration) return
          if (event?.state === "began") {
            callbacks.onInterruptionBegan?.()
          } else if (event?.state === "ended") {
            callbacks.onInterruptionEnded?.(
              typeof event.shouldResume === "boolean"
                ? { shouldResume: event.shouldResume }
                : undefined
            )
          }
        }
      )
      localHandles.push(interruptionHandle)
      if (!active || generation !== expectedGeneration) {
        await removeListenerHandles(localHandles)
        return
      }
      nativeListeners = [...localHandles]
      await DittoLiveAudioSession.start(initialState)
      if (!active || generation !== expectedGeneration) {
        // TLA+ invNoDualNativeAndWebSession / invNativeStateUpToDate:
        // 1) start(1) -> start(2) -> start2Reject(nativeFailed) -> start1Resolve
        //    must stop the late native service instead of running native + web.
        // 2) start(1) -> start(2) -> start2Resolve -> start1Resolve overwrote OS
        //    state with stale initialState; re-sync currentState.
        if (!active || nativeFailed) {
          nativeHasActiveService = false
          pendingNativeStop = false
          await DittoLiveAudioSession.stop().catch(() => {})
        } else {
          nativeHasActiveService = true
          if (currentState) {
            if (nativeStarted) {
              void DittoLiveAudioSession.update({ ...currentState }).catch(
                () => {}
              )
            } else {
              stateUpdatedDuringStart = true
            }
          }
        }
        if (nativeListeners.some((h) => localHandles.includes(h))) {
          nativeListeners = nativeListeners.filter(
            (h) => !localHandles.includes(h)
          )
        }
        await removeListenerHandles(localHandles)
        return
      }
      nativeStarted = true
      nativeHasActiveService = true
      if (currentState && stateUpdatedDuringStart) {
        stateUpdatedDuringStart = false
        void DittoLiveAudioSession.update({ ...currentState }).catch(() => {})
      }
    } catch {
      if (nativeListeners.some((h) => localHandles.includes(h))) {
        nativeListeners = nativeListeners.filter(
          (h) => !localHandles.includes(h)
        )
      }
      await removeListenerHandles(localHandles)
      if (!active) {
        nativeHasActiveService = false
        pendingNativeStop = false
        // stop() ran while start() was pending, so it saw neither
        // nativeStarted nor nativeFailed and skipped the native stop. The
        // Android plugin marks the activity live even when start() rejects,
        // which keeps WebView timers running in the background until stop().
        await DittoLiveAudioSession.stop().catch(() => {})
        return
      }
      if (generation === expectedGeneration) {
        // TLA+ invNoDualNativeAndWebSession: start(1) -> start1Resolve ->
        // start(2) -> start2Reject leaves prior native service running alongside
        // web fallback unless stopped before enabling fallback.
        if (nativeHasActiveService) {
          nativeHasActiveService = false
          await DittoLiveAudioSession.stop().catch(() => {})
          if (!active || generation !== expectedGeneration) return
        }
        // Older native shells or failed native startup fall back to web keepalive
        // and web MediaSession lock-screen controls.
        nativeFailed = true
        playKeepaliveAudio()
        applyMediaSession(currentState ?? initialState)
      }
    }
  }

  function prime(): void {
    activateWebAudioSession()
    playKeepaliveAudio()
  }

  async function start(state: LiveAudioSessionState): Promise<void> {
    const nextGeneration = ++generation
    const snapshot: LiveAudioSessionState = { ...state }
    // TLA+ invNoContradictoryNativeFlags / invNoDualNativeAndWebSession:
    // preserve active OS service knowledge across restart, clear prior web
    // fallback before resetting nativeFailed, and reset nativeStarted so a
    // failed retry cannot leave both nativeStarted and nativeFailed true.
    if (nativeStarted) nativeHasActiveService = true
    if (nativeFailed) {
      clearMediaSession()
      nativeFailed = false
      if (!shouldUseWebKeepaliveAudio()) stopKeepaliveAudio()
    }
    active = true
    nativeStarted = false
    pendingNativeStop = false
    stateUpdatedDuringStart = false
    currentState = snapshot
    activateWebAudioSession()
    playKeepaliveAudio()
    acquireWebLock(nextGeneration)
    applyMediaSession(snapshot)
    await startNative(snapshot, nextGeneration)
  }

  function update(state: LiveAudioSessionState): void {
    if (!active) return
    const snapshot: LiveAudioSessionState = { ...state }
    currentState = snapshot
    applyMediaSession(snapshot)
    if (isNativePlatform()) {
      if (nativeStarted) {
        void DittoLiveAudioSession.update(snapshot).catch(() => {})
      } else {
        stateUpdatedDuringStart = true
      }
    }
  }

  function ensureActive(): void {
    if (!active) return
    activateWebAudioSession()
    playKeepaliveAudio()
    if (currentState) {
      applyMediaSession(currentState)
    }
  }

  async function stop(): Promise<void> {
    const stopGeneration = ++generation
    active = false
    currentState = null
    stopKeepaliveAudio()
    freeWebLock()
    clearMediaSession()
    restoreWebAudioSession()
    // TLA+ invNoOrphanedNativeServiceWhenIdle: start(1) -> stop(2) -> stop(3)
    // dropped DittoLiveAudioSession.stop() when stop(2) cleared flags before
    // awaiting removeNativeListeners() and stop(3) bumped generation.
    const shouldStopNative =
      (nativeStarted ||
        nativeFailed ||
        nativeHasActiveService ||
        pendingNativeStop) &&
      isNativePlatform()
    nativeStarted = false
    nativeFailed = false
    pendingNativeStop = shouldStopNative
    stateUpdatedDuringStart = false
    await removeNativeListeners()
    if (shouldStopNative && generation === stopGeneration) {
      nativeHasActiveService = false
      pendingNativeStop = false
      await DittoLiveAudioSession.stop().catch(() => {})
    }
  }

  return {
    prime,
    start,
    update,
    ensureActive,
    stop,
  }
}
