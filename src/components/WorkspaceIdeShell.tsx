import {
  Briefcase,
  Code2,
  LucideIcon,
  MessageSquare,
  Network,
  Settings as SettingsIcon,
  Terminal,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  For,
  type JSX,
  Match,
  Show,
  Switch,
  untrack,
} from "solid-js"

import { AgentTasksSurface } from "@/components/agent-tasks/AgentTasksSurface"
import { CodeWorkspaceSurface } from "@/components/code-workspace/CodeWorkspaceSurface"
import { FilesSurface } from "@/components/files/FilesSurface"
import MemoriesSurface from "@/components/MemoriesSurface"
import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"
import {
  requestArtifactViewer,
  requestArtifactWorkspaceMode,
} from "@/hooks/useArtifactViewer"
import { useAgentArtifactCount } from "@/hooks/useAgentArtifacts"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import {
  mainSurface,
  requestSettings,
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

const badgeLabel = (value: number | undefined) => {
  if (!value || value <= 0) return undefined
  return value > 999 ? "999+" : String(value)
}

export function WorkspaceIdeShell(props: WorkspaceIdeShellProps) {
  const { activeThreadId, sessions } = useThreads()
  const modal = useModal()
  const { count: runningJobCount } = useRunningJobCount()
  const artifactCount = useAgentArtifactCount(() =>
    sessions().map((session) => session.id)
  )
  const memoryCount = useMemoryCount()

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
      id: "tasks",
      label: "Tasks",
      icon: Terminal,
      badge: runningJobCount(),
    },
    {
      id: "code",
      label: "Code",
      icon: Code2,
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
  const menuItems = createMemo(() =>
    panelItems().filter((item) => item.id !== "chat")
  )

  const selectPanel = (panel: WorkspacePanel) => {
    track("workspace-ide", { action: "select_panel", context: panel })
    setWorkspacePanel(panel)
    if (panel === "chat") {
      setMainSurface(activeThreadId() ? "chat" : "new-chat")
    }
  }

  const resetMainSurfaceForWorkbench = () => {
    setMainSurface(untrack(() => (activeThreadId() ? "chat" : "new-chat")))
  }

  const openSettings = () => {
    track("settings", { action: "view", entry: "desktop_workbench" })
    setWorkspacePanel("chat")
    requestSettings()
  }

  createEffect(() => {
    switch (mainSurface()) {
      case "files":
        setWorkspacePanel("files")
        resetMainSurfaceForWorkbench()
        return
      case "agent-tasks":
        setWorkspacePanel("tasks")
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
  createEffect(() => {
    const count = runningJobCount()
    if (
      mainSurface() !== "settings" &&
      count > 0 &&
      previousRunningJobCount === 0
    ) {
      setWorkspacePanel("tasks")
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
    <div class="workspace-ide-shell">
      <header class="workspace-ide-menu-bar" aria-label="Ditto workbench menu">
        <div class="workspace-ide-brand">
          <img
            src="/assets/ditto-smile.png"
            alt="Ditto"
            class="h-7 w-7"
            draggable={false}
          />
          <span>Ditto</span>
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
        <div class="workspace-ide-toolbar-title">
          {(() => {
            const Icon = activePanelItem().icon
            return <Icon class="h-4 w-4 text-primary" />
          })()}
          <span>{activePanelItem().label}</span>
        </div>
        <button
          type="button"
          class="workspace-ide-top-action"
          onClick={openSettings}
        >
          <SettingsIcon class="h-3.5 w-3.5" />
          <span class="workspace-ide-action-label">Settings</span>
        </button>
      </header>

      <div class="workspace-ide-body">
        <aside
          class="workspace-ide-context-panel"
          aria-label="Agents and chats"
        >
          <ThreadSidebarContent persistent workspaceShell />
        </aside>
        <section class="workspace-ide-workbench" aria-label="Ditto workbench">
          <div
            class={cn(
              "workspace-ide-content",
              workspacePanel() === "chat" && "workspace-ide-content-chat"
            )}
          >
            <Switch>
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
              <Match when={workspacePanel() === "tasks"}>
                <AgentTasksSurface embedded />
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
    </div>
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
