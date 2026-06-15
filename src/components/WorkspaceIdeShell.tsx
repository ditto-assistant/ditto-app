import {
  Briefcase,
  Code2,
  Command,
  LucideIcon,
  MessageSquare,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Timer,
  X,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { Portal } from "solid-js/web"
import { createHotkey } from "@tanstack/solid-hotkeys"

import { CodeWorkspaceSurface } from "@/components/code-workspace/CodeWorkspaceSurface"
import { FilesSurface } from "@/components/files/FilesSurface"
import MemoriesSurface from "@/components/MemoriesSurface"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import QuickSearch from "@/components/QuickSearch"
import { useTheme } from "@/components/theme-provider"
import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"
import {
  requestArtifactViewer,
  requestArtifactWorkspaceMode,
} from "@/hooks/useArtifactViewer"
import { useAgentArtifactCount } from "@/hooks/useAgentArtifacts"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import {
  mainSurface,
  requestNewChat,
  requestSettings,
  returnFromSettings,
  setMainSurface,
} from "@/hooks/useHomeScreen"
import { ModalId, useModal } from "@/hooks/useModal"
import { useThreads } from "@/hooks/useThreads"
import {
  setWorkspacePanel,
  type WorkspacePanel,
  workspacePanel,
} from "@/hooks/useWorkspaceMode"
import { track } from "@/lib/analytics"
import { LazyShow } from "@/lib/LazyShow"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import "./WorkspaceIdeShell.css"

interface WorkspaceIdeShellProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
}

interface IdePanelItem {
  id: WorkspacePanel
  label: string
  icon: LucideIcon
  badge?: number
}

interface WorkbenchSignalItem {
  label: string
  value: string
  icon: LucideIcon
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "workspace-ide-sidebar-collapsed"

const badgeLabel = (value: number | undefined) => {
  if (!value || value <= 0) return undefined
  return value > 999 ? "999+" : String(value)
}

const readInitialSidebarCollapsed = () => {
  if (typeof window === "undefined") return false
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true"
  } catch {
    return false
  }
}

