import {
  ArrowLeft,
  Briefcase,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  File,
  FileAudio,
  FileImage,
  FileText,
  FolderOpen,
  LucideIcon,
  Menu,
  Pencil,
  Settings as SettingsIcon,
  Users,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, JSX, Show } from "solid-js"
import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import { settingsNavTitleForTab } from "@/components/modals/Settings/settingsNav"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  isHomeVisible,
  mainSurface,
  requestFiles,
  requestNewChat,
  requestSettings,
  returnFromFiles,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  requestArtifactWorkspaceMode,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import {
  filesSurfaceSelection,
  filesSurfaceSelectionTitle,
  filesSurfaceWorkspaceId,
  setFilesSurfaceWorkspaceId,
} from "@/hooks/useFilesSurfaceSelection"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { track } from "@/lib/analytics"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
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
  const filesWorkspaceName = (threadId: string | null) => {
    if (!threadId) return "All conversations"
    return (
      sessions().find((session) => session.id === threadId)?.title || "Agent"
    )
  }
  const navigationLocked = createMemo(() => !!streamingAssistant())
  const streamLockReason = "Wait for the current response to finish"
  const isFriendThread = () =>
    activeSession()?.metadata?.thread_type === "friend"
  const friendUsername = () => activeSession()?.metadata?.friend_username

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

  // Menu button handler: always open the overlay drawer (same on all screen sizes)
  const handleSettingsClick = () => {
    track("settings", { action: "view", entry: "nav" })
    setMobileDrawerOpen(true)
  }

  const handleFilesBack = () => {
    track("artifacts", { action: "close", entry: "mobile_topbar_back" })
    returnFromFiles()
  }

  const hideDesktopTopBar = () => isWidescreen() && mainSurface() === "files"
  const showSettingsTopBarTitle = () => mainSurface() === "settings"
  const showFilesShortcut = () =>
    mainSurface() !== "files" && mainSurface() !== "settings"
  const settingsSurfaceTitle = () =>
    settingsNavTitleForTab(settingsSurfaceTab())
  const FilesSelectionIcon = () => {
    const kind = filesSurfaceSelection().kind.toLowerCase()
    if (kind.includes("image")) return FileImage
    if (
      kind.includes("pdf") ||
      kind.includes("markdown") ||
      kind.includes("doc")
    )
      return FileText
    if (kind.includes("audio")) return FileAudio
    return File
  }
  const renderQuickSearch = () => (
    <Portal mount={document.getElementById("modal-root") ?? document.body}>
      <QuickSearch
        isOpen={searchOpen()}
        onClose={() => setSearchOpen(false)}
        anchorRef={searchAnchorRef()}
      />
    </Portal>
  )

  return (
    <Show when={!hideDesktopTopBar()} fallback={renderQuickSearch()}>
      <header
        role="banner"
        class={cn(
          "top-bar w-full",
          "px-3 h-[var(--header-height)] flex items-center relative z-10",
          showSettingsTopBarTitle() && "border-b border-border",
          !isWidescreen() &&
            mainSurface() === "files" &&
            filesSurfaceSelectionTitle() &&
            "hidden"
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
              <Show
                when={mainSurface() === "files"}
                fallback={
                  <TopBarIconButton
                    icon={Menu}
                    tooltip="Open menu"
                    onClick={handleSettingsClick}
                    ariaLabel="Open menu"
                    data-modal-return-focus-default="true"
                    iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
                  />
                }
              >
                <TopBarIconButton
                  icon={ArrowLeft}
                  tooltip="Back"
                  onClick={handleFilesBack}
                  ariaLabel="Back"
                  iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
                />
              </Show>
            </Show>
            <Show when={showSettingsTopBarTitle()}>
              <div class="flex min-w-0 items-center gap-2 pl-1">
                <SettingsIcon
                  class="h-5 w-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <h1 class="min-w-0 truncate font-serif text-xl font-bold leading-tight text-foreground">
                  {settingsSurfaceTitle()}
                </h1>
              </div>
            </Show>
            <Show when={!isWidescreen() && mainSurface() === "files"}>
              <div class="flex min-w-0 items-center gap-2 pl-1">
                <Briefcase class="h-4 w-4 shrink-0 text-primary" />
                <span class="shrink-0 truncate font-serif text-lg font-bold leading-tight text-foreground">
                  Files
                </span>
                <Show when={filesSurfaceSelectionTitle()}>
                  {(title) => (
                    <>
                      <span class="h-4 w-px shrink-0 bg-border" />
                      <span class="flex min-w-0 max-w-[14.5rem] items-center gap-1.5 rounded-sm bg-muted/20 px-1.5 py-0.5 text-muted-foreground">
                        {(() => {
                          const Icon = FilesSelectionIcon()
                          return (
                            <Icon class="h-3.5 w-3.5 shrink-0 text-primary" />
                          )
                        })()}
                        <span class="min-w-0 truncate font-mono text-[11px] font-semibold leading-tight">
                          {title()}
                        </span>
                      </span>
                    </>
                  )}
                </Show>
              </div>
            </Show>
          </TopBarButtonGroup>

          <Show when={false}>
            <div class="absolute left-1/2 top-1/2 z-10 min-w-0 -translate-x-1/2 -translate-y-1/2">
              <DropdownMenu>
                <DropdownMenuTrigger
                  class={cn(
                    "flex h-8 min-w-0 max-w-[11rem] items-center gap-1.5 rounded-md border border-border bg-muted/20 px-2",
                    "text-xs font-semibold text-foreground transition-colors hover:bg-muted/45",
                    "focus:outline-none focus:ring-2 focus:ring-primary/35"
                  )}
                  aria-label="Select file workspace"
                >
                  <FolderOpen class="h-3.5 w-3.5 shrink-0 text-primary" />
                  <span class="min-w-0 truncate">
                    {filesWorkspaceName(filesSurfaceWorkspaceId())}
                  </span>
                  <ChevronDown class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </DropdownMenuTrigger>
                <DropdownMenuContent class="w-60">
                  <DropdownMenuItem
                    onClick={() => setFilesSurfaceWorkspaceId(null)}
                    class="flex cursor-pointer items-center justify-between gap-2"
                  >
                    <span class="min-w-0 truncate">All conversations</span>
                    <Check
                      class={cn(
                        "h-4 w-4 shrink-0 text-primary",
                        filesSurfaceWorkspaceId() === null
                          ? "opacity-100"
                          : "opacity-0"
                      )}
                    />
                  </DropdownMenuItem>
                  <For each={sessions()}>
                    {(session) => (
                      <DropdownMenuItem
                        onClick={() => setFilesSurfaceWorkspaceId(session.id)}
                        class="flex cursor-pointer items-center justify-between gap-2"
                      >
                        <span class="min-w-0 truncate">
                          {filesWorkspaceName(session.id)}
                        </span>
                        <Check
                          class={cn(
                            "h-4 w-4 shrink-0 text-primary",
                            filesSurfaceWorkspaceId() === session.id
                              ? "opacity-100"
                              : "opacity-0"
                          )}
                        />
                      </DropdownMenuItem>
                    )}
                  </For>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </Show>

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
                {/* Thread badge */}
                <div
                  class={cn(
                    "flex items-center gap-2 px-3.5 py-1.5 rounded-full border",
                    isFriendThread()
                      ? "bg-teal-500/10 border-teal-500/20"
                      : "bg-primary/10 border-primary/20"
                  )}
                >
                  <Show
                    when={isFriendThread()}
                    fallback={
                      <img
                        src="/icons/clear/ditto-icon-192x192.png"
                        alt=""
                        class="h-5 w-5"
                      />
                    }
                  >
                    <Users class="h-4 w-4 text-teal-500" />
                  </Show>
                  <span
                    class={cn(
                      "block text-sm font-semibold truncate max-w-[120px] sm:max-w-[200px]",
                      isFriendThread() ? "text-teal-500" : "text-primary"
                    )}
                  >
                    {activeThreadName()}
                  </span>
                </div>
                <Show when={isFriendThread() && friendUsername()}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span class="text-xs text-teal-500/70 font-medium">
                        @{friendUsername()}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="bottom">
                      This thread has access to {friendUsername()}'s memories
                    </TooltipContent>
                  </Tooltip>
                </Show>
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

          {/* Right - files previewer button (desktop opens right pane, mobile opens files surface). */}
          <TopBarButtonGroup>
            <Show
              when={showFilesShortcut()}
              fallback={<span aria-hidden="true" class="h-8 w-8" />}
            >
              <TopBarIconButton
                icon={Briefcase}
                tooltip="Open files"
                ariaLabel="Open files"
                onClick={() => {
                  track("artifacts", {
                    action: "view",
                    entry: "topbar_files_preview",
                  })
                  if (isWidescreen()) {
                    requestArtifactWorkspaceMode("artifacts")
                    withScrollPreservationSync(() => setRightSidebarOpen(true))
                  } else {
                    requestFiles()
                  }
                }}
                iconClass="h-[18px] w-[18px] text-muted-foreground group-hover:text-foreground transition-colors"
                customClass="rounded-md shadow-none"
              />
            </Show>
          </TopBarButtonGroup>
        </nav>

        {/* Quick Search Modal — Portal to modal root so it is not clipped by header */}
        {renderQuickSearch()}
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

const TopBarButtonGroup: Component<{ children: JSX.Element }> = (props) => (
  <div class="flex min-w-0 items-center gap-1">{props.children}</div>
)

export default TopBar
