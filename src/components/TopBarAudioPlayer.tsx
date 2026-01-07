import { ChevronUp, Pause, Play, RotateCcw, RotateCw } from "lucide-solid"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  JSX,
  onCleanup,
  onMount,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"
import TranscriptPopover from "./TranscriptPopover"

// Format seconds to MM:SS display format
const formatTime = (seconds: number): string => {
  if (!isFinite(seconds) || isNaN(seconds)) return "0:00"
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

const TopBarAudioPlayer: Component = () => {
  const {
    isSupported,
    isLoading,
    isPlaying,
    currentPairId,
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

  // Don't render if not supported or no audio is loaded
  if (!isSupported || !currentPairId) {
    return null
  }

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0

  const handleProgressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = (parseFloat(e.target.value) / 100) * duration
    seek(newTime)
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg",
        "bg-background/80 backdrop-blur-sm border border-border/50",
        "shadow-sm relative"
      )}
    >
      {/* Hide/Close Button */}
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 p-0 absolute -top-2 -right-2 rounded-full bg-background/90 border border-border/50 shadow-sm hover:bg-background"
        onClick={stop}
        aria-label="Hide audio player"
        title="Hide audio player"
      >
        <ChevronUp className="h-3 w-3" />
      </Button>

      {/* Progress Bar and Time */}
      <div className="flex flex-1 items-center gap-4 min-w-0 px-4 pt-2">
        <span className="text-xs font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem]">
          {formatTime(currentTime)}
        </span>

        <div className="flex-1 min-w-0">
          <input
            type="range"
            min="0"
            max="100"
            value={progressPercent}
            onChange={handleProgressChange}
            disabled={isLoading || duration === 0}
            className={cn(
              "h-1 w-full cursor-pointer rounded-full appearance-none transition-opacity",
              "bg-muted",
              "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:border-0",
              "[&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-sm",
              "[&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0",
              (isLoading || duration === 0) && "opacity-50 cursor-not-allowed"
            )}
            style={{
              background:
                duration > 0
                  ? `linear-gradient(to right, hsl(var(--primary)) 0%, hsl(var(--primary)) ${progressPercent}%, hsl(var(--muted)) ${progressPercent}%, hsl(var(--muted)) 100%)`
                  : undefined,
            }}
          />
        </div>

        <span className="text-xs font-medium text-foreground/70 whitespace-nowrap min-w-[2.5rem]">
          {formatTime(duration)}
        </span>
      </div>

      {/* Controls Row */}
      <div className="flex items-center justify-center gap-2 px-4 pb-2">
        {/* Left Button Group */}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 p-0 flex flex-col items-center justify-center gap-0.5"
            onClick={() => rewind(15)}
            disabled={isLoading || duration === 0}
            aria-label="Rewind 15 seconds"
            title="Rewind 15 seconds"
          >
            <RotateCcw className="h-4 w-4 shrink-0" />
            <span className="text-[8px] font-semibold leading-none">15</span>
          </Button>
        </div>

        {/* Center - Play Button */}
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 p-0"
          onClick={isPlaying ? pause : resume}
          disabled={isLoading}
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isLoading ? (
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
          ) : isPlaying ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </Button>

        {/* Right Button Group */}
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 p-0 flex flex-col items-center justify-center gap-0.5"
            onClick={() => forward(15)}
            disabled={isLoading || duration === 0}
            aria-label="Forward 15 seconds"
            title="Forward 15 seconds"
          >
            <RotateCw className="h-4 w-4 shrink-0" />
            <span className="text-[8px] font-semibold leading-none">15</span>
          </Button>

          {transcript && <TranscriptPopover transcript={transcript} />}
        </div>
      </div>
    </div>
  )
}

export default TopBarAudioPlayer
