import {
  Briefcase,
  Code2,
  LucideIcon,
  MessageSquare,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  X,
} from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"

import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import {
  type SettingsNavItem,
  settingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  mainSurface,
  requestCodeWorkspace,
  requestFiles,
  requestMemories,
  requestNewChat,
  requestSettings,
  returnFromSettings,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useAgentArtifactCount } from "@/hooks/useAgentArtifacts"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"
import { getPlatformInfo } from "@/lib/platform"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { ThreadSidebarContent } from "./ThreadSidebarContent"
import { useTheme } from "@/components/theme-provider"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { usePersistentAvatarSrc } from "@/hooks/usePersistentAvatarSrc"

interface MenuPanelContentProps {
  onClose: () => void
  compact?: boolean
  persistent?: boolean
  onToggleCompact?: () => void
  hidePrimaryNavigation?: boolean
}

interface SidebarAction {
  label: string
  icon: LucideIcon
  onClick: () => void
  selected?: boolean
  disabled?: boolean
  disabledReason?: string
  badge?: number
}

const { modKey } = getPlatformInfo()

const compactBadgeLabel = (count?: number) => {
  if (!count || count <= 0) return undefined
  return count > 999 ? "999+" : String(count)
}

/**
 * Shared content for the left menu panel — used by both
 * the mobile ThreadDrawer and the desktop left sidebar.
 */
