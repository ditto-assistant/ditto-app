import {
  ArrowLeft,
  Brain,
  Briefcase,
  Keyboard,
  LogOut,
  LucideIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SquarePen,
  X,
} from "lucide-solid"
import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js"
import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import {
  type SettingsNavItem,
  settingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  mainSurface,
  requestDashboard,
  requestFiles,
  requestMainAgent,
  requestNewChat,
  requestSettings,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { getPlatformInfo } from "@/lib/platform"
import { track } from "@/lib/analytics"
import { cn } from "@/lib/utils"
import { ThreadSidebarContent } from "./ThreadSidebarContent"

interface MenuPanelContentProps {
  onClose: () => void
  compact?: boolean
  persistent?: boolean
  onToggleCompact?: () => void
}

interface SidebarAction {
  label: string
  icon: LucideIcon
  onClick: () => void
  selected?: boolean
  disabled?: boolean
  disabledReason?: string
}

const { modKey } = getPlatformInfo()

/**
 * Shared content for the left menu panel — used by both
 * the mobile ThreadDrawer and the desktop left sidebar.
 */
export function MenuPanelContent(props: MenuPanelContentProps) {
  const modal = useModal()
  const { user, signOut } = useAuth()
  const userQuery = useUser()
  const { streamingAssistant } = useConversationHistory()
  const { setSidebarOpen } = createMemoryNetwork({ optional: true })
  const { setLeftSidebarOpen } = useSettingsSidebar()
  const { setActiveThreadId } = useThreads()
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchAnchorRef, setQuickSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)
  let quickSearchButtonRef: HTMLButtonElement | undefined
  const navigationLocked = createMemo(() => !!streamingAssistant())
  const isSurfaceSwitchDisabled = (surface: ReturnType<typeof mainSurface>) =>
    navigationLocked() && mainSurface() !== surface
  const streamLockReason = "Wait for the current response to finish"

  const focusMenuTrigger = () => {
    document
      .querySelector<HTMLElement>("[data-modal-return-focus-default='true']")
      ?.focus()
  }

  // Prefer backend firstName/lastName (editable in Settings) over Firebase
  // displayName, which doesn't update when the user edits their name or
  // when their linked Google account profile name changes.
  const displayName = createMemo(() => {
    if (!userQuery.isLoading) {
      const firstName = userQuery.data?.firstName
      const lastName = userQuery.data?.lastName
      if (firstName && lastName) return `${firstName} ${lastName}`
      if (firstName) return firstName
    }
    return user()?.displayName || "User"
  })

  const handleSettings = () => {
    if (isSurfaceSwitchDisabled("settings")) return
    track("settings", { action: "view", entry: "drawer" })
    setActiveThreadId(null, { invalidateConversations: false })
    requestSettings()
    if (!props.persistent) props.onClose()
  }

  const handleKeyboardShortcuts = () => {
    track("keyboard_shortcuts", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.keyboardShortcuts)()
    if (!props.persistent) props.onClose()
  }

  const handleLogout = () => {
    const hasSeenTOS = localStorage.getItem("hasSeenTOS")
    localStorage.clear()
    if (hasSeenTOS) {
      localStorage.setItem("hasSeenTOS", hasSeenTOS)
    }
    signOut()
    setLeftSidebarOpen(false)
  }

  const openQuickSearch = () => {
    track("search", { action: "view", entry: "sidebar" })
    setQuickSearchAnchorRef(quickSearchButtonRef)
    setQuickSearchOpen(true)
  }

  const closeQuickSearch = () => {
    setQuickSearchOpen(false)
    if (!props.persistent) props.onClose()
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
    setSidebarOpen(false)
    requestFiles()
    if (!props.persistent) props.onClose()
  }

  const openDashboard = () => {
    if (isSurfaceSwitchDisabled("dashboard")) return
    track("dashboard", { action: "view", entry: "sidebar_nav" })
    setActiveThreadId(null, { invalidateConversations: false })
    requestDashboard()
    if (!props.persistent) props.onClose()
  }

  const primaryActions = (): SidebarAction[] => [
    {
      label: "New chat",
      icon: SquarePen,
      onClick: openNewChat,
      selected: mainSurface() === "new-chat",
      disabled: isSurfaceSwitchDisabled("new-chat"),
      disabledReason: streamLockReason,
    },
    {
      label: "Dashboard",
      icon: Brain,
      onClick: openDashboard,
      selected: mainSurface() === "dashboard",
      disabled: isSurfaceSwitchDisabled("dashboard"),
      disabledReason: streamLockReason,
    },
    {
      label: "Files",
      icon: Briefcase,
      onClick: openArtifacts,
      selected: mainSurface() === "files",
      disabled: isSurfaceSwitchDisabled("files"),
      disabledReason: streamLockReason,
    },
  ]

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
      <Show when={props.compact || !props.persistent}>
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
            <SettingsSidebarNav compact={props.compact} />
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
            />
          </Match>
        </Switch>
      </div>

      {/* Footer: Profile + Settings + Logout */}
      <div
        class={cn(
          "border-t border-border shrink-0",
          props.compact ? "w-full py-1" : "px-3 py-2.5"
        )}
      >
        <div
          class={cn(
            "flex items-center",
            props.compact ? "flex-col gap-1" : "gap-2.5"
          )}
        >
          <Show
            when={user()?.photoURL}
            fallback={
              <div
                class={cn(
                  "rounded-full bg-muted flex items-center justify-center shrink-0",
                  props.compact ? "h-10 w-10" : "h-8 w-8"
                )}
              >
                <span class="text-xs font-medium text-muted-foreground">
                  {displayName().charAt(0).toUpperCase()}
                </span>
              </div>
            }
          >
            <img
              src={user()!.photoURL!}
              alt=""
              class={cn(
                "rounded-full shrink-0",
                props.compact ? "h-10 w-10" : "h-8 w-8"
              )}
            />
          </Show>
          <Show when={!props.compact}>
            <div class="flex-1 min-w-0">
              <div class="text-sm font-medium truncate">{displayName()}</div>
              <div class="text-xs text-muted-foreground truncate">
                {user()?.email}
              </div>
            </div>
          </Show>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleSettings}
            class={cn(
              "shrink-0 text-muted-foreground hover:text-foreground",
              isSurfaceSwitchDisabled("settings") &&
                "opacity-45 hover:text-muted-foreground",
              props.compact ? "h-10 w-10 rounded-md" : "h-8 w-8"
            )}
            aria-label="Settings"
            disabled={isSurfaceSwitchDisabled("settings")}
            title={
              isSurfaceSwitchDisabled("settings")
                ? streamLockReason
                : "Settings"
            }
          >
            <Settings class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleKeyboardShortcuts}
            class={cn(
              "shrink-0 text-muted-foreground hover:text-foreground",
              props.compact ? "h-10 w-10 rounded-md" : "h-8 w-8"
            )}
            aria-label="Keyboard shortcuts"
          >
            <Keyboard class="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleLogout}
            class={cn(
              "shrink-0 text-muted-foreground hover:text-destructive",
              props.compact ? "h-10 w-10 rounded-md" : "h-8 w-8"
            )}
            aria-label="Log out"
          >
            <LogOut class="h-4 w-4" />
          </Button>
        </div>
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

