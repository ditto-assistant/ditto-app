import {
  Brain,
  LucideIcon,
  MessageSquareWarning,
  Settings,
  UserCheck,
} from "lucide-solid"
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
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useModal } from "@/hooks/useModal"
import { useReadAloud } from "@/hooks/useReadAloud"
import { cn } from "@/lib/utils"
import TopBarAudioPlayer from "./TopBarAudioPlayer"

// Main TopBar Component
const TopBar: Component = () => {
  const modal = useModal()
  const { theme } = useTheme()
  const { isSupported, currentPairId } = useReadAloud()

  // Calculate effective theme
  const effectiveTheme =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme

  const showAudioPlayer = isSupported && currentPairId

  return (
    <>
      <header
        role="banner"
        className={cn(
          "top-bar w-full backdrop-blur-md border-b border-border/50",
          "px-4 py-4 flex items-center justify-between relative z-10"
        )}
        style={{
          background:
            effectiveTheme === "light"
              ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
              : "rgba(18, 18, 18, 0.9)",
        }}
      >
        {/* Left side - Feedback and Memories buttons */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={MessageSquareWarning}
            tooltip="Feedback"
            onClick={modal.createOpenHandler("feedback")}
            ariaLabel="Send feedback"
            iconClassName="h-5 w-5 text-black dark:text-yellow-400 group-hover:text-gray-800 dark:group-hover:text-yellow-300 transition-colors"
          />
          <TopBarIconButton
            icon={Brain}
            tooltip="Memories"
            onClick={modal.createOpenHandler("memories")}
            ariaLabel="Open memories dashboard"
            iconClassName="h-5 w-5 text-black dark:text-cyan-400 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors"
          />
        </TopBarButtonGroup>

        {/* Center - Hey Ditto Logo */}
        <div className="flex-1 flex items-center justify-center min-w-0 px-4">
          <TopBarLogo />
        </div>

        {/* Right - Personality and Settings buttons */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={UserCheck}
            tooltip="My Personality"
            onClick={modal.createOpenHandler("personalityAssessments")}
            ariaLabel="View personality assessments"
            iconClassName="h-5 w-5 text-black dark:text-purple-400 group-hover:text-gray-800 dark:group-hover:text-purple-300 transition-colors"
          />
          <TopBarIconButton
            icon={Settings}
            tooltip="Settings"
            onClick={modal.createOpenHandler("settings")}
            ariaLabel="Open settings"
            iconClassName="h-5 w-5 text-black dark:text-green-400 group-hover:text-gray-800 dark:group-hover:text-green-300 transition-colors"
          />
        </TopBarButtonGroup>
      </header>

      {/* Audio Player Row - Separate row below top bar */}
      {showAudioPlayer && (
        <div className="w-full px-4 py-2 border-b border-border/50 bg-background/50">
          <div className="max-w-4xl mx-auto">
            <TopBarAudioPlayer />
          </div>
        </div>
      )}
    </>
  )
}

// TopBar Icon Button Component
interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  onClick: () => void
  ariaLabel: string
  iconClassName?: string
}

const TopBarIconButton: Component<TopBarIconButtonProps> = ({
  icon: Icon,
  tooltip,
  onClick,
  ariaLabel,
  iconClassName = "h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors",
}) => {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClick}
          aria-label={ariaLabel}
          className={cn(
            "h-10 w-10 p-0 rounded-full border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50",
            "hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80",
            "transition-all group",
            "bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent"
          )}
        >
          <Icon className={iconClassName} />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  )
}

// TopBar Logo Component
const TopBarLogo: Component = () => {
  return (
    <div className="flex items-center">
      <picture>
        {/* Desktop: Large logo for wide screens */}
        <source
          media="(min-width: 1024px)"
          srcSet="/assets/logos/heyditto-icon-words-96.png"
        />
        {/* Tablet: Medium logo for medium screens */}
        <source
          media="(min-width: 640px)"
          srcSet="/assets/logos/heyditto-icon-words-64.png"
        />
        {/* Mobile: Compact logo for narrow screens */}
        <img
          src="/assets/logos/heyditto-icon-words-48.png"
          alt="Hey Ditto"
          className="h-8 sm:h-10 lg:h-12 w-auto"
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

const TopBarButtonGroup: Component<TopBarButtonGroupProps> = ({ children }) => {
  return <div className="flex items-center gap-2">{children}</div>
}

export default TopBar