export function MenuPanelContent(props: MenuPanelContentProps) {
  const { streamingAssistant } = useConversationHistory()
  const { sessions, setActiveThreadId } = useThreads()
  const { count: runningJobCount } = useRunningJobCount()
  const artifactCount = useAgentArtifactCount(() =>
    sessions().map((session) => session.id)
  )
  const memoryCount = useMemoryCount()
  const { user } = useAuth()
  const userQuery = useUser()

  const displayName = () => {
    const profile = userQuery.data
    if (profile?.firstName || profile?.lastName) {
      return [profile.firstName, profile.lastName].filter(Boolean).join(" ")
    }
    return user()?.displayName || "User"
  }
  const initials = () => {
    const name = displayName()
    const parts = name.split(" ").filter(Boolean)
    if (parts.length === 0) return "U"
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
  }
  const photoURL = () => userQuery.data?.avatarURL || user()?.photoURL
  const avatarSrc = usePersistentAvatarSrc(photoURL)

  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchAnchorRef, setQuickSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)
  let quickSearchButtonRef: HTMLButtonElement | undefined
  const navigationLocked = createMemo(() => !!streamingAssistant())
  const isSurfaceSwitchDisabled = (surface: ReturnType<typeof mainSurface>) =>
    navigationLocked() && mainSurface() !== surface
  const streamLockReason = "Wait for the current response to finish"

  const handleSettings = () => {
    if (isSurfaceSwitchDisabled("settings")) return
    track("settings", { action: "view", entry: "drawer" })
    requestSettings()
    if (!props.persistent) props.onClose()
  }

  const handleBackFromSettings = () => {
    track("settings", { action: "close", context: "sidebar_footer" })
    returnFromSettings()
    if (!props.persistent) props.onClose()
  }

  const handleProfileClick = () => {
    if (mainSurface() === "settings") {
      handleBackFromSettings()
    } else {
      handleSettings()
    }
  }

  const openNewChat = () => {
    if (isSurfaceSwitchDisabled("new-chat")) return
    track("threads", { action: "new_chat", entry: "sidebar_nav" })
    setActiveThreadId(null)
    requestNewChat()
    if (!props.persistent) props.onClose()
  }

  const openArtifacts = () => {
    if (isSurfaceSwitchDisabled("files")) return
    track("artifacts", { action: "view", entry: "sidebar_nav" })
    setActiveThreadId(null, { invalidateConversations: false })
    setRightSidebarOpen(false)
    requestFiles()
    if (!props.persistent) props.onClose()
  }

  const openMemories = () => {
    if (isSurfaceSwitchDisabled("memories")) return
    track("memories", { action: "view", entry: "sidebar_nav" })
    setActiveThreadId(null, { invalidateConversations: false })
    setRightSidebarOpen(false)
    requestMemories()
    if (!props.persistent) props.onClose()
  }

  const openCodeWorkspace = () => {
    if (isSurfaceSwitchDisabled("code")) return
    track("code-workspace", { action: "view", entry: "sidebar_nav" })
    setActiveThreadId(null, { invalidateConversations: false })
    setRightSidebarOpen(false)
    requestCodeWorkspace()
    if (!props.persistent) props.onClose()
  }

  const primaryActions = (): SidebarAction[] => [
    {
      label: "Chats",
      icon: MessageSquare,
      onClick: openNewChat,
      selected: mainSurface() === "new-chat" || mainSurface() === "chat",
      disabled: isSurfaceSwitchDisabled("new-chat"),
      disabledReason: streamLockReason,
      badge: sessions().length,
    },
    {
      label: "Files",
      icon: Briefcase,
      onClick: openArtifacts,
      selected: mainSurface() === "files",
      disabled: isSurfaceSwitchDisabled("files"),
      disabledReason: streamLockReason,
      badge: artifactCount.data,
    },
    {
      label: "Code",
      icon: Code2,
      onClick: openCodeWorkspace,
      selected: mainSurface() === "code" || mainSurface() === "agent-tasks",
      disabled: isSurfaceSwitchDisabled("code"),
      disabledReason: streamLockReason,
      badge: runningJobCount(),
    },
    {
      label: "Memories",
      icon: Network,
      onClick: openMemories,
      selected: mainSurface() === "memories",
      disabled: isSurfaceSwitchDisabled("memories"),
      disabledReason: streamLockReason,
      badge: memoryCount.count,
    },
  ]

  const openQuickSearch = () => {
    track("search", { action: "view", entry: "sidebar" })
    setQuickSearchAnchorRef(quickSearchButtonRef)
    setQuickSearchOpen(true)
  }

  const closeQuickSearch = () => {
    setQuickSearchOpen(false)
    if (!props.persistent) props.onClose()
  }

  const closeControl = () => {
    if (props.persistent) {
      props.onToggleCompact?.()
      return
    }
    props.onClose()
  }

  return (
    <div
      class={cn(
        "flex flex-col h-full bg-background",
        props.compact && "items-center"
      )}
      data-menu-panel
      data-compact={props.compact ? "true" : undefined}
    >
      <Show when={props.compact}>
        <div
          class={cn(
            "w-full border-b border-border shrink-0",
            props.compact
              ? "grid h-[var(--header-height)] place-items-center"
              : "flex h-11 items-center justify-end px-2"
          )}
        >
          <button
            onClick={closeControl}
            class="flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={
              props.persistent
                ? props.compact
                  ? "Expand sidebar"
                  : "Compress sidebar"
                : "Close menu"
            }
          >
            <Show when={props.persistent} fallback={<X class="h-5 w-5" />}>
              <PanelLeftOpen class="sidebar-toggle-icon h-4 w-4" />
            </Show>
          </button>
        </div>
      </Show>

      <div
        class={cn("flex min-h-0 flex-1 flex-col", props.compact && "w-full")}
      >
        <Switch>
          <Match when={mainSurface() === "settings"}>
            <SettingsSidebarNav
              compact={props.compact}
              persistent={props.persistent}
              onCloseControl={closeControl}
              onNavigate={() => {
                if (!props.persistent) props.onClose()
              }}
            />
          </Match>
          <Match when={true}>
            <DefaultSidebarNav
              compact={props.compact}
              persistent={props.persistent}
              onClose={props.onClose}
              quickSearchButtonRef={(el) => {
                quickSearchButtonRef = el
              }}
              onOpenQuickSearch={openQuickSearch}
              onCloseControl={closeControl}
              actions={primaryActions()}
              hidePrimaryNavigation={props.hidePrimaryNavigation}
            />
          </Match>
        </Switch>
      </div>

      {/* Footer: user profile card & settings button matching the prototype. */}
      <div class="border-t border-border shrink-0 p-4">
        <Show
          when={props.compact}
          fallback={
            <button
              onClick={handleProfileClick}
              class="w-full flex items-center gap-3 px-4 py-3 rounded-lg hover:bg-sidebar-accent hover:text-foreground text-muted-foreground transition-colors text-left"
              aria-label="Settings"
            >
              <Show
                when={avatarSrc()}
                fallback={
                  <div class="w-9 h-9 rounded-full bg-primary/20 text-primary flex items-center justify-center text-sm font-semibold paper-1">
                    {initials()}
                  </div>
                }
              >
                <img
                  src={avatarSrc()}
                  alt={displayName()}
                  class="w-9 h-9 rounded-full object-cover paper-1"
                />
              </Show>
              <div class="flex-1 text-left min-w-0">
                <div class="text-sm font-semibold truncate text-foreground">
                  {displayName()}
                </div>
                <div class="text-xs text-muted-foreground">Settings</div>
              </div>
            </button>
          }
        >
          <Tooltip placement="right">
            <TooltipTrigger asChild>
              <button
                onClick={handleProfileClick}
                class="mx-auto flex h-10 w-10 items-center justify-center rounded-lg hover:bg-sidebar-accent transition-colors"
                aria-label="Settings"
              >
                <Show
                  when={avatarSrc()}
                  fallback={
                    <div class="w-9 h-9 rounded-full bg-primary/20 text-primary flex items-center justify-center text-sm font-semibold paper-1">
                      {initials()}
                    </div>
                  }
                >
                  <img
                    src={avatarSrc()}
                    alt={displayName()}
                    class="w-9 h-9 rounded-full object-cover paper-1"
                  />
                </Show>
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" gapSize={8}>
              {displayName()} - Settings
            </TooltipContent>
          </Tooltip>
        </Show>
      </div>

      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <QuickSearch
          isOpen={quickSearchOpen()}
          onClose={closeQuickSearch}
          anchorRef={quickSearchAnchorRef()}
        />
      </Portal>
    </div>
  )
}

