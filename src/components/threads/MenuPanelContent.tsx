import {
  ArrowLeft,
  Brain,
  Briefcase,
  LucideIcon,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  SquarePen,
  X,
} from "lucide-solid"
import { createSignal, For, Match, Show, Switch } from "solid-js"

import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import GraphSwitcher from "@/components/GraphSwitcher"
import { LanguageMenu } from "@/components/LanguageMenu"
import {
  type SettingsNavItem,
  settingsNavItems,
  type SettingsSection,
} from "@/components/modals/Settings/settingsNav"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  browserOpen,
  mainSurface,
  requestBrowser,
  requestFiles,
  requestMemories,
  requestNewChat,
  requestSettings,
  returnFromSettings,
  setSettingsSurfaceTab,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import {
  markAllFileNotificationsRead,
  useNotifications,
} from "@/hooks/useNotifications"
import { msg, T, useT } from "@/i18n"
import { setRightSidebarOpen } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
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
  // Amber pill — running/pending agent jobs.
  badge?: number
  // Red pill — unread internal notifications (e.g. shared files).
  redBadge?: number
}

const { modKey } = getPlatformInfo()

/**
 * Shared content for the left menu panel — used by both
 * the mobile ThreadDrawer and the desktop left sidebar.
 */
export function MenuPanelContent(props: MenuPanelContentProps) {
  const t = useT()
  const { setActiveThreadId } = useThreads()
  const { count: runningJobCount } = useRunningJobCount(
    () => mainSurface() === "agent-tasks"
  )
  const { fileNotificationsUnreadCount } = useNotifications()

  const [quickSearchOpen, setQuickSearchOpen] = createSignal(false)
  const [quickSearchAnchorRef, setQuickSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)
  let quickSearchButtonRef: HTMLButtonElement | undefined

  const handleSettings = () => {
    track("settings", { action: "view", entry: "drawer" })
    requestSettings()
  }

  const handleBackFromSettings = () => {
    track("settings", { action: "close", context: "sidebar_footer" })
    returnFromSettings()
    if (!props.persistent) props.onClose()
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
    track("threads", { action: "new_chat", entry: "sidebar_nav" })
    clearPendingAgentThread()
    setActiveThreadId(null)
    requestNewChat()
    if (!props.persistent) props.onClose()
  }

  const openArtifacts = () => {
    track("artifacts", { action: "view", entry: "sidebar_nav" })
    setRightSidebarOpen(false)
    requestFiles({ workspaceId: null })
    // Opening Files acknowledges any unread file-share notifications (clears the
    // red badge). The toast action remains the precise per-file highlight path.
    if (fileNotificationsUnreadCount() > 0) void markAllFileNotificationsRead()
    if (!props.persistent) props.onClose()
  }

  const openMemories = () => {
    track("memories", { action: "view", entry: "sidebar_nav" })
    setActiveThreadId(null, { invalidateConversations: false })
    setRightSidebarOpen(false)
    requestMemories()
    if (!props.persistent) props.onClose()
  }

  const openBrowser = () => {
    track("browser", { action: "view", entry: "sidebar_nav" })
    setRightSidebarOpen(false)
    requestBrowser()
    if (!props.persistent) props.onClose()
  }

  const primaryActions = (): SidebarAction[] => [
    {
      label: msg("New chat"),
      icon: SquarePen,
      onClick: openNewChat,
      selected: mainSurface() === "new-chat",
    },
    {
      // Labeled simply "Files" by product decision. Agent Tasks are still hosted
      // on this surface (alongside artifacts) — surfacing Tasks more prominently
      // is tracked as a separate follow-up; the badge still counts running tasks.
      label: msg("Files"),
      icon: Briefcase,
      onClick: openArtifacts,
      selected: mainSurface() === "files",
      badge: runningJobCount(),
      redBadge: fileNotificationsUnreadCount(),
    },
    {
      label: msg("Browser"),
      icon: Monitor,
      onClick: openBrowser,
      selected: browserOpen(),
    },
    {
      label: msg("Memories"),
      icon: Brain,
      onClick: openMemories,
      selected: mainSurface() === "memories",
    },
    // Automations now lives under Settings → Workflows (reach it from there).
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
                  ? t(msg("Expand sidebar"))
                  : t(msg("Compress sidebar"))
                : t(msg("Close menu"))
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
            />
          </Match>
        </Switch>
      </div>

      {/* Footer: navigation + language, no user identity details. */}
      <div
        class={cn(
          "border-t border-border shrink-0",
          // The compact rail stacks its two icon buttons, so it grows past the
          // fixed 16-unit footer height the expanded panel uses.
          props.persistent &&
            (props.compact
              ? "flex min-h-16 items-center"
              : "flex h-16 items-center"),
          props.compact
            ? "w-full justify-center py-1"
            : props.persistent
              ? "px-3"
              : "px-3 py-2.5"
        )}
      >
        <div
          class={cn(
            "flex w-full items-center",
            props.compact ? "flex-col gap-1" : "gap-2.5"
          )}
        >
          <Show
            when={mainSurface() === "settings"}
            fallback={
              <Button
                variant="ghost"
                size={props.compact ? "icon" : "default"}
                onClick={handleSettings}
                class={cn(
                  "text-muted-foreground hover:text-foreground",
                  props.compact
                    ? "h-10 w-10 shrink-0 rounded-md"
                    : // Flex-grow rather than w-full: the language trigger sits
                      // beside this one and w-full would push it out of the panel.
                      "h-10 min-w-0 flex-1 justify-start rounded-md px-3"
                )}
                aria-label={t(msg("Settings"))}
                title={t(msg("Settings"))}
              >
                <Settings class="h-4 w-4" />
                <Show when={!props.compact}>
                  <span>{t(msg("Settings"))}</span>
                </Show>
              </Button>
            }
          >
            <Button
              variant="ghost"
              size={props.compact ? "icon" : "default"}
              onClick={handleBackFromSettings}
              class={cn(
                "text-muted-foreground hover:text-foreground",
                props.compact
                  ? "h-10 w-10 shrink-0 rounded-md"
                  : "h-10 min-w-0 flex-1 justify-start rounded-md px-3"
              )}
              aria-label={t(msg("Back to previous screen"))}
              title={t(msg("Back to previous screen"))}
            >
              <ArrowLeft class="h-4 w-4" />
              <Show when={!props.compact}>
                <span>
                  <T>Back</T>
                </span>
              </Show>
            </Button>
          </Show>

          {/* Anchored above the trigger — the footer sits at the panel bottom. */}
          <LanguageMenu placement="top-end" context="sidebar_footer" />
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
  badge?: number
  redBadge?: number
}

// Display-only translations for the section group titles. The English strings
// stay the matching keys against `item.section`; this map only localizes what
// the sidebar renders.
const SECTION_TITLE_MSGS: Record<string, string> = {
  Account: msg("Account"),
  Personalization: msg("Personalization"),
  "Memory & Dittos": msg("Memory & Dittos"),
  Workflows: msg("Workflows"),
  "Integrations & Developer": msg("Integrations & Developer"),
  Advanced: msg("Advanced"),
}

function SettingsSidebarNav(props: {
  compact?: boolean
  persistent?: boolean
  onCloseControl?: () => void
  onNavigate?: () => void
}) {
  const t = useT()
  const navigateToSettingsItem = (item: SettingsNavItem) => {
    setSettingsSurfaceTab(item.id)
    track("settings", {
      action: "navigate",
      context: item.id,
    })
    props.onNavigate?.()
  }

  // Presentational grouping for the expanded sidebar. Ids/routes are untouched.
  // Any item without a `section` still renders (under a trailing untitled group)
  // so nothing silently disappears. The order array is inlined (rather than
  // imported) so tests that mock the settingsNav module don't need to provide it.
  const sectionOrder: SettingsSection[] = [
    "Account",
    "Personalization",
    "Memory & Dittos",
    "Workflows",
    "Integrations & Developer",
    "Advanced",
  ]
  const groupedSettingsNav = () => {
    const items = settingsNavItems()
    const sections = sectionOrder
      .map((title) => ({
        title: title as string,
        items: items.filter((item) => item.section === title),
      }))
      .filter((group) => group.items.length > 0)
    const untagged = items.filter((item) => !item.section)
    return untagged.length > 0
      ? [...sections, { title: "", items: untagged }]
      : sections
  }

  return (
    <>
      <Show when={props.persistent && !props.compact}>
        <div class="flex h-[var(--header-height)] shrink-0 items-center justify-between border-b border-border px-3">
          <div class="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            <T>Settings</T>
          </div>
          <button
            onClick={props.onCloseControl}
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            aria-label={t(msg("Compress sidebar"))}
            title={t(msg("Compress sidebar"))}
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
          <div class="px-2 pb-2 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            <T>Settings</T>
          </div>
        </Show>
        <Show
          when={props.compact}
          fallback={
            <div class="space-y-3">
              <For each={groupedSettingsNav()}>
                {(group) => (
                  <div class="space-y-1">
                    <Show when={group.title}>
                      <div class="px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/70">
                        {t(SECTION_TITLE_MSGS[group.title] ?? group.title)}
                      </div>
                    </Show>
                    <For each={group.items}>
                      {(item) => (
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
                          <span class="truncate">{t(item.label)}</span>
                        </button>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </div>
          }
        >
          <div class="grid auto-rows-[44px]">
            <For each={settingsNavItems()}>
              {(item) => (
                <SettingsNavIconButton
                  item={item}
                  onSelect={navigateToSettingsItem}
                />
              )}
            </For>
          </div>
        </Show>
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
  const t = useT()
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
              aria-label={t(msg("Search"))}
            >
              <Search class="h-4 w-4 shrink-0" />
              <span>{t(msg("Search"))}</span>
            </button>
          }
        >
          <SidebarIconButton
            icon={Search}
            label={t(msg("Search ({{modKey}}K)"), { modKey })}
            onClick={props.onOpenQuickSearch}
            buttonRef={props.quickSearchButtonRef}
          />
        </Show>
        <Show when={props.persistent && !props.compact}>
          <button
            onClick={props.onCloseControl}
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary/35"
            aria-label={t(msg("Compress sidebar"))}
          >
            <PanelLeftClose class="sidebar-toggle-icon h-4 w-4" />
          </button>
        </Show>
      </div>

      {/* Active knowledge-graph switcher — switching rebinds the workspace
          (threads, memories) to that graph. Always rendered (even for users with
          only their Main graph) so the concept is discoverable and a new graph is
          creatable; hidden in the compact rail. */}
      <Show when={!props.compact}>
        <div class="shrink-0 border-b border-border px-2 py-2">
          <GraphSwitcher
            onBeforeOpen={props.persistent ? undefined : props.onClose}
          />
        </div>
      </Show>

      <div
        class={cn(
          "shrink-0 border-b border-border",
          props.compact
            ? "grid w-full auto-rows-[44px] pb-1"
            : "px-2 py-2 space-y-1"
        )}
      >
        {/* Collapsed-rail graph switcher — mirrors the expanded GraphSwitcher
            that sits above New chat, reusing its palette/open logic. */}
        <Show when={props.compact}>
          <div class="grid w-full place-items-center">
            <GraphSwitcher
              collapsed
              onBeforeOpen={props.persistent ? undefined : props.onClose}
            />
          </div>
        </Show>
        <For each={props.actions}>
          {(action) => (
            <Show
              when={props.compact}
              fallback={
                <button
                  type="button"
                  onClick={action.onClick}
                  disabled={action.disabled}
                  title={
                    action.disabled ? action.disabledReason : t(action.label)
                  }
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
                  <span class="flex-1 truncate">{t(action.label)}</span>
                  <Show when={action.redBadge && action.redBadge > 0}>
                    <span class="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                      {action.redBadge}
                    </span>
                  </Show>
                  <Show when={action.badge && action.badge > 0}>
                    <span class="flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/80 px-1 text-[10px] font-bold text-white">
                      {action.badge}
                    </span>
                  </Show>
                </button>
              }
            >
              <SidebarIconButton
                icon={action.icon}
                label={t(action.label)}
                onClick={action.onClick}
                selected={action.selected}
                disabled={action.disabled}
                disabledReason={action.disabledReason}
                badge={action.badge}
                redBadge={action.redBadge}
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
    <Tooltip placement="right">
      <TooltipTrigger asChild>
        <button
          ref={props.buttonRef}
          type="button"
          onClick={props.onClick}
          disabled={props.disabled}
          class={cn(
            "relative mx-auto flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors focus:outline-none focus:ring-2 focus:ring-primary/35",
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
          <Show when={props.redBadge && props.redBadge > 0}>
            <span class="absolute -left-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold text-white">
              {props.redBadge}
            </span>
          </Show>
          <Show when={props.badge && props.badge > 0}>
            <span class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/80 px-0.5 text-[9px] font-bold text-white">
              {props.badge}
            </span>
          </Show>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" gapSize={8}>
        {props.disabled ? props.disabledReason || props.label : props.label}
      </TooltipContent>
    </Tooltip>
  )
}

function SettingsNavIconButton(props: {
  item: SettingsNavItem
  onSelect: (item: SettingsNavItem) => void
}) {
  const t = useT()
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
          aria-label={t(props.item.label)}
          aria-current={
            settingsSurfaceTab() === props.item.id ? "page" : undefined
          }
        >
          <span class="text-primary/85">{props.item.icon}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" gapSize={8}>
        {t(props.item.label)}
      </TooltipContent>
    </Tooltip>
  )
}