export function WorkspaceIdeShell(props: WorkspaceIdeShellProps) {
  const { activeThreadId, setActiveThreadId, setEditingSession, sessions } =
    useThreads()
  const { streamingAssistant } = useConversationHistory()
  const theme = useTheme()
  const modal = useModal()
  const activeAgentId = () => activeThreadId() ?? "main"
  const { count: runningJobCount, isLoading: runningJobsLoading } =
    useRunningJobCount(activeAgentId)
  const artifactCount = useAgentArtifactCount(() => [activeAgentId()])
  const memoryCount = useMemoryCount(activeAgentId)
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(
    readInitialSidebarCollapsed()
  )
  const [settingsReturnPanel, setSettingsReturnPanel] =
    createSignal<WorkspacePanel>("chat")
  let searchButtonRef: HTMLButtonElement | undefined

  const navigationLocked = createMemo(() => !!streamingAssistant())

  const panelItems = createMemo<IdePanelItem[]>(() => [
    {
      id: "chat",
      label: "Chat",
      icon: MessageSquare,
      badge: sessions().length,
    },
    {
      id: "files",
      label: "Files",
      icon: Briefcase,
      badge: artifactCount.data,
    },
    {
      id: "code",
      label: "Code",
      icon: Code2,
      badge: runningJobCount(),
    },
    {
      id: "memories",
      label: "Memories",
      icon: Network,
      badge: memoryCount.count,
    },
  ])

  const activePanelItem = createMemo(
    () =>
      panelItems().find((item) => item.id === workspacePanel()) ??
      panelItems()[0]
  )
  const activeToolbarItem = createMemo(() =>
    mainSurface() === "settings"
      ? {
          id: "settings" as const,
          label: "Settings",
          icon: SettingsIcon,
        }
      : activePanelItem()
  )
  const chatStatusSelected = createMemo(
    () => workspacePanel() === "chat" && mainSurface() !== "settings"
  )
  const activeSession = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((session) => session.id === id) ?? null
  })
  const activeAgentName = () =>
    activeThreadId() ? activeSession()?.title || "Agent" : "Main Agent"
  const menuItems = createMemo(() =>
    panelItems().filter((item) => item.id !== "chat")
  )
  const statusItems = createMemo(() =>
    panelItems().filter((item) => item.id !== "chat")
  )
  const codeSignalItems = createMemo<WorkbenchSignalItem[]>(() => [
    {
      label: "Tasks",
      value: badgeLabel(runningJobCount()) ?? "0",
      icon: Timer,
    },
    {
      label: "Files",
      value: badgeLabel(artifactCount.data) ?? "0",
      icon: Briefcase,
    },
    {
      label: "Memory",
      value: badgeLabel(memoryCount.count) ?? "0",
      icon: Network,
    },
    {
      label: "Scope",
      value: "Private",
      icon: ShieldCheck,
    },
  ])
  const wordmarkSrc = () =>
    theme.effectiveTheme() === "dark"
      ? "/assets/ditto-logo-text-sidebar.png"
      : "/assets/ditto-logo-text.png"
  const isDarkTheme = () => theme.effectiveTheme() === "dark"
  const toggleTheme = () => theme.setTheme(isDarkTheme() ? "light" : "dark")
  const toggleSidebarCollapsed = () => {
    const nextCollapsed = !sidebarCollapsed()
    withScrollPreservationSync(() => setSidebarCollapsed(nextCollapsed), {
      durationMs: 260,
    })
    track("desktop_workbench", {
      action: nextCollapsed ? "collapse_sidebar" : "expand_sidebar",
      context: "agents_sidebar",
    })
  }

  const selectPanel = (panel: WorkspacePanel) => {
    track("desktop_workbench", { action: "select_panel", context: panel })
    setWorkspacePanel(panel)
    if (mainSurface() === "settings" || panel === "chat") {
      setMainSurface(activeThreadId() ? "chat" : "new-chat")
    }
  }

  const resetMainSurfaceForWorkbench = () => {
    setMainSurface(untrack(() => (activeThreadId() ? "chat" : "new-chat")))
  }

  const closeSettings = (entry: string) => {
    if (mainSurface() !== "settings") return
    const returnPanel = settingsReturnPanel()
    track("settings", {
      action: "close",
      context: "desktop_workbench",
      entry,
    })
    returnFromSettings()
    setWorkspacePanel(returnPanel)
  }

  const toggleSettings = () => {
    if (mainSurface() === "settings") {
      closeSettings("toolbar")
      return
    }
    if (navigationLocked()) return
    setSettingsReturnPanel(workspacePanel())
    track("settings", { action: "view", entry: "desktop_workbench" })
    requestSettings()
  }

  const openQuickSearch = (entry: "toolbar" | "keyboard_shortcut") => {
    track("search", { action: "view", entry })
    setSearchOpen(true)
  }

  const openNewChat = () => {
    if (navigationLocked() && mainSurface() !== "new-chat") return
    track("threads", { action: "new_chat", entry: "desktop_workbench" })
    setEditingSession(null)
    setActiveThreadId(null)
    setWorkspacePanel("chat")
    requestNewChat()
  }

  createHotkey(
    "Mod+K",
    () => {
      if (searchOpen()) {
        setSearchOpen(false)
        return
      }
      openQuickSearch("keyboard_shortcut")
    },
    { ignoreInputs: false }
  )

  createHotkey("Mod+,", toggleSettings, { ignoreInputs: false })
  createHotkey("Alt+N", openNewChat, { ignoreInputs: false })
  createHotkey(
    "Escape",
    (event) => {
      if (mainSurface() !== "settings" || event.defaultPrevented) return
      if (Object.values(ModalId).some((id) => modal.getModalState(id))) return
      event.preventDefault()
      closeSettings("keyboard_escape")
    },
    {
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
    }
  )

  createEffect(() => {
    if (typeof window === "undefined") return
    try {
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_STORAGE_KEY,
        sidebarCollapsed() ? "true" : "false"
      )
    } catch {
      return
    }
  })

  createEffect(() => {
    if (mainSurface() !== "settings") {
      setSettingsReturnPanel(workspacePanel())
    }
  })

  createEffect(() => {
    switch (mainSurface()) {
      case "files":
        setWorkspacePanel("files")
        resetMainSurfaceForWorkbench()
        return
      case "agent-tasks":
        setWorkspacePanel("code")
        resetMainSurfaceForWorkbench()
        return
      case "code":
        setWorkspacePanel("code")
        resetMainSurfaceForWorkbench()
        return
      case "memories":
        setWorkspacePanel("memories")
        resetMainSurfaceForWorkbench()
        return
      case "settings":
        setWorkspacePanel("chat")
        return
      default:
        return
    }
  })

  let previousRunningJobCount = 0
  let hasLoadedRunningJobCount = false
  createEffect(() => {
    const count = runningJobCount()
    if (runningJobsLoading()) return
    if (!hasLoadedRunningJobCount) {
      previousRunningJobCount = count
      hasLoadedRunningJobCount = true
      return
    }
    if (
      mainSurface() !== "settings" &&
      count > 0 &&
      previousRunningJobCount === 0
    ) {
      setWorkspacePanel("code")
    }
    previousRunningJobCount = count
  })

  createEffect(() => {
    const modalState = modal.getModalState(ModalId.artifacts)
    if (!modalState) return

    untrack(() => {
      const initialTarget = modalState.initialTabId ?? ""
      if (initialTarget === "library" || initialTarget === "bookmarks") {
        requestArtifactWorkspaceMode("bookmarks")
      } else if (initialTarget.startsWith("artifact:")) {
        requestArtifactViewer(initialTarget.slice("artifact:".length))
      } else {
        requestArtifactWorkspaceMode("artifacts")
      }
      modal.createCloseHandler(ModalId.artifacts)()
      setWorkspacePanel("files")
      resetMainSurfaceForWorkbench()
    })
  })

  return (
    <div
      class={cn(
        "workspace-ide-shell",
        sidebarCollapsed() && "workspace-ide-shell-sidebar-collapsed"
      )}
    >
      <header class="workspace-ide-menu-bar" aria-label="Ditto workbench menu">
        <div class="workspace-ide-brand">
          <img
            src={wordmarkSrc()}
            alt="Ditto"
            class="workspace-ide-brand-wordmark"
            draggable={false}
          />
          <div class="workspace-ide-brand-actions">
            <button
              type="button"
              class="workspace-ide-sidebar-toggle"
              onClick={toggleSidebarCollapsed}
              aria-controls="workspace-ide-context-panel"
              aria-expanded={!sidebarCollapsed()}
              aria-label={
                sidebarCollapsed()
                  ? "Expand agents sidebar"
                  : "Collapse agents sidebar"
              }
              title={
                sidebarCollapsed()
                  ? "Expand agents sidebar"
                  : "Collapse agents sidebar"
              }
            >
              <Show
                when={sidebarCollapsed()}
                fallback={<PanelLeftClose class="h-4 w-4" />}
              >
                <PanelLeftOpen class="h-4 w-4" />
              </Show>
            </button>
            <button
              type="button"
              class="workspace-ide-theme-toggle"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              title="Toggle theme"
            >
              <Show when={isDarkTheme()} fallback={<Moon class="h-4 w-4" />}>
                <Sun class="h-4 w-4" />
              </Show>
            </button>
          </div>
        </div>
        <nav class="workspace-ide-menu-strip" aria-label="Ditto sections">
          <For each={menuItems()}>
            {(item) => (
              <IdeMenuButton
                item={item}
                selected={workspacePanel() === item.id}
                onSelect={() => selectPanel(item.id)}
              />
            )}
          </For>
        </nav>

        <div class="workspace-ide-right-cluster">
          <div class="workspace-ide-toolbar-title" aria-live="polite">
            {(() => {
              const Icon = activeToolbarItem().icon
              return <Icon class="h-4 w-4 text-primary" />
            })()}
            <span>{activeToolbarItem().label}</span>
          </div>
          <Show
            when={workspacePanel() === "code" && mainSurface() !== "settings"}
          >
            <div
              class="workspace-ide-signal-strip"
              aria-label="Code workspace scope"
            >
              <For each={codeSignalItems()}>
                {(item) => <WorkbenchSignal item={item} />}
              </For>
            </div>
          </Show>
          <button
            ref={(element) => {
              searchButtonRef = element
            }}
            type="button"
            class="workspace-ide-command-center"
            onClick={() => openQuickSearch("toolbar")}
            aria-label="Search agents and memories"
            title="Search agents and memories"
          >
            <Search class="h-3.5 w-3.5" />
            <span>Search agents and memories</span>
            <span class="workspace-ide-command-scope" aria-hidden="true">
              {activeAgentName()}
            </span>
          </button>
          <button
            type="button"
            class={cn(
              "workspace-ide-top-action",
              mainSurface() === "settings" && "workspace-ide-top-action-active"
            )}
            onClick={toggleSettings}
            disabled={navigationLocked() && mainSurface() !== "settings"}
            aria-pressed={mainSurface() === "settings"}
            aria-label={
              mainSurface() === "settings" ? "Close settings" : "Open settings"
            }
            title={
              mainSurface() === "settings"
                ? "Close settings"
                : navigationLocked()
                  ? "Wait for the current response to finish"
                  : "Open settings"
            }
          >
            <Show
              when={mainSurface() === "settings"}
              fallback={<SettingsIcon class="h-3.5 w-3.5" />}
            >
              <X class="h-3.5 w-3.5" />
            </Show>
            <span class="workspace-ide-action-label">
              {mainSurface() === "settings" ? "Close" : "Settings"}
            </span>
          </button>
        </div>
      </header>

      <div class="workspace-ide-body">
        <aside
          id="workspace-ide-context-panel"
          class="workspace-ide-context-panel"
          aria-label="Agents and chats"
        >
          <ThreadSidebarContent
            persistent
            workspaceShell
            compact={sidebarCollapsed()}
          />
        </aside>
        <section class="workspace-ide-workbench" aria-label="Ditto workbench">
          <div
            class={cn(
              "workspace-ide-content",
              workspacePanel() === "chat" && "workspace-ide-content-chat"
            )}
          >
            <Switch>
              <Match when={mainSurface() === "settings"}>
                <section
                  class="main-surface-shell"
                  aria-label="Settings"
                  data-main-surface="settings"
                  data-embedded-surface="true"
                >
                  <div class="main-surface-body">
                    <LazyShow
                      load={() =>
                        import("@/components/modals/Settings").then((mod) => ({
                          default: mod.SettingsSurfaceContent,
                        }))
                      }
                      cacheKey="settings-surface"
                      fallback={<SettingsSkeleton />}
                    >
                      {(SettingsSurfaceContent) => (
                        <SettingsSurfaceContent showDesktopSidebar />
                      )}
                    </LazyShow>
                  </div>
                </section>
              </Match>
              <Match when={workspacePanel() === "chat"}>
                <div class="workspace-ide-chat-surface">
                  {props.topBar}
                  {props.chatFeed}
                </div>
              </Match>
              <Match when={workspacePanel() === "files"}>
                <FilesSurface
                  initialWorkspaceId={activeThreadId()}
                  sessions={sessions()}
                  embedded
                />
              </Match>
              <Match when={workspacePanel() === "code"}>
                <CodeWorkspaceSurface embedded />
              </Match>
              <Match when={workspacePanel() === "memories"}>
                <MemoriesSurface embedded />
              </Match>
            </Switch>
          </div>
        </section>
      </div>
      <footer class="workspace-ide-status-bar" aria-label="Workbench status">
        <button
          type="button"
          class={cn(
            "workspace-ide-status-item",
            chatStatusSelected() && "workspace-ide-status-item-active"
          )}
          onClick={() => selectPanel("chat")}
        >
          <MessageSquare class="h-3.5 w-3.5" />
          <span>{activeAgentName()}</span>
        </button>
        <span
          class={cn(
            "workspace-ide-status-item",
            mainSurface() === "settings" && "workspace-ide-status-item-active"
          )}
          aria-live="polite"
        >
          {(() => {
            const Icon = activeToolbarItem().icon
            return <Icon class="h-3.5 w-3.5" />
          })()}
          <span>{activeToolbarItem().label}</span>
        </span>
        <div class="workspace-ide-status-spacer" />
        <For each={statusItems()}>
          {(item) => (
            <button
              type="button"
              class={cn(
                "workspace-ide-status-item workspace-ide-status-button",
                workspacePanel() === item.id &&
                  "workspace-ide-status-item-active"
              )}
              onClick={() => selectPanel(item.id)}
            >
              <item.icon class="h-3.5 w-3.5" />
              <span>{item.label}</span>
              <Show when={badgeLabel(item.badge)}>
                {(value) => (
                  <span class="workspace-ide-status-count">{value()}</span>
                )}
              </Show>
            </button>
          )}
        </For>
        <span
          class={cn(
            "workspace-ide-live-status",
            navigationLocked() && "workspace-ide-live-status-active"
          )}
        >
          <Command class="h-3.5 w-3.5" />
          <span>{navigationLocked() ? "Responding" : "Ready"}</span>
        </span>
      </footer>
      <Portal mount={document.getElementById("modal-root") ?? document.body}>
        <QuickSearch
          isOpen={searchOpen()}
          onClose={() => setSearchOpen(false)}
          anchorRef={searchButtonRef}
        />
      </Portal>
    </div>
  )
}

function WorkbenchSignal(props: { item: WorkbenchSignalItem }) {
  return (
    <span class="workspace-ide-signal">
      <props.item.icon class="h-3.5 w-3.5" />
      <span class="workspace-ide-signal-label">{props.item.label}</span>
      <span class="workspace-ide-signal-value">{props.item.value}</span>
    </span>
  )
}

function IdeMenuButton(props: {
  item: IdePanelItem
  selected: boolean
  onSelect: () => void
}) {
  const label = createMemo(() => badgeLabel(props.item.badge))

  return (
    <button
      type="button"
      class={cn(
        "workspace-ide-menu-item",
        props.selected && "workspace-ide-menu-item-active"
      )}
      onClick={props.onSelect}
      aria-label={props.item.label}
      aria-current={props.selected ? "page" : undefined}
    >
      <props.item.icon class="h-3.5 w-3.5" />
      <span>{props.item.label}</span>
      <Show when={label()}>
        {(value) => <span class="workspace-ide-menu-badge">{value()}</span>}
      </Show>
    </button>
  )
}
