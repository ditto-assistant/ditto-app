import { type Component, For } from "solid-js"
import { msg, useT } from "@/i18n"
import { cn } from "@/lib/utils"

const DEFAULT_PLAYBACK_BARS = [
  0.28, 0.52, 0.74, 0.42, 0.86, 0.64, 0.36, 0.92, 0.58, 0.78, 0.44, 0.88, 0.68,
  0.34, 0.82, 0.6, 0.48, 0.94, 0.7, 0.4, 0.76, 0.54, 0.66, 0.32,
] as const

export interface AudioPlaybackWaveformProps {
  isPlaying: boolean
  progressPercent?: number
  class?: string
  testId?: string
}

/**
 * Compact audio waveform indicator for playback surfaces (Read Aloud overlay,
 * inline voice messages, and artifact audio players). Reflects playback
 * progress and animates smoothly while audio is playing.
 */
const AudioPlaybackWaveform: Component<AudioPlaybackWaveformProps> = (
  props
) => {
  const t = useT()
  const clampedProgress = () => {
    const pct = props.progressPercent ?? 0
    if (!Number.isFinite(pct) || pct <= 0) return 0
    return Math.min(pct, 100)
  }

  return (
    <div
      role="img"
      aria-label={
        props.isPlaying
          ? t(msg("Audio playing waveform"))
          : t(msg("Audio waveform"))
      }
      data-testid={props.testId ?? "audio-playback-waveform"}
      data-waveform="true"
      data-playing={props.isPlaying ? "true" : "false"}
      class={cn(
        "audio-playback-waveform flex items-center gap-[3px] h-5 w-full min-w-0",
        props.isPlaying && "audio-playback-waveform--playing",
        props.class
      )}
    >
      <For each={DEFAULT_PLAYBACK_BARS}>
        {(amplitude, index) => {
          const barThreshold = () =>
            ((index() + 1) / DEFAULT_PLAYBACK_BARS.length) * 100
          const isPlayed = () =>
            clampedProgress() > 0 && barThreshold() <= clampedProgress()
          return (
            <span
              class={cn(
                "audio-playback-waveform-bar flex-1 rounded-full transition-colors duration-150",
                isPlayed()
                  ? "audio-playback-waveform-bar--played"
                  : "audio-playback-waveform-bar--idle"
              )}
              style={{
                height: `${Math.max(4, Math.round(4 + amplitude * 14))}px`,
                "animation-delay": `${(index() % 6) * 110}ms`,
              }}
            />
          )
        }}
      </For>
    </div>
  )
}

export default AudioPlaybackWaveform