function SettingsSidebarNav(props: {
  compact?: boolean
  persistent?: boolean
  onCloseControl?: () => void
  onNavigate?: () => void
}) {
  const navigateToSettingsItem = (item: SettingsNavItem) => {
    setSettingsSurfaceTab(item.id)
    track("settings", {
      action: "navigate",
      context: item.id,
    })
    props.onNavigate?.()
  }

  return (
    <>
      <Show when={props.persistent && !props.compact}>
        <div class="flex h-[var(--header-height)] shrink-0 items-center justify-between border-b border-border px-3">
          <div class="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Settings
          </div>
          <button
            onClick={props.onCloseControl}
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            aria-label="Compress sidebar"
            title="Compress sidebar"
          >
            <PanelLeftClose class="sidebar-toggle-icon h-4 w-4" />
          </button>
        </div>
      </Show>
      <div
        class={cn(
          "flex-1 min-h-0 overflow-y-auto",
          props.compact ? "w-full px-0 py-2" : "px-2 py-2"
        )}
      >
        <Show when={!props.compact && !props.persistent}>
          <div class="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Settings
          </div>
        </Show>
        <div class={cn(props.compact ? "grid auto-rows-[44px]" : "space-y-1")}>
          <For each={settingsNavItems()}>
            {(item) => (
              <Show
                when={props.compact}
                fallback={
                  <button
                    type="button"
                    onClick={() => navigateToSettingsItem(item)}
                    class={cn(
                      "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                      settingsSurfaceTab() === item.id
                        ? "bg-muted text-foreground ring-1 ring-border/70"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      item.customClass === "danger" && "text-destructive"
                    )}
                  >
                    <span class="h-4 w-4 shrink-0 text-primary/85">
                      {item.icon}
                    </span>
                    <span class="truncate">{item.label}</span>
                  </button>
                }
              >
                <SettingsNavIconButton
                  item={item}
                  onSelect={navigateToSettingsItem}
                />
              </Show>
            )}
          </For>
        </div>
      </div>
    </>
  )
}