interface SidebarIconButtonProps {
  icon: LucideIcon
  label: string
  onClick: () => void
  buttonRef?: (el: HTMLButtonElement) => void
  selected?: boolean
  disabled?: boolean
  disabledReason?: string
}

function SettingsSidebarNav(props: { compact?: boolean }) {
  return (
    <>
      <div
        class={cn(
          "shrink-0 border-b border-border",
          props.compact ? "grid w-full auto-rows-[44px] pb-1" : "px-2 py-2"
        )}
      >
        <Show
          when={props.compact}
          fallback={
            <button
              type="button"
              onClick={() => requestMainAgent()}
              class="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            >
              <ArrowLeft class="h-4 w-4 shrink-0" />
              <span>Back</span>
            </button>
          }
        >
          <SidebarIconButton
            icon={ArrowLeft}
            label="Back"
            onClick={() => requestMainAgent()}
          />
        </Show>
      </div>
      <div
        class={cn(
          "flex-1 min-h-0 overflow-y-auto",
          props.compact ? "w-full px-0 py-2" : "px-2 py-2"
        )}
      >
        <Show when={!props.compact}>
          <div class="px-2 pb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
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
                    onClick={() => {
                      setSettingsSurfaceTab(item.id)
                      track("settings", {
                        action: "navigate",
                        context: item.id,
                      })
                    }}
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
                <SettingsNavIconButton item={item} />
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
}) {
  return (
    <>
      <div
        class={cn(
          "shrink-0",
          props.compact
            ? "grid h-11 w-full place-items-center"
            : props.persistent
              ? "flex h-[var(--header-height)] items-center gap-2 border-b border-border px-3 py-0"
              : "border-b border-border flex items-center gap-2 px-3 py-2"
        )}
      >
        <Show
          when={props.compact}
          fallback={
            <button
              ref={props.quickSearchButtonRef}
              type="button"
              onClick={props.onOpenQuickSearch}
              class={cn(
                "w-full flex items-center gap-2 pl-1 pr-2 rounded-md text-sm text-muted-foreground font-medium",
                props.persistent ? "h-full" : "py-2",
                "bg-transparent hover:text-foreground",
                "focus:outline-none focus:text-foreground",
                "transition-colors"
              )}
              aria-label="Search everything"
            >
              <Search class="h-4 w-4 shrink-0" />
              <span>Search everything...</span>
            </button>
          }
        >
          <SidebarIconButton
            icon={Search}
            label={`Search everything (${modKey}K)`}
            onClick={props.onOpenQuickSearch}
            buttonRef={props.quickSearchButtonRef}
          />
        </Show>
        <Show when={props.persistent && !props.compact}>
          <button
            onClick={props.onCloseControl}
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            aria-label="Compress sidebar"
          >
            <PanelLeftClose class="sidebar-toggle-icon h-4 w-4" />
          </button>
        </Show>
      </div>

      <div
        class={cn(
          "shrink-0 border-b border-border",
          props.compact
            ? "grid w-full auto-rows-[44px] pb-1"
            : "px-2 py-2 space-y-1"
        )}
      >
        <For each={props.actions}>
          {(action) => (
            <Show
              when={props.compact}
              fallback={
                <button
                  type="button"
                  onClick={action.onClick}
                  disabled={action.disabled}
                  title={action.disabled ? action.disabledReason : action.label}
                  class={cn(
                    "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-medium text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
                    action.selected &&
                      "bg-muted text-foreground ring-1 ring-primary/50",
                    action.disabled
                      ? "cursor-not-allowed opacity-45 grayscale"
                      : "hover:bg-muted hover:text-foreground"
                  )}
                  aria-current={action.selected ? "page" : undefined}
                >
                  <action.icon
                    class={cn(
                      "h-4 w-4 shrink-0 text-primary/80",
                      action.selected && "text-primary"
                    )}
                  />
                  <span class="truncate">{action.label}</span>
                </button>
              }
            >
              <SidebarIconButton
                icon={action.icon}
                label={action.label}
                onClick={action.onClick}
                selected={action.selected}
                disabled={action.disabled}
                disabledReason={action.disabledReason}
              />
            </Show>
          )}
        </For>
      </div>

      <div
        class={cn("flex-1 min-h-0 overflow-hidden", props.compact && "w-full")}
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

function SidebarIconButton(props: SidebarIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={props.buttonRef}
          type="button"
          onClick={props.onClick}
          disabled={props.disabled}
          title={props.disabled ? props.disabledReason : props.label}
          class={cn(
            "mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
            props.selected && "bg-muted text-foreground ring-1 ring-primary/50",
            props.disabled
              ? "cursor-not-allowed opacity-45 grayscale"
              : "hover:bg-muted hover:text-foreground"
          )}
          aria-label={props.label}
          aria-current={props.selected ? "page" : undefined}
        >
          <props.icon
            class={cn(
              "h-[18px] w-[18px] text-primary/85",
              props.selected && "text-primary"
            )}
          />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{props.label}</TooltipContent>
    </Tooltip>
  )
}

function SettingsNavIconButton(props: { item: SettingsNavItem }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => {
            setSettingsSurfaceTab(props.item.id)
            track("settings", {
              action: "navigate",
              context: props.item.id,
            })
          }}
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
      <TooltipContent side="right">{props.item.label}</TooltipContent>
    </Tooltip>
  )
}
