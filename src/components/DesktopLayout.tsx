import {
  Brain,
  ChevronRight,
  GripVertical,
  MessageSquare,
  Network,
  UserCheck,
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
import PersonalitySidebarContent from "@/components/PersonalitySidebarContent"
import { SidebarErrorBoundary } from "@/components/SidebarErrorBoundary"
import { ThreadDrawer } from "@/components/threads/ThreadDrawer"
import { useTheme } from "@/components/theme-provider"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import Spinner from "@/components/ui/Spinner"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import {
  requestedDashboardView,
  requestedSidebarTab,
  setRequestedDashboardView,
  setRequestedSidebarTab,
} from "@/hooks/useHomeScreen"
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
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let sidebarRef!: HTMLElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let resizeHandleRef!: HTMLDivElement

  // Left menu drawer (same overlay as mobile)
  const { mobileDrawerOpen, setMobileDrawerOpen } = useSettingsSidebar()

  // Sidebar view: dashboard (home/search/subject-profile), graph, personality
  type SidebarView = "dashboard" | "graph" | "personality"
  const [sidebarView, setSidebarView] = createSignal<SidebarView>("dashboard")

  // Desktop personality handler: opens right sidebar tab instead of modal
  const handleDesktopPersonality = () => {
    track("personality_dashboard", { action: "view", entry: "drawer" })
    setSidebarView("personality")
    setSidebarOpen(true)
    setMobileDrawerOpen(false)
  }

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
          const reqTab = requestedSidebarTab()
          if (reqTab) {
            setRequestedSidebarTab(null)
          }
          withScrollPreservation(() => {
            if (reqTab === "graph") {
              // Open the graph tab for this subject
              setSidebarView("graph")
            } else {
              // Open sidebar in dashboard view and navigate to subject profile
              setSidebarView("dashboard")
              setDashboardView({
                type: "subject-profile",
                subject: {
                  id: activeSubject.id ?? "",
                  subjectText: activeSubject.name,
                  description: activeSubject.description ?? "",
                  pairCount: 0,
                },
              })
            }
            setSidebarOpen(true)
          })
          return
        }

        // If we have a root memory (from "Show memory graph" on a message),
        // the memory network effect will handle switching to graph view
        if (currentRootMemory()) {
          return
        }

        // Check for a requested dashboard view (from WelcomeDashboard stat cards / QuickSearch)
        const reqView = requestedDashboardView()
        if (reqView) {
          setRequestedDashboardView(null)
          withScrollPreservation(() => {
            setSidebarView("dashboard")
            if (typeof reqView === "string") {
              setDashboardView({ type: reqView } as DashboardView)
            } else {
              setDashboardView(reqView as DashboardView)
            }
            setSidebarOpen(true)
          })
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

  // Switch to graph view when sidebar opens from showMemoryNetwork button
  createEffect(
    on(sidebarOpen, (isOpen, wasOpen) => {
      if (isOpen && !wasOpen && currentRootMemory()) {
        setSidebarView("graph")
      }
    })
  )

  // Also switch to graph view when a root memory is set while sidebar is already open
  createEffect(
    on(currentRootMemory, (memory) => {
      if (memory && sidebarOpen()) {
        setSidebarView("graph")
      }
    })
  )

  // Derive isReady for graph view (specific memory selected)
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
  const defaultRootNodeConfig = () => ({
    id: "top-memories-root",
    label: "Top Subjects",
    title: "Top Subjects",
    isQueryNode: false,
    color: "#8B5CF6",
  })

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
    const maxWidth = Math.min(1200, containerRect.width * 0.65)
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

  // Root node config for graph view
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
          {/* Left menu drawer — same overlay as mobile */}
          <ThreadDrawer
            open={mobileDrawerOpen()}
            onClose={() => setMobileDrawerOpen(false)}
            onPersonality={handleDesktopPersonality}
          />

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
              !sidebarOpen() && "widescreen-sidebar-collapsed",
              isResizing() && "no-transition"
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
              {/* Header with 3-tab toggle */}
              <Show when={sidebarOpen()}>
                <div class="widescreen-sidebar-header">
                  <div class="widescreen-sidebar-toggle-group">
                    <button
                      class={cn(
                        "widescreen-sidebar-toggle-button",
                        sidebarView() === "dashboard" &&
                          !["graph", "top-graph", "subject-graph"].includes(
                            dashboardView().type
                          ) &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setSidebarView("dashboard")
                        setDashboardView({ type: "home" })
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
                        (sidebarView() === "graph" ||
                          (sidebarView() === "dashboard" &&
                            ["graph", "top-graph", "subject-graph"].includes(
                              dashboardView().type
                            ))) &&
                          "widescreen-sidebar-toggle-button-active"
                      )}
                      onClick={() => {
                        triggerHaptic(HapticPattern.Light)
                        setSidebarView("graph")
                      }}
                      aria-label="Show memory graph"
                    >
                      <Network class="h-3.5 w-3.5" />
                      <span>Graph</span>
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
                  <SidebarErrorBoundary context="memories_dashboard">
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
                  </SidebarErrorBoundary>
                </Show>

                {/* Graph View - shows memory network for a specific message */}
                <Show when={sidebarView() === "graph"}>
                  <SidebarErrorBoundary context="memory_graph">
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
                            when={!subjectGraphResult.isLoading}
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
                          when={!subjectGraphResult.isLoading}
                          fallback={
                            <div class="widescreen-sidebar-loading">
                              <LoadingSpinner size={50} inline={true} />
                              <div class="text-muted-foreground mt-4">
                                Loading memory network...
                              </div>
                            </div>
                          }
                        >
                          <Show
                            when={defaultGraphMemories().length > 0}
                            fallback={
                              <div class="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
                                <div class="flex items-center justify-center h-14 w-14 rounded-full bg-cyan-500/10">
                                  <Network class="h-7 w-7 text-cyan-500 opacity-70" />
                                </div>
                                <div>
                                  <p class="text-sm font-medium text-foreground">
                                    Your memory graph is empty
                                  </p>
                                  <p class="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                                    Start a conversation and Ditto will begin
                                    building your personal memory network.
                                  </p>
                                </div>
                                <button
                                  class="inline-flex items-center gap-2 mt-1 px-3 py-1.5 rounded-md border border-border bg-background text-sm hover:bg-muted transition-colors"
                                  onClick={() => setSidebarOpen(false)}
                                >
                                  <MessageSquare class="h-3.5 w-3.5" />
                                  Start a conversation
                                </button>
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
                              onBack={() => {
                                setCurrentRootMemory(null)
                                setSidebarView("dashboard")
                                setDashboardView({ type: "home" })
                              }}
                            />
                          </div>
                        </div>
                      </Show>
                    </Suspense>
                  </SidebarErrorBoundary>
                </Show>

                {/* Personality View */}
                <Show when={sidebarView() === "personality"}>
                  <SidebarErrorBoundary context="personality">
                    <Suspense
                      fallback={
                        <div class="widescreen-sidebar-loading">
                          <Spinner size="lg" />
                        </div>
                      }
                    >
                      <PersonalitySidebarContent />
                    </Suspense>
                  </SidebarErrorBoundary>
                </Show>
              </Show>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
