import { cleanup, render, screen } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import AudioControlsOverlay from "./AudioControlsOverlay"

const [mockIsSupported, setMockIsSupported] = createSignal(true)
const [mockCurrentPairId, setMockCurrentPairId] = createSignal<string | null>(
  "pair-1"
)
const [mockIsLoading, setMockIsLoading] = createSignal(false)
const [mockIsPlaying, setMockIsPlaying] = createSignal(true)
const [mockCurrentTime, setMockCurrentTime] = createSignal(15)
const [mockDuration, setMockDuration] = createSignal(60)

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: mockIsSupported,
    currentPairId: mockCurrentPairId,
    isLoading: mockIsLoading,
    isPlaying: mockIsPlaying,
    transcript: () => null,
    currentTime: mockCurrentTime,
    duration: mockDuration,
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    rewind: vi.fn(),
    forward: vi.fn(),
    seek: vi.fn(),
  }),
}))

describe("AudioControlsOverlay", () => {
  afterEach(() => {
    cleanup()
    setMockIsSupported(true)
    setMockCurrentPairId("pair-1")
    setMockIsLoading(false)
    setMockIsPlaying(true)
    setMockCurrentTime(15)
    setMockDuration(60)
  })

  it("shows an active audio waveform while playing and pauses it when paused", () => {
    render(() => <AudioControlsOverlay />)

    const waveform = screen.getByTestId("audio-playback-waveform")
    expect(waveform).toBeInTheDocument()
    expect(waveform).toHaveAttribute("data-waveform", "true")
    expect(waveform).toHaveAttribute("data-playing", "true")

    setMockIsPlaying(false)
    flush()
    expect(waveform).toHaveAttribute("data-playing", "false")
  })
})
