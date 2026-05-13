import {
  ArrowLeft,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  LucideIcon,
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
    track("threads", { action: "new_chat", entry: "topbar_back" })
    setActiveThreadId(null)
    requestNewChat()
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

  const openMobileMenu = () => {
    track("navigation", { action: "open_mobile_menu", entry: "topbar" })
    setMobileDrawerOpen(true)
  }

  const hideDesktopTopBar = () => isWidescreen() && mainSurface() === "files"

  return (
    <Show when={!hideDesktopTopBar()}>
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
          <TopBarButtonGroup>
            <Show when={!isWidescreen()}>
              <MobileMenuButton onClick={openMobileMenu} />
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
                          aria-label="Back to new chat"
                          title={
                            navigationLocked() && mainSurface() !== "new-chat"
                              ? streamLockReason
                              : "Back to new chat"
                          }
                        >
                          <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                        </button>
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
                      aria-label="Back to new chat"
                      title={
                        navigationLocked() && activeThreadId() !== null
                          ? streamLockReason
                          : "Back to new chat"
                      }
                    >
                      <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    Back to new chat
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
              when={isWidescreen() && mainSurface() !== "files"}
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
    </Show>
  )
}

interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  ariaLabel: string
  onClick: () => void
  active?: boolean
  disabled?: boolean
  iconClass?: string
  customClass?: string
  showChevron?: "left" | "right" // Show chevron indicator (for widescreen sidebar toggle)
  chevronActive?: boolean // Whether chevron should appear active/expanded
  "data-modal-return-focus-default"?: string
}

const TopBarIconButton: Component<TopBarIconButtonProps> = (props) => {
  const [isHovered, setIsHovered] = createSignal(false)

  return (
    <div class="relative flex items-center">
      <Show when={props.showChevron === "left"}>
        <ChevronLeft
          class={cn(
            "h-3 w-3 text-muted-foreground/60 transition-all",
            props.chevronActive && "text-primary rotate-180",
            isHovered() && "text-primary"
          )}
        />
      </Show>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            class={cn(
              "group relative flex h-8 w-8 items-center justify-center rounded-lg transition-all duration-200",
              "text-muted-foreground hover:text-foreground",
              "hover:bg-muted/70 active:bg-muted",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              props.active &&
                "bg-accent text-accent-foreground shadow-sm ring-1 ring-border",
              props.disabled && "opacity-50 cursor-not-allowed",
              props.customClass
            )}
            onClick={props.onClick}
            disabled={props.disabled}
            aria-label={props.ariaLabel}
            aria-pressed={props.active}
            data-modal-return-focus-default={
              props["data-modal-return-focus-default"]
            }
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            type="button"
          >
            <props.icon class={cn("h-4 w-4 transition-all", props.iconClass)} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{props.tooltip}</TooltipContent>
      </Tooltip>
      <Show when={props.showChevron === "right"}>
        <ChevronRight
          class={cn(
            "h-3 w-3 text-muted-foreground/60 transition-all",
            props.chevronActive && "text-primary rotate-180",
            isHovered() && "text-primary"
          )}
        />
      </Show>
    </div>
  )
}

const TopBarButtonGroup: Component<{ children?: JSX.Element }> = (props) => (
  <div class="flex items-center gap-1">{props.children}</div>
)

const MobileMenuButton: Component<{ onClick: () => void }> = (props) => (
  <button
    type="button"
    class="group flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    onClick={props.onClick}
    aria-label="Open menu"
    data-mobile-sidebar-trigger="true"
  >
    <span class="flex h-5 w-5 flex-col justify-center gap-[5px]">
      <span class="block h-[1.5px] w-5 rounded-full bg-current transition-colors" />
      <span class="block h-[1.5px] w-5 rounded-full bg-current transition-colors" />
      <span class="block h-[1.5px] w-3.5 rounded-full bg-current transition-colors" />
    </span>
  </button>
)

export default TopBar
