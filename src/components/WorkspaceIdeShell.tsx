import {
  Briefcase,
  LucideIcon,
  Maximize2,
  MessageSquare,
  Minimize2,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Timer,
  X,
} from "lucide-solid"
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  onCleanup,
  Show,
  Suspense,
  Switch,
  untrack,
} from "solid-js"
import { Portal } from "solid-js/web"
import { createHotkey } from "@tanstack/solid-hotkeys"

import { CodeWorkspaceSurface } from "@/components/code-workspace/CodeWorkspaceSurface"
import {
  type FileSourceFilter,
  FilesSurface,
} from "@/components/files/FilesSurface"
import MemoriesSurface from "@/components/MemoriesSurface"
import SettingsSkeleton from "@/components/modals/skeletons/SettingsSkeleton"
import QuickSearch from "@/components/QuickSearch"
import { useTheme } from "@/components/theme-provider"
import { ThreadSidebarContent } from "@/components/threads/ThreadSidebarContent"
import {
  clearArtifactViewerRequest,
  requestArtifactViewer,
  requestArtifactWorkspaceMode,
  selectedArtifactViewerAgentId,
  selectedArtifactViewerId,
} from "@/hooks/useArtifactViewer"
import { useAgentArtifactCount } from "@/hooks/useAgentArtifacts"
import { useRunningJobCount } from "@/hooks/useAgentJobs"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import {
  filesSurfaceSelection,
  setFilesSurfaceSelection,
} from "@/hooks/useFilesSurfaceSelection"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import {
  mainSurface,
  requestNewChat,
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

type WorkspaceSurfaceKind = "files" | "memories" | "settings"
type WorkspaceStandardSurfaceKind = Exclude<WorkspaceSurfaceKind, "files">
type WorkspaceSurfaceTabId = string

interface WorkspaceSurfaceTab {
  id: WorkspaceSurfaceTabId
  kind: WorkspaceSurfaceKind
  title: string
  artifactId?: string | null
  agentId?: string | null
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = "workspace-ide-sidebar-collapsed"
const SIDE_SURFACE_WIDTH_STORAGE_KEY = "workspace-ide-side-surface-width"
const FILES_SIDEBAR_PORTAL_ID = "workspace-ide-files-sidebar-portal"
const MIN_SIDE_SURFACE_WIDTH = 420
const MAX_SIDE_SURFACE_WIDTH = 1240
const MIN_CHAT_SURFACE_WIDTH = 480
const COLLAPSED_SIDEBAR_SURFACE_WIDTH_BONUS = 240
const COLLAPSED_SIDEBAR_WIDTH = 64

const SURFACE_TABS: Record<WorkspaceStandardSurfaceKind, WorkspaceSurfaceTab> =
  {
    memories: {
      id: "memories",
      kind: "memories",
      title: "For You",
    },
    settings: {
      id: "settings",
      kind: "settings",
      title: "Settings",
    },
  }

const artifactSurfaceTabId = (artifactId: string, agentId?: string | null) =>
  `artifact:${agentId?.trim() || "workspace"}:${artifactId.trim()}`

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

const readInitialSideSurfaceWidth = () => {
  if (typeof window === "undefined") return null
  try {
    const stored = Number(
      window.localStorage.getItem(SIDE_SURFACE_WIDTH_STORAGE_KEY)
    )
    if (!Number.isFinite(stored)) return null
    return Math.min(
      MAX_SIDE_SURFACE_WIDTH,
      Math.max(MIN_SIDE_SURFACE_WIDTH, stored)
    )
  } catch {
    return null
  }
}

export function WorkspaceIdeShell(props: WorkspaceIdeShellProps) {
  const { activeThreadId, setActiveThreadId, setEditingSession, sessions } =
    useThreads()
  const { streamingAssistant } = useConversationHistory()
  const theme = useTheme()
  const modal = useModal()
  const { count: runningJobCount, isLoading: runningJobsLoading } =
    useRunningJobCount()
  const artifactCount = useAgentArtifactCount(() =>
    sessions().map((session) => session.id)
  )
  const memoryCount = useMemoryCount()
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [fileSourceFilter, setFileSourceFilter] =
    createSignal<FileSourceFilter>("all")
  const [sidebarCollapsed, setSidebarCollapsed] = createSignal(
    readInitialSidebarCollapsed()
  )
  const [surfaceTabs, setSurfaceTabs] = createSignal<WorkspaceSurfaceTab[]>([])
  const [activeSurfaceTabId, setActiveSurfaceTabId] =
    createSignal<WorkspaceSurfaceTabId | null>(null)
  const [forYouExpanded, setForYouExpanded] = createSignal(false)
  const [filesExpanded, setFilesExpanded] = createSignal(false)
  const [sideSurfaceWidth, setSideSurfaceWidth] = createSignal<number | null>(
    readInitialSideSurfaceWidth()
  )
  const [measuredWorkbenchWidth, setMeasuredWorkbenchWidth] = createSignal(0)
  const [resizingSideSurface, setResizingSideSurface] = createSignal(false)
  const [closedArtifactTabId, setClosedArtifactTabId] = createSignal<
    string | null
  >(null)
  const [closedArtifactClearAcks, setClosedArtifactClearAcks] = createSignal(0)
  let searchButtonRef: HTMLButtonElement | undefined
  let workbenchElement: HTMLElement | undefined
  let activeSurfaceElement: HTMLElement | undefined
  let activeSurfaceResizeCleanup: (() => void) | undefined

  const navigationLocked = createMemo(() => !!streamingAssistant())

  /* V2 dock: exactly the three canonical destinations. Code/Agent Tasks are
     contextual surfaces Ditto opens (legacy routing keeps them reachable),
     never dock tabs. */
  /* No badges on dock destinations: totals are pressure without meaning.
     Badges are reserved for actionable counts (unread, running, pending). */
  const primaryDockItems = createMemo<IdePanelItem[]>(() => [
    { id: "chat", label: "Chats", icon: MessageSquare },
    { id: "files", label: "Files", icon: Briefcase },
    { id: "memories", label: "For You", icon: Sparkles },
  ])

  const codeSignalItems = createMemo<WorkbenchSignalItem[]>(() => [
    {
      label: "Runs",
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
  const isDarkTheme = () => theme.effectiveTheme() === "dark"
  const activeSurfaceTab = createMemo(
    () => surfaceTabs().find((tab) => tab.id === activeSurfaceTabId()) ?? null
  )
  const activeSideSurface = () => activeSurfaceTab()?.kind ?? null
  const activeSideSurfaceExpanded = () => {
    switch (activeSideSurface()) {
      case "files":
        return filesExpanded()
      case "memories":
        return forYouExpanded()
      default:
        return false
    }
  }
  const shouldRenderFilesSidebar = () =>
    workspacePanel() === "files" &&
    mainSurface() !== "settings" &&
    !sidebarCollapsed()
  const toggleTheme = () => theme.setTheme(isDarkTheme() ? "light" : "dark")
  const sideSurfaceCollapsedWidthBonus = () =>
    sidebarCollapsed() ? COLLAPSED_SIDEBAR_SURFACE_WIDTH_BONUS : 0
  const sideSurfaceEffectiveWidth = (baselineWidth: number) =>
    clampSideSurfaceWidth(baselineWidth + sideSurfaceCollapsedWidthBonus())
  const sideSurfaceBaselineFromEffectiveWidth = (effectiveWidth: number) =>
    Math.max(
      MIN_SIDE_SURFACE_WIDTH,
      effectiveWidth - sideSurfaceCollapsedWidthBonus()
    )
  const fallbackWorkbenchWidth = () => {
    if (typeof window === "undefined") return MAX_SIDE_SURFACE_WIDTH
    const sidebarWidth = sidebarCollapsed()
      ? COLLAPSED_SIDEBAR_WIDTH
      : Math.min(540, Math.max(420, window.innerWidth * 0.24))
    return Math.max(0, window.innerWidth - sidebarWidth)
  }
  const sideSurfaceStyle = (): JSX.CSSProperties | undefined => {
    const width = sideSurfaceWidth()
    if (width === null) return undefined
    const clampedWidth = sideSurfaceEffectiveWidth(width)
    return {
      "--workspace-side-surface-width": `${clampedWidth}px`,
    } as JSX.CSSProperties
  }
  const sideSurfaceMaxWidth = () => {
    const measuredWidth =
      measuredWorkbenchWidth() ||
      workbenchElement?.getBoundingClientRect().width ||
      activeSurfaceElement?.parentElement?.getBoundingClientRect().width ||
      0
    const workbenchWidth =
      measuredWidth > 0
        ? measuredWidth
        : typeof window === "undefined"
          ? MAX_SIDE_SURFACE_WIDTH
          : fallbackWorkbenchWidth()
    return Math.max(
      MIN_SIDE_SURFACE_WIDTH,
      Math.min(MAX_SIDE_SURFACE_WIDTH, workbenchWidth - MIN_CHAT_SURFACE_WIDTH)
    )
  }
  const clampSideSurfaceWidth = (width: number) =>
    Math.min(
      sideSurfaceMaxWidth(),
      Math.max(MIN_SIDE_SURFACE_WIDTH, Math.round(width))
    )
  const persistSideSurfaceWidth = (width: number) => {
    if (typeof window === "undefined") return
    try {
      window.localStorage.setItem(SIDE_SURFACE_WIDTH_STORAGE_KEY, String(width))
    } catch {
      // localStorage may be unavailable in restricted contexts.
    }
  }
  const resizeSideSurfaceBy = (delta: number) => {
    const current =
      sideSurfaceWidth() !== null
        ? sideSurfaceEffectiveWidth(sideSurfaceWidth()!)
        : (activeSurfaceElement?.getBoundingClientRect().width ??
          MIN_SIDE_SURFACE_WIDTH)
    const nextEffectiveWidth = clampSideSurfaceWidth(current + delta)
    const nextBaselineWidth =
      sideSurfaceBaselineFromEffectiveWidth(nextEffectiveWidth)
    setSideSurfaceWidth(nextBaselineWidth)
    persistSideSurfaceWidth(nextBaselineWidth)
  }
  const startSideSurfaceResize: JSX.EventHandlerUnion<
    HTMLButtonElement,
    PointerEvent
  > = (event) => {
    if (activeSideSurfaceExpanded()) return
    const pointerEvent = event as PointerEvent
    const startX = pointerEvent.clientX
    const measuredStartWidth =
      activeSurfaceElement?.getBoundingClientRect().width ?? 0
    const startWidth =
      measuredStartWidth > 0
        ? measuredStartWidth
        : sideSurfaceWidth() !== null
          ? sideSurfaceEffectiveWidth(sideSurfaceWidth()!)
          : MIN_SIDE_SURFACE_WIDTH
    const target = pointerEvent.currentTarget as HTMLButtonElement

    activeSurfaceResizeCleanup?.()
    setResizingSideSurface(true)
    target.setPointerCapture?.(pointerEvent.pointerId)
    pointerEvent.preventDefault()

    const handleMove = (moveEvent: PointerEvent) => {
      const nextEffectiveWidth = clampSideSurfaceWidth(
        startWidth + (startX - moveEvent.clientX)
      )
      setSideSurfaceWidth(
        sideSurfaceBaselineFromEffectiveWidth(nextEffectiveWidth)
      )
    }
    const handleEnd = (endEvent: PointerEvent) => {
      target.releasePointerCapture?.(endEvent.pointerId)
      setResizingSideSurface(false)
      const width = sideSurfaceWidth()
      if (width !== null) persistSideSurfaceWidth(width)
      window.removeEventListener("pointermove", handleMove)
      window.removeEventListener("pointerup", handleEnd)
      window.removeEventListener("pointercancel", handleEnd)
      activeSurfaceResizeCleanup = undefined
    }

    window.addEventListener("pointermove", handleMove)
    window.addEventListener("pointerup", handleEnd)
    window.addEventListener("pointercancel", handleEnd)
    activeSurfaceResizeCleanup = () => {
      setResizingSideSurface(false)
      window.removeEventListener("pointermove", handleMove)
      window.removeEventListener("pointerup", handleEnd)
      window.removeEventListener("pointercancel", handleEnd)
    }
  }
  const handleSideSurfaceResizeKeyDown: JSX.EventHandlerUnion<
    HTMLButtonElement,
    KeyboardEvent
  > = (event) => {
    if (activeSideSurfaceExpanded()) return
    const step = event.shiftKey ? 80 : 24
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      resizeSideSurfaceBy(step)
      return
    }
    if (event.key === "ArrowRight") {
      event.preventDefault()
      resizeSideSurfaceBy(-step)
    }
  }
  onCleanup(() => activeSurfaceResizeCleanup?.())
  createEffect(() => {
    const element = workbenchElement
    if (!element) return

    const measure = () => {
      setMeasuredWorkbenchWidth(element.getBoundingClientRect().width)
    }

    measure()

    if (typeof ResizeObserver === "undefined") {
      if (typeof window !== "undefined") {
        window.addEventListener("resize", measure)
        onCleanup(() => window.removeEventListener("resize", measure))
      }
      return
    }

    const observer = new ResizeObserver(measure)
    observer.observe(element)
    if (typeof window !== "undefined") {
      window.addEventListener("resize", measure)
    }
    onCleanup(() => {
      observer.disconnect()
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", measure)
      }
    })
  })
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

  const activateSurfaceTab = (tab: WorkspaceSurfaceTab) => {
    if (tab.kind === "files" && tab.artifactId) {
      requestArtifactViewer(tab.artifactId, tab.agentId ?? null)
    }
  }

  const ensureSurfaceTab = (surface: WorkspaceStandardSurfaceKind) => {
    const existingTab = surfaceTabs().find((tab) => tab.id === surface)
    if (existingTab) {
      setActiveSurfaceTabId(existingTab.id)
      activateSurfaceTab(existingTab)
      return
    }

    setSurfaceTabs([...surfaceTabs(), SURFACE_TABS[surface]])
    setActiveSurfaceTabId(surface)
  }

  const ensureArtifactSurfaceTab = (
    artifactId: string,
    agentId?: string | null
  ) => {
    const trimmedArtifactId = artifactId.trim()
    if (!trimmedArtifactId) {
      return
    }

    const tabId = artifactSurfaceTabId(trimmedArtifactId, agentId)
    setClosedArtifactTabId(null)
    const existingTab = surfaceTabs().find((tab) => tab.id === tabId)
    if (existingTab) {
      const selection = filesSurfaceSelection()
      if (
        selection.artifactId === trimmedArtifactId &&
        selection.title &&
        existingTab.title !== selection.title
      ) {
        setSurfaceTabs((tabs) =>
          tabs.map((tab) =>
            tab.id === tabId ? { ...tab, title: selection.title } : tab
          )
        )
      }
      setActiveSurfaceTabId(existingTab.id)
      activateSurfaceTab(existingTab)
      return
    }

    const selection = filesSurfaceSelection()
    const title =
      selection.artifactId === trimmedArtifactId && selection.title
        ? selection.title
        : "Opening file"
    const nextTab: WorkspaceSurfaceTab = {
      id: tabId,
      kind: "files",
      title,
      artifactId: trimmedArtifactId,
      agentId: agentId ?? null,
    }
    setSurfaceTabs([...surfaceTabs(), nextTab])
    setActiveSurfaceTabId(tabId)
    activateSurfaceTab(nextTab)
  }

  const selectSurfaceTab = (tabId: WorkspaceSurfaceTabId) => {
    if (tabId === activeSurfaceTabId()) return
    const tab = surfaceTabs().find((item) => item.id === tabId)
    if (!tab) return
    track("desktop_workbench", {
      action: "select_surface_tab",
      context: tabId,
    })
    withScrollPreservationSync(
      () => {
        setActiveSurfaceTabId(tabId)
        activateSurfaceTab(tab)
      },
      {
        durationMs: 260,
      }
    )
  }

  const reorderSurfaceTab = (
    draggedTabId: WorkspaceSurfaceTabId,
    targetTabId: WorkspaceSurfaceTabId
  ) => {
    if (draggedTabId === targetTabId) return
    const tabs = surfaceTabs()
    const fromIndex = tabs.findIndex((tab) => tab.id === draggedTabId)
    const toIndex = tabs.findIndex((tab) => tab.id === targetTabId)
    if (fromIndex === -1 || toIndex === -1) return

    const nextTabs = [...tabs]
    const [movedTab] = nextTabs.splice(fromIndex, 1)
    if (!movedTab) return
    nextTabs.splice(toIndex, 0, movedTab)
    setSurfaceTabs(nextTabs)
  }

  const selectPanel = (panel: WorkspacePanel) => {
    const current = workspacePanel()
    const nextSurface = panel === "memories" ? panel : activeSideSurface()
    track("desktop_workbench", { action: "select_panel", context: panel })

    const applyPanelSelection = () => {
      setWorkspacePanel(panel)
      if (panel === "memories") {
        ensureSurfaceTab(panel)
      }
    }

    if (nextSurface !== activeSideSurface() || current !== panel) {
      // Side surfaces resize the permanent chat column; keep the reader
      // anchored through the width change.
      withScrollPreservationSync(applyPanelSelection, { durationMs: 260 })
    } else {
      applyPanelSelection()
    }

    if (panel === "chat") {
      setMainSurface(activeThreadId() ? "chat" : "new-chat")
    }
  }

  const closeSurfaceTab = (surface: WorkspaceSurfaceTabId) => {
    const tabs = surfaceTabs()
    const tabIndex = tabs.findIndex((tab) => tab.id === surface)
    if (tabIndex === -1) return
    const closingTab = tabs[tabIndex]
    const closingActiveTab = activeSurfaceTabId() === surface

    track("desktop_workbench", {
      action: "close_surface_tab",
      context: surface,
    })

    withScrollPreservationSync(
      () => {
        const nextTabs = tabs.filter((tab) => tab.id !== surface)
        const nextActiveTab = closingActiveTab
          ? (nextTabs[Math.min(tabIndex, nextTabs.length - 1)]?.id ?? null)
          : activeSurfaceTabId()
        const nextActiveSurface =
          nextTabs.find((tab) => tab.id === nextActiveTab) ?? null

        batch(() => {
          if (closingTab?.kind === "files" && closingTab.artifactId) {
            const closingArtifactId = closingTab.artifactId
            const selection = filesSurfaceSelection()

            setClosedArtifactTabId(closingArtifactId)
            setClosedArtifactClearAcks(0)

            if (selection.artifactId === closingArtifactId) {
              if (
                nextActiveSurface?.kind === "files" &&
                nextActiveSurface.artifactId
              ) {
                setFilesSurfaceSelection({
                  title: nextActiveSurface.title,
                  kind: "",
                  artifactId: nextActiveSurface.artifactId,
                  agentId: nextActiveSurface.agentId ?? null,
                })
              } else {
                setFilesSurfaceSelection({
                  title: "",
                  kind: "",
                  artifactId: null,
                  agentId: null,
                })
              }
            }

            if (closingActiveTab && nextActiveSurface?.kind !== "files") {
              requestArtifactWorkspaceMode("artifacts")
              clearArtifactViewerRequest()
            }
          }

          setSurfaceTabs(nextTabs)
          setActiveSurfaceTabId(nextActiveTab)
          if (nextActiveSurface) activateSurfaceTab(nextActiveSurface)

          if (!nextTabs.some((tab) => tab.kind === "files"))
            setFilesExpanded(false)
          if (!nextTabs.some((tab) => tab.kind === "memories")) {
            setForYouExpanded(false)
          }
        })
      },
      { durationMs: 260 }
    )
  }

  const resetMainSurfaceForWorkbench = () => {
    setMainSurface(untrack(() => (activeThreadId() ? "chat" : "new-chat")))
  }

  createEffect(() => {
    const selection = filesSurfaceSelection()
    if (!selection.artifactId || !selection.title) return

    setSurfaceTabs((tabs) => {
      const hasTitleUpdate = tabs.some(
        (tab) =>
          tab.kind === "files" &&
          tab.artifactId === selection.artifactId &&
          tab.title !== selection.title
      )
      if (!hasTitleUpdate) {
        return tabs
      }

      return tabs.map((tab) =>
        tab.kind === "files" && tab.artifactId === selection.artifactId
          ? { ...tab, title: selection.title }
          : tab
      )
    })
  })

  createEffect(() => {
    const selection = filesSurfaceSelection()
    const closedArtifactId = closedArtifactTabId()
    if (
      closedArtifactId &&
      selection.artifactId &&
      selection.artifactId !== closedArtifactId
    ) {
      setClosedArtifactTabId(null)
      setClosedArtifactClearAcks(0)
      return
    }
    if (closedArtifactId && !selection.artifactId) {
      const nextAckCount = untrack(closedArtifactClearAcks) + 1
      setClosedArtifactClearAcks(nextAckCount)
      if (nextAckCount >= 2) {
        setClosedArtifactTabId(null)
        setClosedArtifactClearAcks(0)
      }
    }
  })

  createEffect(() => {
    const selection = filesSurfaceSelection()
    if (
      !selection.artifactId ||
      !selection.title ||
      workspacePanel() !== "files"
    )
      return
    if (selection.artifactId === closedArtifactTabId()) return
    ensureArtifactSurfaceTab(selection.artifactId, selection.agentId ?? null)
  })

  const toggleSettings = () => {
    if (activeSurfaceTabId() === "settings") {
      closeSurfaceTab("settings")
      return
    }
    if (navigationLocked()) return
    track("settings", { action: "view", entry: "desktop_workbench" })
    withScrollPreservationSync(
      () => {
        ensureSurfaceTab("settings")
        setMainSurface(activeThreadId() ? "chat" : "new-chat")
      },
      { durationMs: 260 }
    )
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
    { conflictBehavior: "replace", ignoreInputs: false }
  )

  createHotkey("Mod+,", toggleSettings, {
    conflictBehavior: "replace",
    ignoreInputs: false,
  })
  createHotkey("Alt+N", openNewChat, {
    conflictBehavior: "replace",
    ignoreInputs: false,
  })
  createHotkey(
    "Escape",
    (event) => {
      if (activeSurfaceTabId() !== "settings" || event.defaultPrevented) return
      if (Object.values(ModalId).some((id) => modal.getModalState(id))) return
      event.preventDefault()
      closeSurfaceTab("settings")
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
    switch (mainSurface()) {
      case "files":
        setWorkspacePanel("files")
        if (selectedArtifactViewerId()) {
          ensureArtifactSurfaceTab(
            selectedArtifactViewerId() ?? "",
            selectedArtifactViewerAgentId()
          )
        }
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
        ensureSurfaceTab("memories")
        resetMainSurfaceForWorkbench()
        return
      case "settings":
        ensureSurfaceTab("settings")
        resetMainSurfaceForWorkbench()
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
      workspacePanel() !== "files" &&
      !activeSideSurface() &&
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
        const artifactId = initialTarget.slice("artifact:".length)
        requestArtifactViewer(artifactId)
        ensureArtifactSurfaceTab(artifactId)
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
      <div class="workspace-ide-body">
        <aside
          id="workspace-ide-context-panel"
          class="workspace-ide-context-panel"
          aria-label="Agents and chats"
        >
          <header
            class="workspace-ide-sidebar-top"
            aria-label="Sidebar controls"
          >
            <div class="workspace-ide-brand">
              <button
                type="button"
                class="workspace-ide-profile-entry"
                onClick={toggleSettings}
                disabled={
                  navigationLocked() && activeSurfaceTabId() !== "settings"
                }
                aria-label={
                  activeSurfaceTabId() === "settings"
                    ? "Close Settings tab"
                    : "Open profile and settings"
                }
                title={
                  activeSurfaceTabId() === "settings"
                    ? "Close Settings tab (\u2318,)"
                    : "Open profile and settings (\u2318,)"
                }
              >
                <span class="workspace-ide-profile-avatar" aria-hidden="true">
                  D
                </span>
                <span class="workspace-ide-profile-copy">
                  <span class="workspace-ide-profile-label">Ditto</span>
                </span>
              </button>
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
                  <Show
                    when={isDarkTheme()}
                    fallback={<Moon class="h-4 w-4" />}
                  >
                    <Sun class="h-4 w-4" />
                  </Show>
                </button>
              </div>
            </div>
          </header>
          <nav class="workspace-ide-sidebar-tabs" aria-label="Sidebar surfaces">
            <For each={primaryDockItems()}>
              {(item) => (
                <SidebarTabButton
                  item={item}
                  selected={workspacePanel() === item.id}
                  onSelect={() => selectPanel(item.id)}
                />
              )}
            </For>
          </nav>
          <div class="workspace-ide-sidebar-command">
            <button
              ref={(element) => {
                searchButtonRef = element
              }}
              type="button"
              class="workspace-ide-command-center"
              onClick={() => openQuickSearch("toolbar")}
              aria-label="Search workspace"
              title="Search workspace"
            >
              <Search class="h-3.5 w-3.5" />
              <span>Search workspace</span>
              <kbd class="workspace-ide-kbd" aria-hidden="true">
                ⌘K
              </kbd>
            </button>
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
          </div>
          <Show
            when={shouldRenderFilesSidebar()}
            fallback={
              <ThreadSidebarContent
                persistent
                workspaceShell
                compact={sidebarCollapsed()}
              />
            }
          >
            <div
              id={FILES_SIDEBAR_PORTAL_ID}
              data-testid="workspace-files-sidebar"
              class="workspace-ide-files-sidebar"
            >
              <FilesSurface
                initialWorkspaceId={activeThreadId()}
                sessions={sessions()}
                sourceFilter={fileSourceFilter()}
                onSourceFilterChange={setFileSourceFilter}
                embedded
                sidebarBrowserOnly
              />
            </div>
          </Show>
        </aside>
        <section
          ref={(element) => {
            workbenchElement = element
          }}
          class="workspace-ide-workbench"
          aria-label="Ditto workbench"
        >
          <div
            class={cn(
              "workspace-ide-content",
              (workspacePanel() === "chat" ||
                workspacePanel() === "files" ||
                workspacePanel() === "memories" ||
                activeSideSurface()) &&
                "workspace-ide-content-chat",
              activeSideSurface() &&
                !activeSideSurfaceExpanded() &&
                "workspace-ide-content-with-side-surface"
            )}
          >
            <Switch>
              <Match when={workspacePanel() === "code"}>
                <CodeWorkspaceSurface embedded />
              </Match>
              {/* Chat is the permanent center; Files and For You open as side
                  surfaces next to it (chat stays mounted and streaming). */}
              <Match when={true}>
                <Show when={!activeSideSurfaceExpanded()}>
                  <div class="workspace-ide-chat-surface">{props.chatFeed}</div>
                </Show>
                <Show when={activeSurfaceTab()}>
                  <aside
                    ref={(element) => {
                      activeSurfaceElement = element
                    }}
                    class={cn(
                      "workspace-ide-side-surface",
                      resizingSideSurface() &&
                        "workspace-ide-side-surface-resizing",
                      activeSideSurface() === "files" &&
                        "workspace-ide-files-surface",
                      activeSideSurface() === "memories" &&
                        "workspace-ide-foryou-surface",
                      activeSideSurface() === "settings" &&
                        "workspace-ide-settings-surface",
                      activeSideSurface() === "files" &&
                        filesExpanded() &&
                        "workspace-ide-files-expanded",
                      activeSideSurface() === "memories" &&
                        forYouExpanded() &&
                        "workspace-ide-foryou-expanded"
                    )}
                    aria-label="Open surfaces"
                    style={sideSurfaceStyle()}
                    data-testid={
                      activeSideSurface() === "files"
                        ? "files-side-surface"
                        : activeSideSurface() === "memories"
                          ? "foryou-surface"
                          : "settings-side-surface"
                    }
                  >
                    <button
                      type="button"
                      role="separator"
                      class="workspace-ide-side-surface-resize-handle"
                      aria-label="Resize surface"
                      aria-orientation="vertical"
                      aria-valuemin={MIN_SIDE_SURFACE_WIDTH}
                      aria-valuemax={sideSurfaceMaxWidth()}
                      aria-valuenow={
                        sideSurfaceWidth() !== null
                          ? sideSurfaceEffectiveWidth(sideSurfaceWidth()!)
                          : Math.round(
                              activeSurfaceElement?.getBoundingClientRect()
                                .width ?? MIN_SIDE_SURFACE_WIDTH
                            )
                      }
                      disabled={activeSideSurfaceExpanded()}
                      onPointerDown={startSideSurfaceResize}
                      onKeyDown={handleSideSurfaceResizeKeyDown}
                    />
                    <SurfaceTabStrip
                      tabs={surfaceTabs()}
                      activeTabId={activeSurfaceTabId()}
                      forYouExpanded={forYouExpanded()}
                      onSelectTab={selectSurfaceTab}
                      onCloseTab={closeSurfaceTab}
                      onReorderTab={reorderSurfaceTab}
                      onToggleForYouExpanded={() =>
                        setForYouExpanded(!forYouExpanded())
                      }
                    />
                    <Switch>
                      <Match when={activeSideSurface() === "files"}>
                        <FilesSurface
                          initialWorkspaceId={activeThreadId()}
                          sessions={sessions()}
                          sourceFilter={fileSourceFilter()}
                          onSourceFilterChange={setFileSourceFilter}
                          embedded
                          browserPaneEnabled={false}
                          viewerExpanded={filesExpanded()}
                          onToggleViewerExpanded={() =>
                            setFilesExpanded(!filesExpanded())
                          }
                        />
                      </Match>
                      <Match when={activeSideSurface() === "memories"}>
                        {/* Inner boundary: a suspending query inside For You must
                            not bubble to the app-level Suspense and blank the
                            whole screen. */}
                        <Suspense
                          fallback={
                            <div class="flex flex-col gap-3 p-4">
                              <div class="h-9 w-2/3 bg-muted/60 rounded animate-pulse" />
                              <div class="h-40 bg-muted/40 rounded-lg animate-pulse" />
                              <div class="h-40 bg-muted/40 rounded-lg animate-pulse" />
                            </div>
                          }
                        >
                          <MemoriesSurface embedded />
                        </Suspense>
                      </Match>
                      <Match when={activeSideSurface() === "settings"}>
                        <div class="workspace-ide-settings-tab-body">
                          <LazyShow
                            load={() =>
                              import("@/components/modals/Settings").then(
                                (mod) => ({
                                  default: mod.SettingsSurfaceContent,
                                })
                              )
                            }
                            cacheKey="settings-surface"
                            fallback={<SettingsSkeleton />}
                          >
                            {(SettingsSurfaceContent) => (
                              <SettingsSurfaceContent showDesktopSidebar />
                            )}
                          </LazyShow>
                        </div>
                      </Match>
                    </Switch>
                  </aside>
                </Show>
              </Match>
            </Switch>
          </div>
        </section>
      </div>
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

function SurfaceTabStrip(props: {
  tabs: WorkspaceSurfaceTab[]
  activeTabId: WorkspaceSurfaceTabId | null
  forYouExpanded: boolean
  onSelectTab: (tabId: WorkspaceSurfaceTabId) => void
  onCloseTab: (tabId: WorkspaceSurfaceTabId) => void
  onReorderTab: (
    draggedTabId: WorkspaceSurfaceTabId,
    targetTabId: WorkspaceSurfaceTabId
  ) => void
  onToggleForYouExpanded: () => void
}) {
  const [draggedTabId, setDraggedTabId] =
    createSignal<WorkspaceSurfaceTabId | null>(null)

  return (
    <header class="workspace-ide-surface-tabbar">
      <div class="workspace-ide-surface-tabs" role="tablist">
        <For each={props.tabs}>
          {(tab) => {
            const selected = () => props.activeTabId === tab.id
            return (
              <div
                class={cn(
                  "workspace-ide-surface-tab",
                  selected() && "workspace-ide-surface-tab-active"
                )}
                onDragOver={(event) => {
                  if (!draggedTabId() || draggedTabId() === tab.id) return
                  event.preventDefault()
                  if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
                }}
                onDrop={(event) => {
                  event.preventDefault()
                  const sourceTabId =
                    event.dataTransfer?.getData("text/plain") || draggedTabId()
                  setDraggedTabId(null)
                  if (!sourceTabId || sourceTabId === tab.id) return
                  props.onReorderTab(sourceTabId, tab.id)
                }}
              >
                <button
                  type="button"
                  class="workspace-ide-surface-tab-select"
                  role="tab"
                  draggable
                  aria-selected={selected()}
                  onDragStart={(event) => {
                    setDraggedTabId(tab.id)
                    event.dataTransfer?.setData("text/plain", tab.id)
                    if (event.dataTransfer) {
                      event.dataTransfer.effectAllowed = "move"
                    }
                  }}
                  onDragEnd={() => setDraggedTabId(null)}
                  onClick={() => props.onSelectTab(tab.id)}
                >
                  <SurfaceTabIcon kind={tab.kind} />
                  <span>{tab.title}</span>
                </button>
                <button
                  type="button"
                  class="workspace-ide-surface-tab-close"
                  draggable={false}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                  }}
                  onMouseDown={(event) => {
                    event.stopPropagation()
                  }}
                  onDragStart={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                  }}
                  onClick={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    props.onCloseTab(tab.id)
                  }}
                  aria-label={`Close ${tab.title} tab`}
                  title={`Close ${tab.title} tab`}
                >
                  <X class="h-3 w-3" />
                </button>
              </div>
            )
          }}
        </For>
      </div>
      <Show
        when={
          props.tabs.find((tab) => tab.id === props.activeTabId)?.kind ===
          "memories"
        }
      >
        <div class="workspace-ide-surface-tabbar-actions">
          <button
            type="button"
            class="workspace-ide-side-surface-button"
            onClick={props.onToggleForYouExpanded}
            aria-label={
              props.forYouExpanded ? "Exit full screen" : "Full screen"
            }
            title={props.forYouExpanded ? "Exit full screen" : "Full screen"}
          >
            <Show
              when={props.forYouExpanded}
              fallback={<Maximize2 class="h-3.5 w-3.5" />}
            >
              <Minimize2 class="h-3.5 w-3.5" />
            </Show>
          </button>
        </div>
      </Show>
    </header>
  )
}

function SurfaceTabIcon(props: { kind: WorkspaceSurfaceKind }) {
  return (
    <Show
      when={props.kind === "files"}
      fallback={
        <Show
          when={props.kind === "settings"}
          fallback={<Sparkles class="h-3.5 w-3.5" />}
        >
          <Settings class="h-3.5 w-3.5" />
        </Show>
      }
    >
      <Briefcase class="h-3.5 w-3.5" />
    </Show>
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

function SidebarTabButton(props: {
  item: IdePanelItem
  selected: boolean
  onSelect: () => void
  compact?: boolean
  ariaLabel?: string
}) {
  const label = createMemo(() => badgeLabel(props.item.badge))

  return (
    <button
      type="button"
      class={cn(
        "workspace-ide-sidebar-tab",
        props.compact && "workspace-ide-sidebar-tab-compact",
        props.selected && "workspace-ide-sidebar-tab-active"
      )}
      onClick={props.onSelect}
      aria-label={props.ariaLabel ?? props.item.label}
      aria-current={props.selected ? "page" : undefined}
    >
      <props.item.icon class="h-4 w-4" />
      <span>{props.item.label}</span>
      <Show when={label()}>
        {(value) => (
          <span class="workspace-ide-sidebar-tab-badge">{value()}</span>
        )}
      </Show>
    </button>
  )
}
