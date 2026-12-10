import { FileText, Pause, Play, RotateCcw, RotateCw, X } from "lucide-solid"
import { Component, Show } from "solid-js"
import AudioPlaybackWaveform from "@/components/AudioPlaybackWaveform"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useReadAloud } from "@/hooks/useReadAloud"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { formatMediaTime } from "@/lib/time"
import { cn } from "@/lib/utils"

/**
 * AudioControlsOverlay - Fixed bottom overlay for audio playback controls
 * Rendered via Portal to avoid affecting main layout (no layout shift)
 * Similar to Spotify/Apple Music "Now Playing" mini player
 */
const AudioControlsOverlay: Component = () => {
  const t = useT()
  const {
    isSupported,
    currentPairId,
    isLoading,
    isPlaying,
    transcript,
    currentTime,
    duration,
    pause,
    resume,
    stop,
    rewind,
    forward,
    seek,
  } = useReadAloud()

  const showControls = () => isSupported() && currentPairId()

  const progressPercent = () =>
    duration() > 0 ? (currentTime() / duration()) * 100 : 0

  const handleProgressChange = (e: Event) => {
    const target = e.target as HTMLInputElement
    const newTime = (parseFloat(target.value) / 100) * duration()
    seek(newTime)
  }

  return (
    <Show when={showControls()}>
      <div
        data-testid="audio-controls-overlay"
        class={cn(
          "audio-controls-overlay w-full",
          "bg-background/95 backdrop-blur-md border-b border-border",
          "px-4 py-3",
          // Animation for appearing
          "animate-in slide-in-from-bottom-4 duration-300"
        )}
      >
        <div class="flex flex-col items-center gap-2 w-full max-w-lg mx-auto">
          {/* Controls Row */}
          <div class="flex items-center gap-3">
            {/* Rewind 15s */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 p-0 flex flex-col items-center justify-center gap-0"
                  onClick={() => rewind(15)}
                  disabled={isLoading() || duration() === 0}
                  aria-label={t(msg("Rewind 15 seconds"))}
                >
                  <RotateCcw class="h-5 w-5 shrink-0" />
                  <span class="text-[9px] font-semibold leading-none">15</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <T>Rewind 15s</T>
              </TooltipContent>
            </Tooltip>

            {/* Play/Pause */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-12 w-12 p-0 rounded-full ring-2 ring-primary/50 bg-primary/10"
                  onClick={() => {
                    if (isPlaying()) {
                      track("media", { action: "pause", context: "audio" })
                      pause()
                    } else {
                      track("media", { action: "play", context: "audio" })
                      resume()
                    }
                  }}
                  disabled={isLoading()}
                  aria-label={isPlaying() ? t(msg("Pause")) : t(msg("Play"))}
                >
                  <Show when={isLoading()}>
                    <div class="h-6 w-6 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  </Show>
                  <Show when={!isLoading() && isPlaying()}>
                    <Pause class="h-6 w-6" />
                  </Show>
                  <Show when={!isLoading() && !isPlaying()}>
                    <Play class="h-6 w-6 ml-0.5" />
                  </Show>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                {isPlaying() ? <T>Pause</T> : <T>Play</T>}
              </TooltipContent>
            </Tooltip>

            {/* Forward 15s */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-10 w-10 p-0 flex flex-col items-center justify-center gap-0"
                  onClick={() => forward(15)}
                  disabled={isLoading() || duration() === 0}
                  aria-label={t(msg("Forward 15 seconds"))}
                >
                  <RotateCw class="h-5 w-5 shrink-0" />
                  <span class="text-[9px] font-semibold leading-none">15</span>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <T>Forward 15s</T>
              </TooltipContent>
            </Tooltip>

            {/* Transcript Popover */}
            <Show when={transcript()}>
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-9 w-9 p-0"
                    aria-label={t(msg("Show transcript"))}
                    title={t(msg("Show transcript"))}
                  >
                    <FileText class="h-5 w-5" />
                  </Button>
                </PopoverTrigger>
                <PopoverPortal>
                  <PopoverContent class="w-80 p-3">
                    <div class="space-y-2">
                      <h4 class="text-xs font-semibold text-foreground/70 flex items-center gap-1">
                        <FileText class="h-3 w-3" />
                        <T>Transcript</T>
                      </h4>
                      <ScrollArea class="h-48">
                        <p class="text-sm text-foreground/90 whitespace-pre-wrap">
                          {transcript()}
                        </p>
                      </ScrollArea>
                    </div>
                  </PopoverContent>
                </PopoverPortal>
              </Popover>
            </Show>

            {/* Stop/Close */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  class="h-9 w-9 p-0"
                  onClick={stop}
                  aria-label={t(msg("Stop audio"))}
                >
                  <X class="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top">
                <T>Stop</T>
              </TooltipContent>
            </Tooltip>
          </div>

          {/* Scrubber & Waveform Row */}
          <div class="flex flex-col gap-1.5 w-full">
            <AudioPlaybackWaveform
              isPlaying={isPlaying() && !isLoading()}
              progressPercent={progressPercent()}
            />
            <div class="flex items-center gap-2 w-full">
              <span class="text-[11px] font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem] text-right">
                {formatMediaTime(currentTime())}
              </span>

              <div class="flex-1 min-w-0">
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={progressPercent()}
                  onInput={handleProgressChange}
                  disabled={isLoading() || duration() === 0}
                  aria-label={t(msg("Audio progress"))}
                  class={cn(
                    "h-2 w-full cursor-pointer rounded-full appearance-none transition-opacity",
                    "bg-muted",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2",
                    "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:border-0",
                    "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-sm",
                    "[&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0",
                    (isLoading() || duration() === 0) &&
                      "opacity-50 cursor-not-allowed"
                  )}
                  style={{
                    background:
                      duration() > 0
                        ? `linear-gradient(to right, var(--primary) 0%, var(--primary) ${progressPercent()}%, var(--muted) ${progressPercent()}%, var(--muted) 100%)`
                        : undefined,
                  }}
                />
              </div>

              <span class="text-[11px] font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem]">
                {formatMediaTime(duration())}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default AudioControlsOverlay
