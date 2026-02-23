import {
  Brain,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Network,
  UserCheck,
  Workflow,
} from "lucide-solid"
import {
  createEffect,
  createSignal,
  JSX,
  on,
  onCleanup,
  Show,
  Suspense,
  untrack,
} from "solid-js"
import { Memory } from "@/api/memories"
import MemoriesDashboardContent, {
  DashboardView,
} from "@/components/modals/MemoriesDashboard/MemoriesDashboardContent"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import ThoughtTrainWorkspace from "@/components/ThoughtTrains/ThoughtTrainWorkspace"
import PersonalitySidebarContent from "@/components/PersonalitySidebarContent"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { useTheme } from "@/components/theme-provider"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { clearActiveSubject, getActiveSubject } from "@/hooks/useSubjectViewer"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getMemoryText } from "@/lib/memory-utils"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import "./WidescreenLayout.css"
import "@/components/modals/MemoryNetwork.css"

interface DesktopLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
}

/**
 * Desktop/widescreen layout with memory network sidebar attached to chat.
 * Only rendered on screens >= 1280px width.
 */
export default function DesktopLayout(props: DesktopLayoutProps) {
  const {
    memories,
    pairDetails,
    loading,
    currentRootMemory,
    sidebarOpen,
    setSidebarOpen,
    setCurrentRootMemory,
  } = createMemoryNetwork()
  const { effectiveTheme } = useTheme()
  const modal = useModal()
  const subjectGraphResult = useSubjectGraph(7)

  // Right sidebar state
  const [sidebarWidth, setSidebarWidth] = createSignal(600)
  const [isResizing, setIsResizing] = createSignal(false)
  let sidebarRef!: HTMLElement
  let resizeHandleRef!: HTMLDivElement

  // Left sidebar state (Settings)
  const {
    leftSidebarOpen,
    setLeftSidebarOpen,
    leftSidebarWidth,
    setLeftSidebarWidth,
  } = useSettingsSidebar()
  const [isResizingLeft, setIsResizingLeft] = createSignal(false)
  let leftSidebarRef!: HTMLElement
  let leftResizeHandleRef!: HTMLDivElement

  // Sidebar view: dashboard, network (memory graph), thoughts (thought trains), personality
  type SidebarView = "dashboard" | "network" | "thoughts" | "personality"
  const [sidebarView, setSidebarView] = createSignal<SidebarView>("dashboard")

  // Dashboard view state (for the MemoriesDashboardContent component)
  const [dashboardView, setDashboardView] = createSignal<DashboardView>({
    type: "home",
  })

  // Get user prompt text from input parts
  const getUserPromptText = (memory: Memory): string => {
    const { prompt } = getMemoryText(memory)
    return prompt
  }

  // Listen for memories modal opening in widescreen mode
  createEffect(() => {
    const modalState = modal.getModalState(ModalId.memories)

    if (modalState) {
      untrack(() => {
        modal.createCloseHandler(ModalId.memories)()

        // Check if a subject link was clicked
        const activeSubject = getActiveSubject()
        if (activeSubject) {
          clearActiveSubject()
          // Open sidebar in dashboard view and navigate to subject profile
          withScrollPreservation(() => {
            setSidebarView("dashboard")
            setDashboardView({
              type: "subject-profile",
              subject: {
                id: activeSubject.id ?? "",
                subjectText: activeSubject.name,
                pairCount: 0,
              },
            })
            setSidebarOpen(true)
          })
          return
        }

        // If we have a root memory (from "Show memory graph" on a message),
        // the memory network effect will handle switching to graph view
        if (currentRootMemory()) {
          return
        }

        // Toggle behavior: if dashboard is showing and sidebar is open, collapse
        withScrollPreservation(() => {
          if (sidebarView() === "dashboard" && sidebarOpen()) {
            setSidebarOpen(false)
          } else {
            setSidebarView("dashboard")
            setDashboardView({ type: "home" })
            setSidebarOpen(true)
          }
        })
      })
    }
  })

  // Switch to network view when sidebar opens from showMemoryNetwork button
  createEffect(
    on(sidebarOpen, (isOpen, wasOpen) => {
      if (isOpen && !wasOpen && currentRootMemory()) {
        setSidebarView("network")
      }
    })
  )

  // Also switch to network view when a root memory is set while sidebar is already open
  createEffect(
    on(currentRootMemory, (memory) => {
      if (memory && sidebarOpen()) {
        setSidebarView("network")
      }
    })
  )

  // Derive isReady for network view (specific memory selected)
  const isReady = () =>
    currentRootMemory() && !loading() && memories().length > 0

  // Default graph data from top subjects (when no specific memory is selected)
  const defaultGraphMemories = () => {
    if (subjectGraphResult.isLoading) return []
    return subjectGraphResult.data?.memories ?? []
  }
  const defaultGraphPairDetails = () => {
    if (subjectGraphResult.isLoading) return {}
    return subjectGraphResult.data?.details ?? {}
  }
  const defaultGraphReady = () =>
    !subjectGraphResult.isLoading && defaultGraphMemories().length > 0
  const defaultRootNodeConfig = () => ({
    id: "top-memories-root",
    label: "Top Subjects",
    title: "Top Subjects",
    isQueryNode: false,
    color: "#8B5CF6",
  })

  // Root node config for network view
  const rootNodeConfig = () => {
    const currentMem = currentRootMemory()
    if (!currentMem) return null
    return {
      id: currentMem.id || "root-memory-node",
      label: (() => {
        const prompt = getUserPromptText(currentMem)
        if (!prompt) return "Memory"
        let cleanPrompt = prompt
        if (
          cleanPrompt.includes("![") &&
          cleanPrompt.includes("](") &&
          cleanPrompt.includes(")")
        ) {
          cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "[image]")
        }
        return (
          cleanPrompt.substring(0, 30) + (cleanPrompt.length > 30 ? "..." : "")
        )
      })(),
      title: (() => {
        const prompt = getUserPromptText(currentMem)
        if (!prompt) return "Central Memory: N/A"
        let cleanPrompt = prompt
        if (
          cleanPrompt.includes("![") &&
          cleanPrompt.includes("](") &&
          cleanPrompt.includes(")")
        ) {
          cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "[image]")
        }
        return `Central Memory: ${cleanPrompt}`
      })(),
      isQueryNode: false,
      originalMemory: currentMem,
      color: "#FF5733",
    }
  }

  // Right sidebar resize handlers
  const handleResizeStart = (e: MouseEvent) => {
    e.preventDefault()
    setIsResizing(true)
  }

  const handleResize = (e: MouseEvent) => {
    if (!isResizing() || !sidebarRef) return
    const container = sidebarRef.closest(".widescreen-chat-container")
    if (!container) return
    const containerRect = container.getBoundingClientRect()
    const newWidth = containerRect.right - e.clientX
    const minWidth = 350
    const maxWidth = Math.min(1200, containerRect.width * 0.7)
    const clampedWidth = Math.max(minWidth, Math.min(maxWidth, newWidth))
    setSidebarWidth(clampedWidth)
  }

  const cleanupResize = () => {
    document.removeEventListener("mousemove", handleResize)
    document.removeEventListener("mouseup", handleResizeEnd)
    document.body.style.cursor = ""
    document.body.style.userSelect = ""
  }

  const handleResizeEnd = () => {
    cleanupResize()
    setIsResizing(false)
  }

  createEffect(() => {
    if (isResizing()) {
      document.addEventListener("mousemove", handleResize)
      document.addEventListener("mouseup", handleResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      onCleanup(cleanupResize)
    }
  })

  onCleanup(cleanupResize)

  const toggleCollapse = () => {
    withScrollPreservation(() => {
      setSidebarOpen((prev) => !prev)
    })
  }

  const toggleLeftCollapse = () => {
    withScrollPreservation(() => {
      setLeftSidebarOpen((prev) => !prev)
    })
  }

  // Left sidebar resize handlers
  const handleLeftResizeStart = (e: MouseEvent) => {
    e.preventDefault()
    setIsResizingLeft(true)
  }

  const handleLeftResize = (e: MouseEvent) => {
    if (!isResizingLeft() || !leftSidebarRef) return
    const container = leftSidebarRef.closest(".widescreen-chat-container")
    if (!container) return
    const containerRect = container.getBoundingClientRect()
    const newWidth = e.clientX - containerRect.left
    const minWidth = 350
    const maxWidth = Math.min(600, containerRect.width * 0.4)
    const clampedWidth = Math.max(minWidth, Math.min(maxWidth, newWidth))
    setLeftSidebarWidth(clampedWidth)
  }

  const cleanupLeftResize = () => {
    document.removeEventListener("mousemove", handleLeftResize)
    document.removeEventListener("mouseup", handleLeftResizeEnd)
    document.body.style.cursor = ""
    document.body.style.userSelect = ""
  }

  const handleLeftResizeEnd = () => {
    cleanupLeftResize()
    setIsResizingLeft(false)
  }

  createEffect(() => {
    if (isResizingLeft()) {
      document.addEventListener("mousemove", handleLeftResize)
      document.addEventListener("mouseup", handleLeftResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"
      onCleanup(cleanupLeftResize)
    }
  })

  onCleanup(cleanupLeftResize)

  return (
    <div class="widescreen-layout fixed inset-0 flex h-svh overflow-hidden">
      {/* Skip to main content link for keyboard navigation */}
      <a
        href="#main-content"
        class="absolute left-0 top-0 z-[9999] -translate-y-full bg-primary text-primary-foreground px-4 py-2 rounded-md focus:translate-y-0 focus:m-2 transition-transform"
      >
        Skip to main content
      </a>

      {/* Background gradient */}
      <div class="widescreen-background absolute inset-0" />

      {/* Main content area */}
      <div class="widescreen-main flex-1 min-w-0">
        <div class="widescreen-chat-container">
          {/* Left Sidebar - Settings */}
          <aside
            ref={leftSidebarRef}
            aria-label="Side panel"
            class={cn(
              "widescreen-left-sidebar",
              !leftSidebarOpen() && "widescreen-left-sidebar-collapsed"
            )}
            style={{
              width: !leftSidebarOpen() ? "0px" : `${leftSidebarWidth()}px`,
              "min-width": !leftSidebarOpen()
                ? "0px"
                : `${leftSidebarWidth()}px`,
            }}
          >
            <div
              class="widescreen-left-sidebar-content"
              data-theme={effectiveTheme()}
            >
              <Show when={leftSidebarOpen()}>
                <SettingsSidebarContent />
              </Show>
            </div>
          </aside>

          {/* Left Resize Handle */}
          <Show when={leftSidebarOpen()}>
            <div
              ref={leftResizeHandleRef}
              class={cn(
                "widescreen-resize-handle-left",
                isResizingLeft() && "widescreen-resize-handle-left-active"
              )}
              onMouseDown={handleLeftResizeStart}
              style={{ cursor: "col-resize" }}
            >
              <div class="widescreen-resize-handle-grip">
                <GripVertical class="h-4 w-4" />
              </div>
              <button
                class="widescreen-resize-handle-collapse"
                onClick={(e) => {
                  e.stopPropagation()
                  triggerHaptic(HapticPattern.Light)
                  toggleLeftCollapse()
                }}
                aria-label="Collapse side panel"
              >
                <ChevronLeft class="h-4 w-4" />
              </button>
            </div>
          </Show>

          <main id="main-content" class="widescreen-chat-content">
            {props.topBar}
            {props.chatFeed}
          </main>

          {/* Right Resize Handle */}
          <Show when={sidebarOpen()}>
            <div
              ref={resizeHandleRef}
              class={cn(
                "widescreen-resize-handle",
                isResizing() && "widescreen-resize-handle-active"
              )}
              onMouseDown={handleResizeStart}
              style={{ cursor: "col-resize" }}
            >
              <div class="widescreen-resize-handle-grip">
                <GripVertical class="h-4 w-4" />
              </div>
              <button
                class="widescreen-resize-handle-collapse"
                onClick={(e) => {
                  e.stopPropagation()
                  triggerHaptic(HapticPattern.Light)
                  toggleCollapse()
                }}
                aria-label="Collapse sidebar"
              >
                <ChevronRight class="h-4 w-4" />
              </button>
            </div>
          </Show>

          {/* Right Sidebar */}
          <aside
            ref={sidebarRef}
            aria-label="Memory network"
            class={cn(
              "widescreen-sidebar",
              !sidebarOpen() && "widescreen-sidebar-collapsed"
            )}
            style={{
              width: !sidebarOpen() ? "0px" : `${sidebarWidth()}px`,
              "min-width": !sidebarOpen() ? "0px" : `${sidebarWidth()}px`,
            }}
          >
            <div
              class="widescreen-sidebar-content"
              data-theme={effectiveTheme()}
            >
              {/* Header with 4-tab toggle */}
              <Show when={sidebarOpen()}>
                <div class="widescreen-sidebar-header">
                  <div class="widescreen-sidebar-toggle-group">
                    <button
                      class={cn(
                        "widescreen-sidebar-toggle-button",
                        sidebarView() === "dashboard" &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setSidebarView("dashboard")
                        setCurrentRootMemory(null)
                      }}
                      aria-label="Show memories dashboard"
                    >
                      <Brain class="h-3.5 w-3.5" />
                      <span>Dashboard</span>
                    </button>
                    <button
                      class={cn(
                        "widescreen-sidebar-toggle-button",
                        sidebarView() === "network" &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setSidebarView("network")
                      }}
                      aria-label="Show memory network graph"
                    >
                      <Network class="h-3.5 w-3.5" />
                      <span>Network</span>
                    </button>
                    <button
                      class={cn(
                        "widescreen-sidebar-toggle-button",
                        sidebarView() === "thoughts" &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setSidebarView("thoughts")
                      }}
                      aria-label="Show thought trains"
                    >
                      <Workflow class="h-3.5 w-3.5" />
                      <span>Thoughts</span>
                    </button>
                    <button
                      class={cn(
                        "widescreen-sidebar-toggle-button",
                        sidebarView() === "personality" &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        track("personality_dashboard", {
                          action: "view",
                          entry: "nav",
                        })
                        setSidebarView("personality")
                      }}
                      aria-label="Show personality insights"
                    >
                      <UserCheck class="h-3.5 w-3.5" />
                      <span>Personality</span>
                    </button>
                  </div>
                </div>
              </Show>

              {/* Content */}
              <Show when={sidebarOpen()}>
                {/* Dashboard View */}
                <Show when={sidebarView() === "dashboard"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    <div class="flex-1 overflow-hidden h-full">
                      <MemoriesDashboardContent
                        currentView={dashboardView()}
                        setCurrentView={setDashboardView}
                        context="sidebar"
                      />
                    </div>
                  </Suspense>
                </Show>

                {/* Network View - shows memory network graph */}
                <Show when={sidebarView() === "network"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    <Show
                      when={currentRootMemory() && rootNodeConfig()}
                      fallback={
                        <Show
                          when={defaultGraphReady()}
                          fallback={
                            <div class="widescreen-sidebar-loading">
                              <LoadingSpinner size={50} inline={true} />
                              <div class="text-muted-foreground mt-4">
                                Loading memory network...
                              </div>
                            </div>
                          }
                        >
                          <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                            <div class="flex-1 relative overflow-hidden">
                              <MemoriesNetworkGraph
                                memories={defaultGraphMemories()}
                                rootNodeConfig={defaultRootNodeConfig()}
                                pairDetails={defaultGraphPairDetails()}
                                context="widescreen"
                                defaultShowLegend={false}
                                defaultShowNeuralActivity={false}
                                onRootNodeClick={() => {
                                  setSidebarView("dashboard")
                                  setDashboardView({ type: "subjects" })
                                }}
                              />
                            </div>
                          </div>
                        </Show>
                      }
                    >
                      <Show
                        when={isReady()}
                        fallback={
                          <div class="widescreen-sidebar-loading">
                            <LoadingSpinner size={50} inline={true} />
                            <div class="text-muted-foreground mt-4">
                              Loading memory network...
                            </div>
                          </div>
                        }
                      >
                        <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                          <div class="flex-1 relative overflow-hidden">
                            <MemoriesNetworkGraph
                              memories={memories() || []}
                              rootNodeConfig={rootNodeConfig()!}
                              pairDetails={pairDetails()}
                              context="widescreen"
                              defaultShowLegend={false}
                              defaultShowNeuralActivity={false}
                            />
                          </div>
                        </div>
                      </Show>
                    </Show>
                  </Suspense>
                </Show>

                {/* Thoughts View - thought train designer */}
                <Show when={sidebarView() === "thoughts"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    <ThoughtTrainWorkspace />
                  </Suspense>
                </Show>

                {/* Personality View */}
                <Show when={sidebarView() === "personality"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    <PersonalitySidebarContent />
                  </Suspense>
                </Show>
              </Show>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
