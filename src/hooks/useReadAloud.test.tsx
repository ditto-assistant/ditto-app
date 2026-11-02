import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ReadAloudProvider, useReadAloud } from "./useReadAloud"

const mocks = vi.hoisted(() => ({
  authUser: { uid: "user-1" } as { uid: string } | null,
  voice: "en-US-Chirp3-HD-Charon",
  requestReadAloud: vi.fn(),
  requestReadAloudStreaming: vi.fn(),
  supportsStreamingAudio: vi.fn(() => true),
  ensureAIDataConsent: vi.fn(async () => true),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.authUser,
  }),
}))

vi.mock("@/hooks/useVoicePreference", () => ({
  useVoicePreference: () => ({
    voice: () => mocks.voice,
    setVoice: vi.fn(),
    isPending: () => false,
  }),
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    ensureAIDataConsent: mocks.ensureAIDataConsent,
  }),
}))

vi.mock("@/api/readAloud", () => ({
  requestReadAloud: (...args: unknown[]) => mocks.requestReadAloud(...args),
  requestReadAloudStreaming: (...args: unknown[]) =>
    mocks.requestReadAloudStreaming(...args),
  supportsStreamingAudio: () => mocks.supportsStreamingAudio(),
}))

class MockAudioElement extends EventTarget {
  src = ""
  paused = true
  currentTime = 0
  duration = 0
  play = vi.fn(async () => {
    this.paused = false
    this.dispatch("playing")
  })
  pause = vi.fn(() => {
    this.paused = true
    this.dispatch("pause")
  })
  load = vi.fn()

  private bufferedEnd = 0

  get buffered(): TimeRanges {
    const bufferedEnd = this.bufferedEnd
    return {
      length: bufferedEnd > 0 ? 1 : 0,
      start: () => 0,
      end: () => bufferedEnd,
    } as TimeRanges
  }

  setBufferedEnd(end: number) {
    this.bufferedEnd = end
  }

  dispatch(type: string) {
    this.dispatchEvent(new Event(type))
  }
}

function renderReadAloud() {
  let readAloud!: ReturnType<typeof useReadAloud>
  const audio = new MockAudioElement()

  vi.stubGlobal(
    "Audio",
    vi.fn(function Audio() {
      return audio
    })
  )

  const Harness = () => {
    readAloud = useReadAloud()
    return null
  }

  render(() => (
    <ReadAloudProvider>
      <Harness />
    </ReadAloudProvider>
  ))

  return { readAloud: () => readAloud, audio }
}

describe("useReadAloud", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.authUser = { uid: "user-1" }
    mocks.voice = "en-US-Chirp3-HD-Charon"
    mocks.supportsStreamingAudio.mockReturnValue(true)
    mocks.ensureAIDataConsent.mockResolvedValue(true)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("updates duration from durationchange events", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    audio.duration = 12.4
    audio.dispatch("durationchange")
    flush()

    flush()
    expect(readAloud().duration()).toBe(12.4)
  })

  it("uses buffered end when duration is not finite", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    audio.duration = Number.NaN
    audio.setBufferedEnd(9.5)
    audio.dispatch("progress")
    flush()

    flush()
    expect(readAloud().duration()).toBe(9.5)
  })

  it("does not let later timing events shrink streamed duration", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    audio.duration = 8.75
    audio.setBufferedEnd(8.75)
    audio.dispatch("progress")
    flush()
    flush()
    expect(readAloud().duration()).toBe(8.75)

    audio.duration = 3
    audio.dispatch("progress")
    flush()

    flush()
    expect(readAloud().duration()).toBe(8.75)
  })

  it("updates current time from timeupdate events", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    audio.currentTime = 3.2
    audio.dispatch("timeupdate")
    flush()

    flush()
    expect(readAloud().currentTime()).toBe(3.2)
  })

  it("samples current time while audio is playing", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    vi.useFakeTimers()
    audio.currentTime = 0
    audio.dispatch("playing")
    flush()
    audio.currentTime = 2.5

    vi.advanceTimersByTime(250)
    flush()

    flush()
    expect(readAloud().currentTime()).toBe(2.5)
  })

  it("accepts streamed duration updates from the API layer", async () => {
    const { readAloud, audio } = renderReadAloud()
    const cleanupAudio = vi.fn()
    mocks.requestReadAloudStreaming.mockImplementation(
      async (
        _pairId: string,
        _target: string,
        _audio: HTMLAudioElement,
        options: { onDurationChange?: (duration: number) => void }
      ) => {
        options.onDurationChange?.(8.75)
        return { transcript: null, cleanup: cleanupAudio }
      }
    )

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })
    await readAloud().play("pair-1", "response")

    flush()
    expect(readAloud().duration()).toBe(8.75)
  })

  it("does not request read-aloud audio when AI data consent is denied", async () => {
    const { readAloud, audio } = renderReadAloud()
    mocks.ensureAIDataConsent.mockResolvedValue(false)

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })
    await readAloud().play("pair-1", "response")

    flush()
    expect(mocks.requestReadAloud).not.toHaveBeenCalled()
    flush()
    expect(mocks.requestReadAloudStreaming).not.toHaveBeenCalled()
    flush()
    expect(readAloud().error()).toBe(
      "AI processing permission is required before read aloud."
    )
  })

  it("resets timing state on stop", async () => {
    const { readAloud, audio } = renderReadAloud()

    await waitFor(() => {
      flush()
      expect(readAloud().audioRef()).toBe(audio)
    })

    audio.duration = 20
    audio.currentTime = 4
    audio.dispatch("timeupdate")
    flush()

    readAloud().stop()
    flush()

    flush()
    expect(readAloud().currentTime()).toBe(0)
    flush()
    expect(readAloud().duration()).toBe(0)
    flush()
    expect(audio.currentTime).toBe(0)
    flush()
    expect(audio.src).toBe("")
    flush()
    expect(audio.load).toHaveBeenCalled()
  })
})
