import {
  ArrowLeft,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  LucideIcon,
  Menu,
  Pencil,
} from "lucide-solid"
import { Component, createMemo, createSignal, JSX, Show } from "solid-js"
import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  isHomeVisible,
  mainSurface,
  requestMainAgent,
  requestNewChat,
  requestSettings,
} from "@/hooks/useHomeScreen"
import {
  requestArtifactWorkspaceMode,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { track } from "@/lib/analytics"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"

// Main TopBar Component - Fixed height, no audio controls (moved to AudioControlsOverlay)
const TopBar: Component = () => {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const { setMobileDrawerOpen } = useSettingsSidebar()
  const modal = useModal()
  const { streamingAssistant } = useConversationHistory()
  const { activeThreadId, setActiveThreadId, sessions, setEditingSession } =
    useThreads()
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchAnchorRef, setSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)

  const activeSession = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((s) => s.id === id) ?? null
  })
  const activeThreadName = () => activeSession()?.title || "Agent"
  const navigationLocked = createMemo(() => !!streamingAssistant())
  const streamLockReason = "Wait for the current response to finish"

  const handleBackToMain = () => {
    if (navigationLocked() && activeThreadId() !== null) return
    track("threads", { action: "switch", context: "main", entry: "topbar" })
    requestMainAgent()
    setActiveThreadId(null)
  }

  const handleEditThread = () => {
    const session = activeSession()
    if (!session) return
    track("threads", { action: "open_edit", entry: "topbar" })
    setEditingSession(session)
    modal.createOpenHandler(ModalIdEnum.newThread)()
  }

  // Global keyboard shortcuts via TanStack Hotkeys.
  // Quick search remains available while typing so keyboard-first users can switch agents from the composer.
  createHotkey(
    "Mod+K",
    () => {
      setSearchOpen((open) => {
        if (open) return false

        track("search", { action: "view", entry: "keyboard_shortcut" })
        setSearchAnchorRef(undefined)
        return true
      })
    },
    {
      ignoreInputs: false,
    }
  )
  createHotkey(
    { key: "/", shift: true },
    () => modal.createOpenHandler(ModalIdEnum.keyboardShortcuts)(),
    { ignoreInputs: true }
  )
  createHotkey(
    "Mod+,",
    () => {
      if (navigationLocked() && mainSurface() !== "settings") return
      track("settings", { action: "view", entry: "keyboard_shortcut" })
      if (isWidescreen()) {
        setActiveThreadId(null, { invalidateConversations: false })
        requestSettings()
        return
      }
      modal.createOpenHandler(ModalIdEnum.settings)()
    },
    { ignoreInputs: false }
  )
  createHotkey(
    "Alt+N",
    () => {
      if (navigationLocked() && mainSurface() !== "new-chat") return
      track("threads", { action: "new_chat", entry: "keyboard_shortcut" })
      setEditingSession(null)
      setActiveThreadId(null)
      requestNewChat()
    },
    { ignoreInputs: false }
  )

  // Menu button handler: always open the overlay drawer (same on all screen sizes)
  const handleSettingsClick = () => {
    track("settings", { action: "view", entry: "nav" })
    setMobileDrawerOpen(true)
  }

  return (
    <header
      role="banner"
      class={cn(
        "top-bar w-full",
        "px-3 h-[var(--header-height)] flex items-center relative z-10"
      )}
      style={{
        background: "var(--header-background, var(--background))",
      }}
    >
      <nav
        aria-label="Main navigation"
        class="flex items-center justify-between w-full"
      >
        {/* Left side - Menu + New Chat (New Chat hidden on narrow screens) */}
        <TopBarButtonGroup>
          <Show when={!isWidescreen()}>
            <TopBarIconButton
              icon={Menu}
              tooltip="Open menu"
              onClick={handleSettingsClick}
              ariaLabel="Open menu"
              data-modal-return-focus-default="true"
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
            />
          </Show>
        </TopBarButtonGroup>

        {/* Center - Brand / agent indicator */}
        <div class="flex-1 flex items-center justify-center min-w-0 px-4">
          <Show
            when={mainSurface() === "chat" && activeSession()}
            fallback={
              <Show
                when={isHomeVisible() && !activeThreadId()}
                fallback={
                  <Show
                    when={mainSurface() === "chat"}
                    fallback={<span class="hidden" />}
                  >
                    <div class="relative inline-flex items-center">
                      {/* Back to home — absolute, anchored to the badge */}
                      <Show when={!isWidescreen()}>
                        <button
                          onClick={() => {
                            if (
                              navigationLocked() &&
                              mainSurface() !== "new-chat"
                            )
                              return
                            requestNewChat()
                          }}
                          disabled={
                            navigationLocked() && mainSurface() !== "new-chat"
                          }
                          class={cn(
                            "absolute right-[calc(100%+0.5rem)] p-1.5 rounded-full transition-colors",
                            navigationLocked() && mainSurface() !== "new-chat"
                              ? "cursor-not-allowed opacity-45 grayscale"
                              : "hover:bg-muted"
                          )}
                          aria-label="New chat"
                          title={
                            navigationLocked() && mainSurface() !== "new-chat"
                              ? streamLockReason
                              : "New chat"
                          }
                        >
                          <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                        </button>
                      </Show>
                      <span class="text-sm font-medium text-foreground">
                        Main Agent
                      </span>
                    </div>
                  </Show>
                }
              >
                {/* Empty center when home screen is showing (no agent title) */}
                <span class="hidden" />
              </Show>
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
                    disabled={navigationLocked() && activeThreadId() !== null}
                    aria-label="Back to main agent"
                    title={
                      navigationLocked() && activeThreadId() !== null
                        ? streamLockReason
                        : "Back to main agent"
                    }
                  >
                    <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  Back to main agent
                </TooltipContent>
              </Tooltip>
              {/* Agent badge */}
              <div class="min-w-0 px-1">
                <span class="block text-sm font-semibold text-foreground truncate max-w-[120px] sm:max-w-[200px]">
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
                    aria-label="Edit agent"
                  >
                    <Pencil class="h-3 w-3 text-primary" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Edit agent</TooltipContent>
              </Tooltip>
            </div>
          </Show>
        </div>

        {/* Right - desktop files previewer lives as a secondary opener. */}
        <TopBarButtonGroup>
          <Show
            when={isWidescreen()}
            fallback={<span aria-hidden="true" class="h-8 w-8" />}
          >
            <TopBarIconButton
              icon={Briefcase}
              tooltip="Open files preview"
              ariaLabel="Open files preview"
              onClick={() => {
                track("artifacts", {
                  action: "view",
                  entry: "topbar_files_preview",
                })
                requestArtifactWorkspaceMode("artifacts")
                withScrollPreservation(() => setRightSidebarOpen(true))
              }}
              iconClass="h-[18px] w-[18px] text-muted-foreground group-hover:text-foreground transition-colors"
              customClass="rounded-md shadow-none"
            />
          </Show>
        </TopBarButtonGroup>
      </nav>

      {/* Quick Search Modal — Portal to modal root so it is not clipped by header */}
      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <QuickSearch
          isOpen={searchOpen()}
          onClose={() => setSearchOpen(false)}
          anchorRef={searchAnchorRef()}
        />
      </Portal>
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
  "data-modal-return-focus-default"?: "true"
  buttonRef?: (el: HTMLButtonElement) => void
  modalId?: ModalIdEnum // Optional if onClick is provided
  initialTabId?: string
  onClick?: () => void // Optional custom click handler (overrides modal behavior)
  showChevron?: "left" | "right" // Show chevron indicator (for widescreen sidebar toggle)
  customClass?: string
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
          ref={props.buttonRef}
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={props.ariaLabel}
          data-modal-return-focus-default={
            props["data-modal-return-focus-default"]
          }
          class={cn(
            "h-8 p-0 border-none shadow-none",
            "bg-transparent hover:bg-muted/60 focus:bg-muted/60 transition-colors group",
            // Widescreen sidebar toggle: wider button with chevron
            props.showChevron
              ? "h-8 w-12 rounded-l-full rounded-r-lg gap-0.5"
              : "h-8 w-8 rounded-md",
            props.customClass
          )}
        >
          <Icon class={iconClass()} />
          <Show when={props.showChevron === "right"}>
            <ChevronRight class="h-3 w-3 -ml-0.5 text-primary/70 group-hover:opacity-80 transition-opacity" />
          </Show>
          <Show when={props.showChevron === "left"}>
            <ChevronLeft class="h-3 w-3 -ml-0.5 text-primary/70 group-hover:opacity-80 transition-opacity" />
          </Show>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{props.tooltip}</TooltipContent>
    </Tooltip>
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
