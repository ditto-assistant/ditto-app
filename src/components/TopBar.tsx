import { Brain, Loader2, LucideIcon, Settings, UserCheck } from "lucide-solid"
import { Component, createMemo, createSignal, JSX, Show } from "solid-js"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { ModalId, useModal } from "@/hooks/useModal"
import { cn } from "@/lib/utils"

// Map of modal IDs to their lazy import functions
const lazyModalImports: Partial<Record<ModalId, () => Promise<unknown>>> = {
  settings: () => import("@/components/modals/Settings"),
  memories: () =>
    import("@/components/modals/MemoriesDashboard/MemoriesDashboardOverlay"),
  personalityAssessments: () =>
    import(
      "@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay"
    ),
}

// Main TopBar Component - Fixed height, no audio controls (moved to AudioControlsOverlay)
const TopBar: Component = () => {
  const { theme } = useTheme()

  // Calculate effective theme
  const effectiveTheme = createMemo(() =>
    theme() === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme()
  )

  return (
    <header
      role="banner"
      class={cn(
        "top-bar w-full backdrop-blur-md border-b border-border/50",
        "px-4 py-4 relative z-10"
        // No transition or height changes - fixed height to prevent layout shift
      )}
      style={{
        background:
          effectiveTheme() === "light"
            ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
            : "rgba(18, 18, 18, 0.9)",
      }}
    >
      <nav
        aria-label="Main navigation"
        class="flex items-center justify-between w-full"
      >
        {/* Left side - Memories button */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={Brain}
            tooltip="Memories"
            modalId="memories"
            ariaLabel="Open memories dashboard"
            iconClass="h-5 w-5 text-black dark:text-cyan-400 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors"
          />
        </TopBarButtonGroup>

        {/* Center - Logo (always visible, audio controls moved to bottom overlay) */}
        <div class="flex-1 flex items-center justify-center min-w-0 px-4">
          <TopBarLogo />
        </div>

        {/* Right - Personality and Settings buttons */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={UserCheck}
            tooltip="My Personality"
            modalId="personalityAssessments"
            ariaLabel="View personality assessments"
            iconClass="h-5 w-5 text-black dark:text-purple-400 group-hover:text-gray-800 dark:group-hover:text-purple-300 transition-colors"
          />
          <TopBarIconButton
            icon={Settings}
            tooltip="Settings"
            modalId="settings"
            ariaLabel="Open settings"
            iconClass="h-5 w-5 text-black dark:text-green-400 group-hover:text-gray-800 dark:group-hover:text-green-300 transition-colors"
          />
        </TopBarButtonGroup>
      </nav>
    </header>
  )
}

// TopBar Icon Button Component with lazy loading support
interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  ariaLabel: string
  iconClass?: string
  modalId: ModalId
  initialTabId?: string
}

const TopBarIconButton: Component<TopBarIconButtonProps> = (props) => {
  const modal = useModal()
  const [isLoading, setIsLoading] = createSignal(false)
  const Icon = props.icon
  const iconClass = () =>
    props.iconClass ||
    "h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors"

  const handleClick = async () => {
    const lazyImport = lazyModalImports[props.modalId]

    if (lazyImport) {
      // Lazy modal: preload then open
      setIsLoading(true)
      try {
        await lazyImport()
      } finally {
        setIsLoading(false)
      }
    }

    // Open the modal (chunk is now cached if it was lazy)
    modal.createOpenHandler(props.modalId, props.initialTabId)()
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleClick}
          disabled={isLoading()}
          aria-label={props.ariaLabel}
          class={cn(
            "h-10 w-10 p-0 rounded-full border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50",
            "hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80",
            "transition-all group",
            "bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent",
            isLoading() && "cursor-wait"
          )}
        >
          <Show
            when={!isLoading()}
            fallback={
              <Loader2 class="h-5 w-5 animate-spin text-muted-foreground" />
            }
          >
            <Icon class={iconClass()} />
          </Show>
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
