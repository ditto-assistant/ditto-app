import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it } from "vitest"
import AudioPlaybackWaveform from "./AudioPlaybackWaveform"

describe("AudioPlaybackWaveform", () => {
  afterEach(() => {
    cleanup()
  })

  it("renders waveform bars with playing state when audio is active", () => {
    render(() => (
      <AudioPlaybackWaveform isPlaying={true} progressPercent={50} />
    ))

    const waveform = screen.getByTestId("audio-playback-waveform")
    expect(waveform).toHaveAttribute("data-waveform", "true")
    expect(waveform).toHaveAttribute("data-playing", "true")
    expect(waveform).toHaveClass("audio-playback-waveform--playing")

    const bars = waveform.querySelectorAll(".audio-playback-waveform-bar")
    expect(bars.length).toBe(24)

    const playedBars = waveform.querySelectorAll(
      ".audio-playback-waveform-bar--played"
    )
    expect(playedBars.length).toBe(12)
  })

  it("marks waveform paused when audio is not playing", () => {
    render(() => (
      <AudioPlaybackWaveform isPlaying={false} progressPercent={0} />
    ))

    const waveform = screen.getByTestId("audio-playback-waveform")
    expect(waveform).toHaveAttribute("data-playing", "false")
    expect(waveform).not.toHaveClass("audio-playback-waveform--playing")
    expect(
      waveform.querySelectorAll(".audio-playback-waveform-bar--played").length
    ).toBe(0)
  })
})
