import {
  ArrowLeft,
  Brain,
  ChevronLeft,
  ChevronRight,
  LucideIcon,
  Menu,
  Pencil,
  Plus,
} from "lucide-solid"
import { Component, createMemo, JSX, Show } from "solid-js"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"

// Main TopBar Component - Fixed height, no audio controls (moved to AudioControlsOverlay)
const TopBar: Component = () => {
  const { effectiveTheme } = useTheme()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const { sidebarOpen, setSidebarOpen } = useMemoryNetwork()
  const { leftSidebarOpen, setLeftSidebarOpen, setMobileDrawerOpen } =
    useSettingsSidebar()
  const modal = useModal()
  const { activeThreadId, setActiveThreadId, sessions, setEditingSession } =
    useThreads()

  const activeSession = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((s) => s.id === id) ?? null
  })
  const activeThreadName = () => activeSession()?.title || "Thread"

  const handleBackToMain = () => setActiveThreadId(null)

  const handleEditThread = () => {
    const session = activeSession()
    if (!session) return
    setEditingSession(session)
    modal.createOpenHandler(ModalIdEnum.newThread)()
  }

  const handleNewThread = () => {
    setEditingSession(null)
    modal.createOpenHandler(ModalIdEnum.newThread)()
  }

  // Brain button handler: toggle sidebar on widescreen, open modal on mobile/tablet
  const handleBrainClick = () => {
    if (isWidescreen()) {
      if (!sidebarOpen()) {
        track("memory_graph", { action: "view", entry: "nav" })
      }
      withScrollPreservation(() => setSidebarOpen(!sidebarOpen()))
    } else {
      track("memory_graph", { action: "view", entry: "nav" })
      modal.createOpenHandler(ModalIdEnum.memories)()
    }
  }

  // Settings/Menu button handler: toggle left sidebar on widescreen, open drawer on mobile/tablet
  const handleSettingsClick = () => {
    if (isWidescreen()) {
      if (!leftSidebarOpen()) {
        track("settings", { action: "view", entry: "nav" })
      }
      withScrollPreservation(() => setLeftSidebarOpen(!leftSidebarOpen()))
    } else {
      track("settings", { action: "view", entry: "nav" })
      setMobileDrawerOpen(true)
    }
  }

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
        {/* Left side - Menu/Settings button */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={Menu}
            tooltip={
              isWidescreen()
                ? leftSidebarOpen()
                  ? "Close Side Panel"
                  : "Open Side Panel"
                : "Open menu"
            }
            onClick={handleSettingsClick}
            ariaLabel={
              isWidescreen()
                ? leftSidebarOpen()
                  ? "Close side panel"
                  : "Open side panel"
                : "Open menu"
            }
            iconClass="h-5 w-5 text-black dark:text-green-400 group-hover:text-gray-800 dark:group-hover:text-green-300 transition-colors"
            showChevron={
              isWidescreen()
                ? leftSidebarOpen()
                  ? "left"
                  : "right"
                : undefined
            }
          />
        </TopBarButtonGroup>

        {/* Center - Thread indicator (consistent for main and named threads) */}
        <div class="flex-1 flex items-center justify-center min-w-0 px-4">
          <Show
            when={activeSession()}
            fallback={
              <div class="flex items-center gap-1.5">
                {/* Main thread badge */}
                <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-muted/60 border border-border/50">
                  <img
                    src="/icons/clear/ditto-icon-192x192.png"
                    alt=""
                    class="h-5 w-5"
                  />
                  <span class="text-sm font-medium text-foreground">
                    Main Thread
                  </span>
                </div>
                {/* New thread button */}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="h-7 w-7 rounded-full"
                      onClick={handleNewThread}
                      aria-label="New thread"
                    >
                      <Plus class="h-3.5 w-3.5 text-muted-foreground" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">New thread</TooltipContent>
                </Tooltip>
              </div>
            }
          >
            <div class="flex items-center gap-1.5">
              {/* Back to main */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 rounded-full"
                    onClick={handleBackToMain}
                    aria-label="Back to main thread"
                  >
                    <ArrowLeft class="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Back to main</TooltipContent>
              </Tooltip>
              {/* Thread badge */}
              <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/10 border border-primary/20">
                <img
                  src="/icons/clear/ditto-icon-192x192.png"
                  alt=""
                  class="h-5 w-5"
                />
                <span class="text-sm font-medium text-primary truncate max-w-[120px] sm:max-w-[200px]">
                  {activeThreadName()}
                </span>
              </div>
              {/* Edit button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 rounded-full"
                    onClick={handleEditThread}
                    aria-label="Edit thread"
                  >
                    <Pencil class="h-3 w-3 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Edit thread</TooltipContent>
              </Tooltip>
            </div>
          </Show>
        </div>

        {/* Right - Memories button */}
        <TopBarButtonGroup>
          {/* Brain button - with chevron indicator in widescreen to show it controls sidebar */}
          <TopBarIconButton
            icon={Brain}
            tooltip={
              isWidescreen()
                ? sidebarOpen()
                  ? "Close Memories"
                  : "Open Memories"
                : "Memories"
            }
            onClick={handleBrainClick}
            ariaLabel={
              isWidescreen()
                ? sidebarOpen()
                  ? "Close memories sidebar"
                  : "Open memories sidebar"
                : "Open memories dashboard"
            }
            iconClass="h-5 w-5 text-black dark:text-cyan-400 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors"
            showChevron={
              isWidescreen() ? (sidebarOpen() ? "left" : "right") : undefined
            }
          />
        </TopBarButtonGroup>
      </nav>
    </header>
  )
}

// TopBar Icon Button Component
// Modal shells now appear instantly with skeleton loading, no button spinner needed
interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  ariaLabel: string
  iconClass?: string
  modalId?: ModalIdEnum // Optional if onClick is provided
  initialTabId?: string
  onClick?: () => void // Optional custom click handler (overrides modal behavior)
  showChevron?: "left" | "right" // Show chevron indicator (for widescreen sidebar toggle)
}

const TopBarIconButton: Component<TopBarIconButtonProps> = (props) => {
  const modal = useModal()
  const Icon = props.icon
  const iconClass = () =>
    props.iconClass ||
    "h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors"

  // Use custom onClick if provided, otherwise create modal handler
  const handleClick = () => {
    if (props.onClick) {
      props.onClick()
    } else if (props.modalId) {
      modal.createOpenHandler(props.modalId, props.initialTabId)()
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={props.ariaLabel}
          class={cn(
            "h-10 p-0 border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50",
            "hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80",
            "transition-all group",
            "bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent",
            // Widescreen sidebar toggle: wider button with chevron
            props.showChevron
              ? "w-14 rounded-l-full rounded-r-lg gap-0.5"
              : "w-10 rounded-full"
          )}
        >
          <Icon class={iconClass()} />
          <Show when={props.showChevron === "right"}>
            <ChevronRight class="h-3 w-3 -ml-0.5 text-black/60 dark:text-cyan-400/70 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors" />
          </Show>
          <Show when={props.showChevron === "left"}>
            <ChevronLeft class="h-3 w-3 -ml-0.5 text-black/60 dark:text-cyan-400/70 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors" />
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
