import {
  Brain,
  ChevronRight,
  GripVertical,
  List,
  MessageSquare,
  Network,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  JSX,
  Match,
  onCleanup,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import { toast } from "sonner-solid"
import { ComprehensivePairDetails, PairSubject } from "@/api/kg"
import { Memory, searchMemoriesWithDetails } from "@/api/memories"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import SubjectsManagementView from "@/components/modals/MemoriesDashboard/SubjectsManagementView"
import { useTheme } from "@/components/theme-provider"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useModal } from "@/hooks/useModal"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getMemoryText } from "@/lib/memory-utils"
import { cn } from "@/lib/utils"
import { Subject } from "@/types/common"
import "./WidescreenLayout.css"
import "@/components/modals/MemoryNetwork.css"

interface WidescreenLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element
  sendMessage: JSX.Element
}

export default function WidescreenLayout(props: WidescreenLayoutProps) {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const {
    memories,
    loading,
    currentRootMemory,
    fetchMemories,
    setLoading,
    setCurrentRootMemory,
  } = createMemoryNetwork()
  const { messages } = useConversationHistory()
  const { theme } = useTheme()
  const modal = useModal()
  let lastAutoLoadedMessageIdRef: string | null = null
  let userSelectedMemoryRef: Memory | null = null

  // Sidebar state
  const [sidebarWidth, setSidebarWidth] = createSignal(600)
  const [isCollapsed, setIsCollapsed] = createSignal(false)
  const [isResizing, setIsResizing] = createSignal(false)
  let sidebarRef!: HTMLElement
  let resizeHandleRef!: HTMLDivElement

  // Track which view to show in the sidebar: subjects list, graph view, or chats
  type SidebarView = "subjects" | "graph" | "chats"
  const [sidebarView, setSidebarView] = createSignal<SidebarView>("subjects")

  // Auth for API calls
  const { user } = useAuth()

  // Graph view state - use NEW lightweight subject graph hook (single API call, no waterfall)
  const subjectGraphResult = useSubjectGraph(7)

  // Convert lightweight graph data to Memory[] format for MemoriesNetworkGraph
  // This creates "fake" Memory objects with just id and title as the prompt
  const graphMemories = createMemo((): Memory[] => {
    const data = subjectGraphResult.data
    if (!data) return []

    return data.pairs.map((pair) => ({
      id: pair.id,
      input: [{ type: "text" as const, content: pair.title }],
      output: [], // No output for graph view (lazy load on click)
      timestamp: new Date(),
      children: [],
      score: 1,
      vector_distance: 0,
      depth: 1,
    }))
  })

  // Convert lightweight graph subjects to pairDetails format
  const graphPairDetails = createMemo(
    (): Record<string, ComprehensivePairDetails> => {
      const data = subjectGraphResult.data
      if (!data) return {}

      const details: Record<string, ComprehensivePairDetails> = {}

      // Build a map of subject ID to subject data
      const subjectMap = new Map(data.subjects.map((s) => [s.id, s]))

      // For each pair, create pairDetails with its linked subjects
      for (const pair of data.pairs) {
        const subjects: PairSubject[] = pair.subjectIds
          .map((subjectId) => {
            const subject = subjectMap.get(subjectId)
            if (!subject) return null
            return {
              id: subject.id,
              subjectText: subject.title,
              pairCount: subject.pairCount,
              isKeySubject: subject.pairCount >= 3, // Consider subjects with 3+ pairs as "key"
            }
          })
          .filter((s): s is PairSubject => s !== null)

        details[pair.id] = {
          id: pair.id,
          title: pair.title,
          description: "",
          timestamp: null,
          timestampFormatted: "",
          subjects,
        }
      }

      return details
    }
  )

  // Search state for manual searches in graph view
  const [graphSearchState, setGraphSearchState] = createSignal<{
    isSearching: boolean
    searchTerm: string | null
    memories: Memory[]
    pairDetails: Record<string, ComprehensivePairDetails>
    error: string | null
  }>({
    isSearching: false,
    searchTerm: null,
    memories: [],
    pairDetails: {},
    error: null,
  })

  // Derive graph network state from hooks and search state
  const graphNetworkState = createMemo(() => {
    const currentSearchState = graphSearchState()
    // If we have active search results, show those
    if (currentSearchState.searchTerm !== null) {
      return {
        memories: currentSearchState.memories,
        loading: currentSearchState.isSearching,
        error: currentSearchState.error,
        searchTerm: currentSearchState.searchTerm,
        isInitialLoad: false,
        pairDetails: currentSearchState.pairDetails,
      }
    }

    // Otherwise show lightweight graph data (single API call, no waterfall!)
    return {
      memories: graphMemories(),
      loading: subjectGraphResult.isLoading,
      error: subjectGraphResult.error,
      searchTerm: "Top Memory Subjects",
      isInitialLoad: subjectGraphResult.isLoading && !subjectGraphResult.data,
      pairDetails: graphPairDetails(),
    }
  })

  // Handle search in graph view - single combined API call
  const handleGraphSearch = async (term: string) => {
    if (!user()?.uid) {
      toast.error("User not authenticated")
      return
    }

    try {
      setGraphSearchState((prev) => ({
        ...prev,
        isSearching: true,
        searchTerm: term,
        error: null,
      }))

      // Single combined API call - no waterfall
      const result = await searchMemoriesWithDetails(user()!.uid, [term], {
        stripImages: false,
      })

      if (result.err) {
        throw new Error(result.err)
      }

      setGraphSearchState({
        isSearching: false,
        searchTerm: term,
        memories: result.ok?.memories ?? [],
        pairDetails: result.ok?.details ?? {},
        error: null,
      })
    } catch (error) {
      console.error("Graph search error:", error)
      setGraphSearchState((prev) => ({
        ...prev,
        isSearching: false,
        error: error instanceof Error ? error.message : "Search failed",
      }))
      toast.error("Search failed. Please try again.")
    }
  }

  // Reset graph to top subjects view
  const resetGraphToTopSubjects = () => {
    setGraphSearchState({
      isSearching: false,
      searchTerm: null,
      memories: [],
      pairDetails: {},
      error: null,
    })
  }

  // Graph root node config
  const graphRootNodeConfig = createMemo(() => ({
    id:
      graphNetworkState().searchTerm === "Top Memory Subjects"
        ? "top-subjects-node"
        : "search-query-node",
    label: graphNetworkState().searchTerm,
    title: `Your search: ${graphNetworkState().searchTerm}`,
    isQueryNode: true,
    color: "#7289da",
  }))

  // Handle subject click from subjects view - search for it in graph
  const handleSubjectClick = async (subject: Subject) => {
    setSidebarView("graph")
    await handleGraphSearch(subject.subjectText)
  }

  // Handle view pairs - same as subject click
  const handleViewPairs = async (subject: Subject) => {
    setSidebarView("graph")
    await handleGraphSearch(subject.subjectText)
  }

  // Calculate effective theme
  const effectiveTheme = () => {
    const currentTheme = theme()
    return currentTheme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : currentTheme
  }

  // Find the latest message with output (most recent assistant message)
  const getLatestMessage = (): Memory | null => {
    if (messages().length === 0) return null
    // Messages are in reverse chronological order, so find the first one with output
    return messages().find((msg) => msg.output && msg.output.length > 0) || null
  }

  // Get user prompt text from input parts
  const getUserPromptText = (memory: Memory): string => {
    const { prompt } = getMemoryText(memory)
    return prompt
  }

  // Track if user manually selected a memory (via clicking on a message)
  // This is handled by checking if currentRootMemory differs from latest message
  // We'll check this in the auto-load effect instead to avoid race conditions

  // Don't render memory network for optimistic messages - wait for complete response

  // Helper to preserve scroll position during layout changes
  // Saves scroll ratio before action, restores after layout settles
  const withScrollPreservation = (action: () => void) => {
    const scrollContainer = document.querySelector(
      ".messages-scroll-view"
    ) as HTMLElement | null
    let scrollRatio = 0
    if (scrollContainer) {
      const maxScroll =
        scrollContainer.scrollHeight - scrollContainer.clientHeight
      scrollRatio = maxScroll > 0 ? scrollContainer.scrollTop / maxScroll : 0
    }

    action()

    // Restore scroll position after layout settles
    // Use double RAF to ensure layout has fully recalculated after state change
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = document.querySelector(
          ".messages-scroll-view"
        ) as HTMLElement | null
        if (container) {
          const newMaxScroll = container.scrollHeight - container.clientHeight
          const targetScroll = scrollRatio * newMaxScroll
          container.scrollTop = targetScroll
        }
      })
    })
  }

  // Listen for memories modal opening in widescreen mode
  // Toggle sidebar: if dashboard is showing and expanded, collapse; otherwise expand and show dashboard
  // SolidJS: createEffect auto-tracks reactive dependencies
  // Track active interval outside the effect to ensure proper cleanup
  let modalCheckInterval: ReturnType<typeof setInterval> | null = null

  createEffect(() => {
    // Always read isWidescreen() at the top level to track it as a dependency
    const widescreen = isWidescreen()

    // Clear any existing interval first (important for proper cleanup on dependency change)
    if (modalCheckInterval !== null) {
      clearInterval(modalCheckInterval)
      modalCheckInterval = null
    }

    if (!widescreen) return

    const checkModalState = () => {
      // Double-check we're still in widescreen mode inside the interval callback
      // This prevents race conditions when transitioning from widescreen to non-widescreen
      if (!isWidescreen()) return

      const modalState = modal.getModalState("memories")
      if (modalState) {
        // Close the modal since we're handling it in sidebar
        modal.createCloseHandler("memories")()

        // Use scroll preservation to prevent ChatFeed from jumping to top
        withScrollPreservation(() => {
          // Toggle behavior: if subjects is already showing and sidebar is open, collapse it
          if (sidebarView() === "subjects" && !isCollapsed()) {
            setIsCollapsed(true)
          } else {
            // Otherwise, show subjects and expand sidebar
            setSidebarView("subjects")
            setIsCollapsed(false)
          }
        })
      }
    }

    // Check immediately
    checkModalState()

    // Set up interval to check modal state (since modal state changes aren't directly observable)
    modalCheckInterval = setInterval(checkModalState, 100)

    // Use onCleanup for proper SolidJS cleanup when effect re-runs or component unmounts
    onCleanup(() => {
      if (modalCheckInterval !== null) {
        clearInterval(modalCheckInterval)
        modalCheckInterval = null
      }
    })
  })

  // Auto-load latest message's memory network in widescreen mode
  // Only load when we have a complete message with output (assistant response)
  // Only auto-load when in "chats" view
  createEffect(() => {
    if (!isWidescreen() || sidebarView() !== "chats") return

    const latestMessage = getLatestMessage()
    if (!latestMessage || !latestMessage.id) {
      // No messages yet, clear current root memory if it wasn't manually selected
      if (currentRootMemory() && !userSelectedMemoryRef) {
        setCurrentRootMemory(null)
      }
      return
    }

    // Don't load if this is an optimistic message without complete output yet
    // Wait for the complete response - check if output exists and has content
    const hasCompleteOutput =
      latestMessage.output && latestMessage.output.length > 0
    if (latestMessage.id.startsWith("optimistic-") && !hasCompleteOutput) {
      // Clear current memory if it's the optimistic one without output
      if (currentRootMemory()?.id === latestMessage.id) {
        setCurrentRootMemory(null)
      }
      return
    }

    // Check if user manually selected a different memory (currentRootMemory differs from latest)
    const currentMem = currentRootMemory()
    const isManualSelection =
      currentMem &&
      currentMem.id !== latestMessage.id &&
      currentMem.id !== lastAutoLoadedMessageIdRef

    if (isManualSelection) {
      // User manually selected a memory, track it and don't auto-switch
      userSelectedMemoryRef = currentMem
      return
    }

    // Clear manual selection if we're back to the latest message
    if (
      currentMem &&
      currentMem.id === latestMessage.id &&
      userSelectedMemoryRef
    ) {
      userSelectedMemoryRef = null
    }

    // Auto-load latest message if:
    // 1. No current root memory is set, OR
    // 2. Current root memory is different from latest message (auto-update to latest), OR
    // 3. We have the same message but haven't loaded memories yet
    const shouldLoad =
      !currentMem ||
      currentMem.id !== latestMessage.id ||
      (currentMem.id === latestMessage.id &&
        memories().length === 0 &&
        !loading())

    if (shouldLoad && latestMessage.id !== lastAutoLoadedMessageIdRef) {
      lastAutoLoadedMessageIdRef = latestMessage.id
      setLoading(true)
      setCurrentRootMemory(latestMessage)
      fetchMemories(latestMessage).catch((error) => {
        console.error("Error fetching memories for widescreen:", error)
        setLoading(false)
      })
    }
  })

  // Derive isReady from current state instead of using effect
  const isReady = () =>
    isWidescreen() && currentRootMemory() && !loading() && memories().length > 0

  // Switch to chats view when a memory network is opened from a message while in subjects/graph view
  let previousRootMemoryRef: Memory | null = null
  createEffect(() => {
    if (!isWidescreen()) return

    const currentMem = currentRootMemory()
    // Only switch if:
    // 1. We have a currentRootMemory
    // 2. We're currently in subjects or graph view (not already in chats)
    // 3. The currentRootMemory is different from the previous one (new selection)
    if (
      currentMem &&
      sidebarView() !== "chats" &&
      currentMem.id !== previousRootMemoryRef?.id
    ) {
      // Use setTimeout to avoid calling setState synchronously within effect
      const timeoutId = setTimeout(() => {
        setSidebarView("chats")
        // Track that this was a manual selection
        userSelectedMemoryRef = currentMem
      }, 0)

      return () => clearTimeout(timeoutId)
    }

    // Update the previous ref
    previousRootMemoryRef = currentMem
  })

  // Resize handle handlers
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

    // Constrain between min and max widths
    const minWidth = 450
    const maxWidth = Math.min(800, containerRect.width * 0.5)

    if (newWidth >= minWidth && newWidth <= maxWidth) {
      setSidebarWidth(newWidth)
    } else if (newWidth < minWidth) {
      // Auto-collapse if dragged too small
      setIsCollapsed(true)
      setIsResizing(false)
    }
  }

  const handleResizeEnd = () => {
    setIsResizing(false)
  }

  createEffect(() => {
    if (isResizing()) {
      document.addEventListener("mousemove", handleResize)
      document.addEventListener("mouseup", handleResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"

      return () => {
        document.removeEventListener("mousemove", handleResize)
        document.removeEventListener("mouseup", handleResizeEnd)
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
      }
    }
  })

  // Toggle collapse with scroll position preservation
  const toggleCollapse = () => {
    withScrollPreservation(() => {
      setIsCollapsed((prev) => !prev)
    })
  }

  // Prepare root node config for memory network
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
          cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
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
          cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
        }
        return `Central Memory: ${cleanPrompt}`
      })(),
      isQueryNode: false,
      originalMemory: currentMem,
      color: "#FF5733",
    }
  }

  return (
    <Show
      when={isWidescreen()}
      fallback={
        // Standard mobile/tablet layout - simple flex column
        // TopBar has fixed height (no more audio controls in it to cause layout shift)
        // Audio controls now render via AudioControlsOverlay portal
        <>
          <div class="app fixed inset-0 touch-pan-y flex flex-col">
            {/* TopBar - fixed height, no longer expands */}
            <div class="flex-shrink-0">{props.topBar}</div>
            {/* ChatFeed fills remaining space with its own scroll */}
            {/* overflow-hidden is CRITICAL to constrain child height for scrolling */}
            <main class="flex-1 min-h-0 overflow-hidden">{props.chatFeed}</main>
            {/* SendMessage at bottom */}
            <footer class="flex-shrink-0">{props.sendMessage}</footer>
          </div>
        </>
      }
    >
      {/* Widescreen layout with memory network sidebar attached to chat */}
      <div class="widescreen-layout fixed inset-0 flex h-svh overflow-hidden">
        {/* Background gradient */}
        <div class="widescreen-background absolute inset-0" />

        {/* Main content area - fullscreen */}
        <div class="widescreen-main flex-1 min-w-0">
          <div class="widescreen-chat-container">
            <main class="widescreen-chat-content">
              {props.topBar}
              {props.chatFeed}
              <footer>{props.sendMessage}</footer>
            </main>

            {/* Memory Network Sidebar - Attached to chat feed */}
            {/* Resize Handle with centered collapse button */}
            <Show when={!isCollapsed()}>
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
                {/* Collapse button centered in resize handle */}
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

            {/* Sidebar */}
            <aside
              ref={sidebarRef}
              aria-label="Memory network"
              class={cn(
                "widescreen-sidebar",
                isCollapsed() && "widescreen-sidebar-collapsed"
              )}
              style={{
                width: isCollapsed() ? "0px" : `${sidebarWidth()}px`,
                "min-width": isCollapsed() ? "0px" : `${sidebarWidth()}px`,
              }}
            >
              <div
                class="widescreen-sidebar-content"
                data-theme={effectiveTheme()}
              >
                {/* Header with 3-way view toggle */}
                <Show when={!isCollapsed()}>
                  <div class="widescreen-sidebar-header">
                    <div class="widescreen-sidebar-toggle-group">
                      <button
                        class={cn(
                          "widescreen-sidebar-toggle-button",
                          sidebarView() === "subjects" &&
                            "widescreen-sidebar-toggle-button-active"
                        )}
                        onClick={() => {
                          triggerHaptic(HapticPattern.Light)
                          setSidebarView("subjects")
                          setCurrentRootMemory(null)
                          userSelectedMemoryRef = null
                        }}
                        aria-label="Show subjects list"
                      >
                        <List class="h-3.5 w-3.5" />
                        <span>Subjects</span>
                      </button>
                      <button
                        class={cn(
                          "widescreen-sidebar-toggle-button",
                          sidebarView() === "graph" &&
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
                          sidebarView() === "chats" &&
                            "widescreen-sidebar-toggle-button-active"
                        )}
                        onClick={() => {
                          triggerHaptic(HapticPattern.Light)
                          setSidebarView("chats")
                          // Auto-load latest message when switching to chats view
                          const latestMessage = getLatestMessage()
                          if (latestMessage) {
                            lastAutoLoadedMessageIdRef = null
                          }
                        }}
                        aria-label="Show chat memories"
                      >
                        <MessageSquare class="h-3.5 w-3.5" />
                        <span>Chats</span>
                      </button>
                    </div>
                  </div>
                </Show>

                {/* Content based on selected view */}
                <Show when={!isCollapsed()}>
                  {/* Subjects View */}
                  <Show when={sidebarView() === "subjects"}>
                    <Suspense
                      fallback={
                        <div class="widescreen-sidebar-loading">
                          <LoadingSpinner size={50} inline={true} />
                        </div>
                      }
                    >
                      <div class="flex-1 overflow-hidden">
                        <SubjectsManagementView
                          onSubjectClick={handleSubjectClick}
                          onOpenGraph={() => setSidebarView("graph")}
                          onViewPairs={handleViewPairs}
                        />
                      </div>
                    </Suspense>
                  </Show>

                  {/* Graph View */}
                  <Show when={sidebarView() === "graph"}>
                    <Suspense
                      fallback={
                        <div class="widescreen-sidebar-loading">
                          <LoadingSpinner size={50} inline={true} />
                        </div>
                      }
                    >
                      <Show
                        when={
                          !graphNetworkState().isInitialLoad &&
                          graphNetworkState().memories.length > 0
                        }
                        fallback={
                          <div class="widescreen-sidebar-loading">
                            <Show
                              when={graphNetworkState().loading}
                              fallback={
                                <div class="text-muted-foreground text-center">
                                  <Brain class="h-12 w-12 mx-auto mb-4 opacity-50" />
                                  <p>No memories found</p>
                                </div>
                              }
                            >
                              <LoadingSpinner size={50} inline={true} />
                              <div class="text-muted-foreground mt-4">
                                Loading memory network...
                              </div>
                            </Show>
                          </div>
                        }
                      >
                        <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                          <div class="flex-1 relative overflow-hidden">
                            <MemoriesNetworkGraph
                              memories={graphNetworkState().memories}
                              rootNodeConfig={graphRootNodeConfig()}
                              pairDetails={graphNetworkState().pairDetails}
                              context="widescreen"
                              onSearch={handleGraphSearch}
                              onReset={resetGraphToTopSubjects}
                              searchLoading={graphNetworkState().loading}
                              defaultShowLegend={false}
                              defaultShowNeuralActivity={false}
                            />
                          </div>
                        </div>
                      </Show>
                    </Suspense>
                  </Show>

                  {/* Chats View */}
                  <Show when={sidebarView() === "chats"}>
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
                          <div class="widescreen-sidebar-loading">
                            <div class="text-muted-foreground text-center">
                              <MessageSquare class="h-12 w-12 mx-auto mb-4 opacity-50" />
                              <p>Waiting for messages...</p>
                              <p class="text-sm mt-2">
                                Click on a message's memory icon to view its
                                network
                              </p>
                            </div>
                          </div>
                        }
                      >
                        <Show
                          when={isReady()}
                          fallback={
                            <div class="widescreen-sidebar-loading">
                              <LoadingSpinner size={50} inline={true} />
                              <div class="text-muted-foreground mt-4">
                                {loading() || !currentRootMemory()
                                  ? "Loading memory network..."
                                  : "Preparing memory network..."}
                              </div>
                            </div>
                          }
                        >
                          <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                            <div class="flex-1 relative overflow-hidden">
                              <MemoriesNetworkGraph
                                memories={memories() || []}
                                rootNodeConfig={rootNodeConfig()!}
                                context="widescreen"
                                viewMode="cards"
                                onSearch={undefined}
                                onReset={undefined}
                                searchLoading={false}
                                defaultShowLegend={false}
                                defaultShowNeuralActivity={false}
                              />
                            </div>
                          </div>
                        </Show>
                      </Show>
                    </Suspense>
                  </Show>
                </Show>
              </div>
            </aside>
          </div>
        </div>
      </div>
    </Show>
  )
}
