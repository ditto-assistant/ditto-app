import {
  Brain,
  FileText,
  LucideIcon,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  UserCheck,
  X,
} from "lucide-solid"
import { Component, createMemo, JSX, Show } from "solid-js"
import { useTheme } from "@/components/theme-provider"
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
import { useModal } from "@/hooks/useModal"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"

// Format seconds to MM:SS display format
const formatTime = (seconds: number): string => {
  if (!isFinite(seconds) || isNaN(seconds)) return "0:00"
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, "0")}`
}

// Main TopBar Component
const TopBar: Component = () => {
  const modal = useModal()
  const { theme } = useTheme()
  const { isSupported, currentPairId } = useReadAloud()

  // Calculate effective theme
  const effectiveTheme = createMemo(() =>
    theme() === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme()
  )

  const showAudioControls = createMemo(() => isSupported() && currentPairId())

  return (
    <header
      role="banner"
      class={cn(
        "top-bar w-full backdrop-blur-md border-b border-border/50",
        "px-4 flex items-center justify-between relative z-10",
        "transition-all duration-300 ease-in-out",
        // Expand height when audio controls are shown
        showAudioControls() ? "py-3" : "py-4"
      )}
      style={{
        background:
          effectiveTheme() === "light"
            ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
            : "rgba(18, 18, 18, 0.9)",
      }}
    >
      {/* Left side - Memories button */}
      <TopBarButtonGroup>
        <TopBarIconButton
          icon={Brain}
          tooltip="Memories"
          onClick={modal.createOpenHandler("memories")}
          ariaLabel="Open memories dashboard"
          iconClass="h-5 w-5 text-black dark:text-cyan-400 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors"
        />
      </TopBarButtonGroup>

      {/* Center - Logo OR Audio Controls */}
      <div class="flex-1 flex items-center justify-center min-w-0 px-4">
        <Show when={showAudioControls()} fallback={<TopBarLogo />}>
          <TopBarAudioControls />
        </Show>
      </div>

      {/* Right - Personality and Settings buttons */}
      <TopBarButtonGroup>
        <TopBarIconButton
          icon={UserCheck}
          tooltip="My Personality"
          onClick={modal.createOpenHandler("personalityAssessments")}
          ariaLabel="View personality assessments"
          iconClass="h-5 w-5 text-black dark:text-purple-400 group-hover:text-gray-800 dark:group-hover:text-purple-300 transition-colors"
        />
        <TopBarIconButton
          icon={Settings}
          tooltip="Settings"
          onClick={modal.createOpenHandler("settings")}
          ariaLabel="Open settings"
          iconClass="h-5 w-5 text-black dark:text-green-400 group-hover:text-gray-800 dark:group-hover:text-green-300 transition-colors"
        />
      </TopBarButtonGroup>
    </header>
  )
}

// TopBar Audio Controls - replaces logo when audio is playing
const TopBarAudioControls: Component = () => {
  const {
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

  const progressPercent = () =>
    duration() > 0 ? (currentTime() / duration()) * 100 : 0

  const handleProgressChange = (e: Event) => {
    const target = e.target as HTMLInputElement
    const newTime = (parseFloat(target.value) / 100) * duration()
    seek(newTime)
  }

  return (
    <div class="flex flex-col items-center gap-2 w-full max-w-lg">
      {/* Controls Row */}
      <div class="flex items-center gap-2">
        {/* Rewind 15s */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              class="h-9 w-9 p-0 flex flex-col items-center justify-center gap-0"
              onClick={() => rewind(15)}
              disabled={isLoading() || duration() === 0}
              aria-label="Rewind 15 seconds"
            >
              <RotateCcw class="h-4 w-4 shrink-0" />
              <span class="text-[8px] font-semibold leading-none">15</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Rewind 15s</TooltipContent>
        </Tooltip>

        {/* Play/Pause */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              class="h-10 w-10 p-0 rounded-full ring-1 ring-primary/50"
              onClick={isPlaying() ? pause : resume}
              disabled={isLoading()}
              aria-label={isPlaying() ? "Pause" : "Play"}
            >
              <Show when={isLoading()}>
                <div class="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
              </Show>
              <Show when={!isLoading() && isPlaying()}>
                <Pause class="h-5 w-5" />
              </Show>
              <Show when={!isLoading() && !isPlaying()}>
                <Play class="h-5 w-5" />
              </Show>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {isPlaying() ? "Pause" : "Play"}
          </TooltipContent>
        </Tooltip>

        {/* Forward 15s */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              class="h-9 w-9 p-0 flex flex-col items-center justify-center gap-0"
              onClick={() => forward(15)}
              disabled={isLoading() || duration() === 0}
              aria-label="Forward 15 seconds"
            >
              <RotateCw class="h-4 w-4 shrink-0" />
              <span class="text-[8px] font-semibold leading-none">15</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Forward 15s</TooltipContent>
        </Tooltip>

        {/* Transcript Popover */}
        <Show when={transcript()}>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                class="h-8 w-8 p-0"
                aria-label="Show transcript"
                title="Show transcript"
              >
                <FileText class="h-4 w-4" />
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
              class="h-8 w-8 p-0"
              onClick={stop}
              aria-label="Stop audio"
            >
              <X class="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">Stop</TooltipContent>
        </Tooltip>
      </div>

      {/* Scrubber Row - Always visible */}
      <div class="flex items-center gap-2 w-full">
        <span class="text-[10px] font-medium text-foreground/70 whitespace-nowrap min-w-[2rem] text-right">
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
              "h-1.5 w-full cursor-pointer rounded-full appearance-none transition-opacity",
              "bg-muted",
              "[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:shadow-sm [&::-webkit-slider-thumb]:border-0",
              "[&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:cursor-pointer [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:shadow-sm",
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

        <span class="text-[10px] font-medium text-foreground/70 whitespace-nowrap min-w-[2rem]">
          {formatTime(duration())}
        </span>
      </div>
    </div>
  )
}

// TopBar Icon Button Component
interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  onClick: () => void
  ariaLabel: string
  iconClass?: string
}

const TopBarIconButton: Component<TopBarIconButtonProps> = (props) => {
  const Icon = props.icon
  const iconClass = () =>
    props.iconClass ||
    "h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors"

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={props.onClick}
          aria-label={props.ariaLabel}
          class={cn(
            "h-10 w-10 p-0 rounded-full border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50",
            "hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80",
            "transition-all group",
            "bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent"
          )}
        >
          <Icon class={iconClass()} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{props.tooltip}</TooltipContent>
    </Tooltip>
  )
}

// TopBar Logo Component
const TopBarLogo: Component = () => {
  return (
    <div class="flex items-center">
      <picture>
        {/* Desktop: Large logo for wide screens */}
        <source
          media="(min-width: 1024px)"
          srcset="/assets/logos/heyditto-icon-words-96.png"
        />
        {/* Tablet: Medium logo for medium screens */}
        <source
          media="(min-width: 640px)"
          srcset="/assets/logos/heyditto-icon-words-64.png"
        />
        {/* Mobile: Compact logo for narrow screens */}
        <img
          src="/assets/logos/heyditto-icon-words-48.png"
          alt="Hey Ditto"
          class="h-8 sm:h-10 lg:h-12 w-auto"
          loading="eager"
        />
      </picture>
    </div>
  )
}

// TopBar Button Group Component
interface TopBarButtonGroupProps {
  children: JSX.Element
}

const TopBarButtonGroup: Component<TopBarButtonGroupProps> = (props) => {
  return <div class="flex items-center gap-2">{props.children}</div>
}

export default TopBar
