import {
  Brain,
  Briefcase,
  Keyboard,
  LogOut,
  LucideIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Share2,
  UserCheck,
  X,
} from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useAuth } from "@/hooks/useAuth"
import {
  setRequestedDashboardView,
  setRequestedSidebarTab,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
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
  const { setLeftSidebarOpen } = useSettingsSidebar()
  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchAnchorRef, setQuickSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)
  let quickSearchButtonRef: HTMLButtonElement | undefined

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
    track("settings", { action: "view", entry: "drawer" })
    focusMenuTrigger()
    modal.createOpenHandler(ModalId.settings)()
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
    if (!props.persistent) props.onClose()
  }

  const openNewAgent = () => {
    track("threads", { action: "open_create", entry: "sidebar_nav" })
    modal.createOpenHandler(ModalId.newThread)()
    if (!props.persistent) props.onClose()
  }

  const openArtifacts = () => {
    track("artifacts", { action: "view", entry: "sidebar_nav" })
    modal.createOpenHandler(ModalId.artifacts, "artifacts")()
    if (!props.persistent) props.onClose()
  }

  const openDashboard = () => {
    track("memory_graph", { action: "view", entry: "sidebar_nav" })
    setRequestedDashboardView("home")
    modal.createOpenHandler(ModalId.memories)()
    if (!props.persistent) props.onClose()
  }

  const openGraph = () => {
    track("memory_graph", { action: "view", entry: "sidebar_nav_graph" })
    setRequestedSidebarTab("graph")
    setRequestedDashboardView("top-graph")
    modal.createOpenHandler(ModalId.memories)()
    if (!props.persistent) props.onClose()
  }

  const openPersonality = () => {
    track("personality_dashboard", { action: "view", entry: "sidebar_nav" })
    modal.createOpenHandler(ModalId.personalityAssessments)()
    if (!props.persistent) props.onClose()
  }

  const primaryActions = (): SidebarAction[] => [
    {
      label: "New agent",
      icon: Plus,
      onClick: openNewAgent,
    },
    {
      label: "Dashboard",
      icon: Brain,
      onClick: openDashboard,
    },
    {
      label: "Knowledge graph",
      icon: Share2,
      onClick: openGraph,
    },
    {
      label: "Files",
      icon: Briefcase,
      onClick: openArtifacts,
    },
    {
      label: "Personality",
      icon: UserCheck,
      onClick: openPersonality,
    },
    {
      label: "Settings",
      icon: Settings,
      onClick: handleSettings,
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
            "w-full border-b border-border/50 shrink-0",
            props.compact
              ? "grid h-12 place-items-center"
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
        class={cn(
          "shrink-0",
          props.compact
            ? "grid h-11 w-full place-items-center"
            : "border-b border-border flex items-center gap-2 px-3 py-2"
        )}
      >
        <Show
          when={props.compact}
          fallback={
            <button
              ref={(el) => {
                quickSearchButtonRef = el
              }}
              type="button"
              onClick={openQuickSearch}
              class={cn(
                "w-full flex items-center gap-2 pl-3 pr-3 py-2 rounded-lg text-sm text-muted-foreground font-medium",
                "bg-muted border border-border shadow-inner hover:text-foreground hover:border-primary/50",
                "focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary",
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
            onClick={openQuickSearch}
            buttonRef={(el) => {
              quickSearchButtonRef = el
            }}
          />
        </Show>
        <Show when={props.persistent && !props.compact}>
          <button
            onClick={closeControl}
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
        <For each={primaryActions()}>
          {(action) => (
            <Show
              when={props.compact}
              fallback={
                <button
                  type="button"
                  onClick={action.onClick}
                  class="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
                >
                  <action.icon class="h-4 w-4 shrink-0 text-primary/80" />
                  <span class="truncate">{action.label}</span>
                </button>
              }
            >
              <SidebarIconButton
                icon={action.icon}
                label={action.label}
                onClick={action.onClick}
              />
            </Show>
          )}
        </For>
      </div>

      {/* Agents section — takes all remaining space */}
      <div
        class={cn("flex-1 min-h-0 overflow-hidden", props.compact && "w-full")}
      >
        <ThreadSidebarContent
          onClose={props.onClose}
          compact={props.compact}
          persistent={props.persistent}
        />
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
              props.compact ? "h-10 w-10 rounded-md" : "h-8 w-8"
            )}
            aria-label="Settings"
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

      <Portal>
        <QuickSearch
          isOpen={quickSearchOpen()}
          onClose={() => setQuickSearchOpen(false)}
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
}

function SidebarIconButton(props: SidebarIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={props.buttonRef}
          type="button"
          onClick={props.onClick}
          class="mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
          aria-label={props.label}
        >
          <props.icon class="h-[18px] w-[18px] text-primary/85" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{props.label}</TooltipContent>
    </Tooltip>
  )
}