function DefaultSidebarNav(props: {
  compact?: boolean
  persistent?: boolean
  onClose?: () => void
  quickSearchButtonRef: (el: HTMLButtonElement) => void
  onOpenQuickSearch: () => void
  onCloseControl: () => void
  actions: SidebarAction[]
  hidePrimaryNavigation?: boolean
}) {
  const theme = useTheme()
  const isDark = () => theme.effectiveTheme() === "dark"
  const toggleTheme = () => theme.setTheme(isDark() ? "light" : "dark")

  const smileLogo = (
    <span class="ditto-presence-mark ditto-presence-mark-md" aria-label="Ditto">
      D
    </span>
  )

  const newChatAction =
    props.actions.find((a) => a.label === "Chats")?.onClick ?? (() => undefined)

  return (
    <>
      {/* 1. Header with Logo and Theme Toggle */}
      <div
        class={cn(
          "border-b border-border shrink-0",
          props.compact ? "px-0 py-4" : "px-6 py-6"
        )}
      >
        <Show
          when={props.compact}
          fallback={
            <div class="flex items-center justify-between mb-6">
              <div class="flex min-w-0 items-center">
                <div class="flex h-8 min-w-0 items-center select-none">
                  <img
                    src={
                      isDark()
                        ? "/assets/ditto-logo-text-sidebar.png"
                        : "/assets/ditto-logo-text.png"
                    }
                    alt="Ditto"
                    class="h-9 w-auto max-w-[132px] object-contain"
                    draggable={false}
                  />
                </div>
              </div>
              <div class="flex items-center gap-1">
                <button
                  onClick={toggleTheme}
                  class="p-2 rounded-lg hover:bg-sidebar-accent text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                  aria-label="Toggle theme"
                >
                  <Show when={isDark()} fallback={<Moon class="w-4 h-4" />}>
                    <Sun class="w-4 h-4" />
                  </Show>
                </button>
                <Show when={!props.persistent}>
                  <button
                    onClick={props.onCloseControl}
                    class="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                    aria-label="Close menu"
                  >
                    <X class="h-5 w-5" />
                  </button>
                </Show>
              </div>
            </div>
          }
        >
          <div class="flex flex-col items-center gap-3 mb-4">
            <div class="flex h-10 w-10 items-center justify-center rounded-full">
              {smileLogo}
            </div>
            <button
              onClick={toggleTheme}
              class="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
              aria-label="Toggle theme"
            >
              <Show when={isDark()} fallback={<Moon class="w-4 h-4" />}>
                <Sun class="w-4 h-4" />
              </Show>
            </button>
          </div>
        </Show>

        {/* 2. Primary New Chat CTA */}
        <Show
          when={props.compact}
          fallback={
            <button
              onClick={newChatAction}
              class="w-full bg-primary text-primary-foreground px-4 py-3 rounded-lg flex items-center justify-center gap-2 hover:opacity-90 transition-all paper-2 focus:outline-none focus:ring-2 focus:ring-primary/50"
            >
              <Plus class="w-4 h-4" />
              <span style={{ "font-weight": "500" }}>New Chat</span>
            </button>
          }
        >
          <Tooltip placement="right">
            <TooltipTrigger asChild>
              <button
                onClick={newChatAction}
                class="mx-auto flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-all hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary/35"
                aria-label="New Chat"
              >
                <Plus class="w-4 h-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" gapSize={8}>
              New Chat
            </TooltipContent>
          </Tooltip>
        </Show>
      </div>

      {/* 3. Search Box Container */}
      <div
        class={cn(
          "border-b border-border shrink-0",
          props.compact ? "px-0 py-3" : "px-4 py-4"
        )}
      >
        <Show
          when={props.compact}
          fallback={
            <button
              ref={props.quickSearchButtonRef}
              onClick={props.onOpenQuickSearch}
              class="w-full relative bg-input border border-border rounded-lg pl-10 pr-4 py-2.5 text-sm text-left text-muted-foreground hover:bg-muted/30 transition-all paper-1 flex items-center focus:outline-none focus:ring-2 focus:ring-primary/50"
              aria-label="Search"
            >
              <Search class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <span>Search...</span>
            </button>
          }
        >
          <Tooltip placement="right">
            <TooltipTrigger asChild>
              <button
                ref={props.quickSearchButtonRef}
                onClick={props.onOpenQuickSearch}
                class="mx-auto flex h-10 w-10 items-center justify-center rounded-lg hover:bg-sidebar-accent text-muted-foreground hover:text-foreground transition-colors focus:outline-none"
                aria-label="Search"
              >
                <Search class="w-5 h-5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right" gapSize={8}>
              Search ({modKey}K)
            </TooltipContent>
          </Tooltip>
        </Show>
      </div>

      <Show when={!props.hidePrimaryNavigation}>
        {/* 4. Navigation Menu Items */}
        <div
          class={cn(
            "border-b border-border shrink-0",
            props.compact ? "px-0 py-3" : "px-4 py-4"
          )}
        >
          <div class={cn(props.compact ? "flex flex-col gap-2" : "space-y-1")}>
            <For each={props.actions}>
              {(action) => {
                const displayCount = createMemo(() => action.badge)
                const compactCount = createMemo(() =>
                  compactBadgeLabel(displayCount())
                )

                return (
                  <Show
                    when={props.compact}
                    fallback={
                      <button
                        type="button"
                        onClick={action.onClick}
                        disabled={action.disabled}
                        class={cn(
                          "w-full flex items-center gap-3 px-4 py-3 rounded-lg transition-all text-left text-sm font-medium",
                          action.selected
                            ? "bg-primary/15 text-primary paper-1"
                            : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                        )}
                        aria-current={action.selected ? "page" : undefined}
                      >
                        <action.icon
                          class={cn(
                            "w-5 h-5",
                            action.selected
                              ? "text-primary"
                              : "text-muted-foreground"
                          )}
                        />
                        <span class="flex-1 truncate">{action.label}</span>
                        <Show
                          when={
                            displayCount() !== undefined && displayCount()! > 0
                          }
                        >
                          <span
                            class={cn(
                              "text-xs px-2 py-0.5 rounded-full font-semibold",
                              action.selected
                                ? "bg-primary/20 text-primary"
                                : "bg-muted text-muted-foreground"
                            )}
                          >
                            {displayCount()}
                          </span>
                        </Show>
                      </button>
                    }
                  >
                    <Tooltip placement="right">
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={action.onClick}
                          disabled={action.disabled}
                          class={cn(
                            "relative mx-auto flex h-10 w-10 items-center justify-center rounded-lg transition-all",
                            action.selected
                              ? "bg-primary/15 text-primary paper-1"
                              : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
                          )}
                          aria-label={action.label}
                        >
                          <action.icon
                            class={cn(
                              "w-5 h-5",
                              action.selected
                                ? "text-primary"
                                : "text-muted-foreground"
                            )}
                          />
                          <Show when={compactCount()}>
                            <span
                              class={cn(
                                "absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none shadow-sm ring-2 ring-background",
                                action.selected
                                  ? "bg-primary text-primary-foreground"
                                  : "bg-foreground text-background"
                              )}
                            >
                              {compactCount()}
                            </span>
                          </Show>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" gapSize={8}>
                        {action.label}
                      </TooltipContent>
                    </Tooltip>
                  </Show>
                )
              }}
            </For>
          </div>
        </div>
      </Show>

      {/* 5. Active Thread Sidebar List */}
      <div
        class={cn(
          "flex-1 min-h-0 overflow-y-auto mt-2",
          props.compact && "w-full"
        )}
      >
        <ThreadSidebarContent
          onClose={props.onClose}
          compact={props.compact}
          persistent={props.persistent}
        />
      </div>
    </>
  )
}

function SettingsNavIconButton(props: {
  item: SettingsNavItem
  onSelect: (item: SettingsNavItem) => void
}) {
  return (
    <Tooltip placement="right">
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => props.onSelect(props.item)}
          class={cn(
            "mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35",
            settingsSurfaceTab() === props.item.id &&
              "bg-muted text-foreground ring-1 ring-border/70",
            props.item.customClass === "danger" && "text-destructive"
          )}
          aria-label={props.item.label}
          aria-current={
            settingsSurfaceTab() === props.item.id ? "page" : undefined
          }
        >
          <span class="text-primary/85">{props.item.icon}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" gapSize={8}>
        {props.item.label}
      </TooltipContent>
    </Tooltip>
  )
}
