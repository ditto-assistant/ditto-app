import { FileText, Pause, Play, RotateCcw, RotateCw, X } from "lucide-solid"
import { Component, Show } from "solid-js"
import { Portal } from "solid-js/web"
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
import { cn } from "@/lib/utils"

// Format seconds to MM:SS display format
const formatTime = (seconds: number): string => {
  if (!isFinite(seconds) || isNaN(seconds)) return "0:00"
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

/**
 * AudioControlsOverlay - Fixed bottom overlay for audio playback controls
 * Rendered via Portal to avoid affecting main layout (no layout shift)
 * Similar to Spotify/Apple Music "Now Playing" mini player
 */
const AudioControlsOverlay: Component = () => {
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
      <Portal>
        <div
          class={cn(
            "fixed left-0 right-0 z-50",
            "bg-background/95 backdrop-blur-md border-t border-border",
            "px-4 py-3",
            // Position above SendMessage input area
            "bottom-[calc(80px+env(safe-area-inset-bottom,0px))]",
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
                    aria-label="Rewind 15 seconds"
                  >
                    <RotateCcw class="h-5 w-5 shrink-0" />
                    <span class="text-[9px] font-semibold leading-none">
                      15
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Rewind 15s</TooltipContent>
              </Tooltip>

              {/* Play/Pause */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-12 w-12 p-0 rounded-full ring-2 ring-primary/50 bg-primary/10"
                    onClick={isPlaying() ? pause : resume}
                    disabled={isLoading()}
                    aria-label={isPlaying() ? "Pause" : "Play"}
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
                  {isPlaying() ? "Pause" : "Play"}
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
                    aria-label="Forward 15 seconds"
                  >
                    <RotateCw class="h-5 w-5 shrink-0" />
                    <span class="text-[9px] font-semibold leading-none">
                      15
                    </span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Forward 15s</TooltipContent>
              </Tooltip>

              {/* Transcript Popover */}
              <Show when={transcript()}>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="h-9 w-9 p-0"
                      aria-label="Show transcript"
                      title="Show transcript"
                    >
                      <FileText class="h-5 w-5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverPortal>
                    <PopoverContent class="w-80 p-3">
                      <div class="space-y-2">
                        <h4 class="text-xs font-semibold text-foreground/70 flex items-center gap-1">
                          <FileText class="h-3 w-3" />
                          Transcript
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
                    aria-label="Stop audio"
                  >
                    <X class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="top">Stop</TooltipContent>
              </Tooltip>
            </div>

            {/* Scrubber Row */}
            <div class="flex items-center gap-2 w-full">
              <span class="text-[11px] font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem] text-right">
                {formatTime(currentTime())}
              </span>

              <div class="flex-1 min-w-0">
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={progressPercent()}
                  onInput={handleProgressChange}
                  disabled={isLoading() || duration() === 0}
                  class={cn(
                    "h-2 w-full cursor-pointer rounded-full appearance-none transition-opacity",
                    "bg-muted",
                    "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:border-0",
                    "[&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-sm",
                    "[&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0",
                    (isLoading() || duration() === 0) &&
                      "opacity-50 cursor-not-allowed"
                  )}
                  style={{
                    background:
                      duration() > 0
                        ? `linear-gradient(to right, hsl(var(--primary)) 0%, hsl(var(--primary)) ${progressPercent()}%, hsl(var(--muted)) ${progressPercent()}%, hsl(var(--muted)) 100%)`
                        : undefined,
                  }}
                />
              </div>

              <span class="text-[11px] font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem]">
                {formatTime(duration())}
              </span>
            </div>
          </div>
        </div>
      </Portal>
    </Show>
  )
}

export default AudioControlsOverlay
