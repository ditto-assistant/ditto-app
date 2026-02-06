import { Loader2, Volume, Volume2 } from "lucide-solid"
import { Component, Match, Switch } from "solid-js"
import { ReadTarget } from "@/api/readAloud"
import { Button } from "@/components/ui/button"
import { useReadAloud } from "@/hooks/useReadAloud"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"

interface ReadAloudButtonProps {
  pairID: string
  target?: ReadTarget
  size?: "sm" | "md" | "lg"
  variant?: "ghost" | "outline" | "default"
  class?: string
  disabled?: boolean
}

const ReadAloudButton: Component<ReadAloudButtonProps> = (props) => {
  const {
    isSupported,
    isLoading,
    isPlaying,
    currentPairId,
    currentTarget,
    play,
    pause,
  } = useReadAloud()

  const sizeClasses = {
    sm: "h-7 w-7",
    md: "h-8 w-8",
    lg: "h-10 w-10",
  }
  const iconSizes = {
    sm: "h-4 w-4",
    md: "h-5 w-5",
    lg: "h-6 w-6",
  }

  const target = () => props.target ?? "response"
  const size = () => props.size ?? "sm"
  const variant = () => props.variant ?? "ghost"

  // Check if this button represents the currently playing audio
  const isThisAudioPlaying = () =>
    currentPairId() === props.pairID &&
    currentTarget() === target() &&
    isPlaying()
  const isThisAudioLoaded = () =>
    currentPairId() === props.pairID && currentTarget() === target()

  const handleClick = async () => {
    if (isLoading()) return
    if (isThisAudioPlaying()) {
      pause()
    } else {
      track("media", { action: "play", context: "read_aloud" })
      await play(props.pairID, target())
    }
  }

  // Always render button container for consistent layout sizing
  // Use invisible class when not supported to preserve space
  return (
    <Button
      variant={variant()}
      size="icon"
      class={cn(
        sizeClasses[size()],
        "text-foreground/70 hover:bg-background/20 transition-colors",
        isThisAudioPlaying() && "text-blue-600 dark:text-blue-400",
        isThisAudioLoaded() &&
          !isThisAudioPlaying() &&
          "text-blue-500/70 dark:text-blue-300/70",
        (props.disabled || !isSupported()) && "opacity-40 pointer-events-none",
        !isSupported() && "invisible",
        props.class
      )}
      onClick={handleClick}
      aria-label={isThisAudioPlaying() ? "Pause read aloud" : "Play read aloud"}
      title={isThisAudioPlaying() ? "Pause read aloud" : "Play read aloud"}
      disabled={isLoading() || props.disabled || !isSupported()}
    >
      <div class={iconSizes[size()]}>
        <Switch>
          {/* Loading state */}
          <Match when={isLoading() && isThisAudioLoaded()}>
            <Loader2 class="animate-spin" />
          </Match>

          {/* Playing state */}
          <Match when={isThisAudioPlaying()}>
            <Volume2 />
          </Match>

          {/* Idle state (fallback) */}
          <Match when={true}>
            <Volume />
          </Match>
        </Switch>
      </div>
    </Button>
  )
}

export default ReadAloudButton
