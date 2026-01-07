import { AlertCircle, Pause, Play, Volume2 } from "lucide-solid"
import React, { createEffect, createSignal, useRef } from "solid-js"
import { ReadTarget } from "@/api/readAloud"
import { Button } from "@/components/ui/button"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"

interface ReadAloudPlayerProps {
  pairID: string
  target?: ReadTarget
  onPlay?: () => void
  onPause?: () => void
  className?: string
}

// Format seconds to MM:SS display format
const formatTime = (seconds: number): string => {
  if (!isFinite(seconds)) return "0:00"
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

const ReadAloudPlayer: Component<ReadAloudPlayerProps> = ({
  pairID,
  target = "response",
  onPlay,
  onPause,
  className,
}) => {
  const {
    isSupported,
    isLoading,
    isPlaying,
    currentPairId,
    currentTarget,
    error,
    play,
    pause,
    stop,
  } = useReadAloud()

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [currentTime, setCurrentTime] = createSignal(0)
  const [duration, setDuration] = createSignal(0)
  const [isDragging, setIsDragging] = createSignal(false)

  // Check if this player represents the currently playing audio
  const isThisAudioPlaying =
    currentPairId === pairID && currentTarget === target && isPlaying
  const isThisAudioLoaded = currentPairId === pairID && currentTarget === target

  // Attach event listeners to the audio element when this audio is loaded
  createEffect(() => {
    const findAndAttachListeners = () => {
      // Try to find the audio element created by useReadAloud
      let audio = audioRef.current

      if (!audio) {
        // Search for audio elements in the DOM
        const audioElements = document.querySelectorAll("audio")
        if (audioElements.length > 0) {
          audio = audioElements[audioElements.length - 1] as HTMLAudioElement
          audioRef.current = audio
        }
      }

      if (audio && isThisAudioLoaded) {
        const handleLoadedMetadata = () => {
          setDuration(audio.duration)
        }

        const handleTimeUpdate = () => {
          if (!isDragging) {
            setCurrentTime(audio.currentTime)
          }
        }

        const handleEnded = () => {
          setCurrentTime(0)
        }

        // Add listeners if not already added
        if (!audio.onloadedmetadata) {
          audio.addEventListener("loadedmetadata", handleLoadedMetadata)
          audio.addEventListener("timeupdate", handleTimeUpdate)
          audio.addEventListener("ended", handleEnded)
        }

        return () => {
          audio?.removeEventListener("loadedmetadata", handleLoadedMetadata)
          audio?.removeEventListener("timeupdate", handleTimeUpdate)
          audio?.removeEventListener("ended", handleEnded)
        }
      }
    }

    const cleanup = findAndAttachListeners()

    // Re-check periodically in case the audio element hasn't been created yet
    const interval = isThisAudioLoaded
      ? setInterval(findAndAttachListeners, 100)
      : undefined

    return () => {
      cleanup?.()
      if (interval) clearInterval(interval)
    }
  }, [isThisAudioLoaded, isDragging])

  const handlePlayClick = async () => {
    if (isLoading) return
    if (isThisAudioPlaying) {
      pause()
      onPause?.()
    } else {
      await play(pairID, target)
      onPlay?.()
    }
  }

  const handleProgressChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newTime = (parseFloat(e.target.value) / 100) * duration
    if (audioRef.current) {
      audioRef.current.currentTime = newTime
      setCurrentTime(newTime)
    }
  }

  const handleProgressMouseDown = () => {
    setIsDragging(true)
  }

  const handleProgressMouseUp = () => {
    setIsDragging(false)
  }

  const handleStop = () => {
    stop()
    setCurrentTime(0)
  }

  const progressPercent = duration > 0 ? (currentTime / duration) * 100 : 0

  if (!isSupported) return null

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-md border border-border bg-muted/20 p-3",
        className
      )}
    >
      {/* Player Controls Row */}
      <div className="flex items-center gap-2">
        {/* Play/Pause Button */}
        <Button
          variant="ghost"
          size="sm"
          className="h-8 w-8 p-0 text-foreground/70 hover:bg-background/20 hover:text-foreground transition-colors"
          onClick={handlePlayClick}
          disabled={isLoading}
          aria-label={isThisAudioPlaying ? "Pause" : "Play"}
        >
          {isLoading && isThisAudioLoaded ? (
            <div className="h-4 w-4 animate-spin rounded-full border-2 border-foreground/30 border-t-foreground" />
          ) : isThisAudioPlaying ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </Button>

        {/* Speaker Icon */}
        <Volume2 className="h-4 w-4 text-foreground/50" />

        {/* Time Display and Progress Bar */}
        <div className="flex flex-1 items-center gap-2">
          <span className="text-xs font-medium text-foreground/70 whitespace-nowrap min-w-fit">
            {formatTime(currentTime)}
          </span>

          {/* Progress Bar Container */}
          <div className="flex-1 min-w-0">
            <input
              type="range"
              min="0"
              max="100"
              value={progressPercent}
              onChange={handleProgressChange}
              onMouseDown={handleProgressMouseDown}
              onMouseUp={handleProgressMouseUp}
              onTouchStart={handleProgressMouseDown}
              onTouchEnd={handleProgressMouseUp}
              disabled={!isThisAudioLoaded}
              className={cn(
                "h-1 w-full cursor-pointer rounded-full appearance-none transition-opacity",
                "bg-muted",
                "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:border-0",
                "[&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-sm",
                "[&::-moz-range-track]:bg-transparent [&::-moz-range-track]:border-0",
                isThisAudioPlaying && "opacity-100",
                !isThisAudioLoaded && "opacity-50 cursor-not-allowed"
              )}
              style={{
                background: isThisAudioLoaded
                  ? `linear-gradient(to right, hsl(var(--primary)) 0%, hsl(var(--primary)) ${progressPercent}%, hsl(var(--muted)) ${progressPercent}%, hsl(var(--muted)) 100%)`
                  : undefined,
              }}
            />
          </div>

          <span className="text-xs font-medium text-foreground/70 whitespace-nowrap min-w-fit">
            {formatTime(duration)}
          </span>
        </div>

        {/* Stop Button - Only show when loaded */}
        {isThisAudioLoaded && (
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-8 p-0 text-foreground/70 hover:bg-background/20 transition-colors"
            onClick={handleStop}
            aria-label="Stop"
            title="Stop playback"
          >
            <div className="h-2 w-2 rounded-sm bg-current" />
          </Button>
        )}
      </div>

      {/* Error Message */}
      {error && isThisAudioLoaded && (
        <div className="flex items-center gap-2 rounded-sm bg-destructive/10 px-2 py-1 text-xs text-destructive">
          <AlertCircle className="h-3 w-3" />
          <span>{error}</span>
        </div>
      )}

      {/* Loading State */}
      {isLoading && isThisAudioLoaded && (
        <div className="text-xs text-foreground/50">Generating audio...</div>
      )}
    </div>
  )
}

export default ReadAloudPlayer
