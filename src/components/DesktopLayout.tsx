import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  List,
  MessageSquare,
  Network,
  UserCheck,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  JSX,
  on,
  onCleanup,
  Show,
  Suspense,
  untrack,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { ComprehensivePairDetails } from "@/api/kg"
import {
  ExternalMemory,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import MemoryCard from "@/components/MemoryCard"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import SubjectsManagementView from "@/components/modals/MemoriesDashboard/SubjectsManagementView"
import PersonalitySidebarContent from "@/components/PersonalitySidebarContent"
import SettingsSidebarContent from "@/components/SettingsSidebarContent"
import { useTheme } from "@/components/theme-provider"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth } from "@/hooks/useAuth"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { clearActiveSubject, getActiveSubject } from "@/hooks/useSubjectViewer"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getMemoryText } from "@/lib/memory-utils"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import { Subject } from "@/types/common"
import "./WidescreenLayout.css"
import "@/components/modals/MemoryNetwork.css"

interface DesktopLayoutProps {
  topBar: JSX.Element
  chatFeed: JSX.Element // Now includes SendMessage inside (sticky at bottom of scroll)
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
    fetchMemories,
    sidebarOpen,
    setSidebarOpen,
    setCurrentRootMemory,
  } = createMemoryNetwork()
  const { messages } = useConversationHistory()
  const { effectiveTheme } = useTheme()
  const modal = useModal()

  // Non-reactive refs for tracking state that shouldn't trigger re-renders:
  // - lastAutoLoadedMessageIdRef: prevents re-loading the same message
  // - userSelectedMemoryRef: tracks manual memory selection to prevent auto-load override
  let lastAutoLoadedMessageIdRef: string | null = null
  let userSelectedMemoryRef: Memory | null = null

  // SIDEBAR STATE DOCUMENTATION
  // sidebarOpen is controlled from multiple sources with these priorities:
  // 1. User actions (TopBar brain click, collapse button) - highest priority, toggle
  // 2. showMemoryNetwork() - opens sidebar, never closes
  // 3. Resize handler - closes if dragged below minWidth
  // 4. Modal interception - redirects modal to sidebar (toggle)
  // All sources use the same setSidebarOpen from useMemoryNetwork context.
  // This is intentional - no coordination needed as each source has clear semantics.

  // Right sidebar state (Memory Network)
  const [sidebarWidth, setSidebarWidth] = createSignal(600)
  const [isResizing, setIsResizing] = createSignal(false)
  // Note: sidebarOpen/setSidebarOpen comes from useMemoryNetwork context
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

  // Track which view to show in the sidebar: subjects list, graph view, chats, or personality
  type SidebarView = "subjects" | "graph" | "chats" | "personality"
  const [sidebarView, setSidebarView] = createSignal<SidebarView>("subjects")

  // Card slider state for Chats view
  const [currentCardIndex, setCurrentCardIndex] = createSignal(0)

  // Combined memories for card slider (root memory + related memories)
  const allMemoriesForSlider = createMemo(() => {
    const result: Array<{
      memory: Memory
      type: "root" | "related"
      rank: number
    }> = []

    const root = currentRootMemory()
    if (root) {
      result.push({ memory: root, type: "root", rank: 0 })
    }

    memories().forEach((memory, index) => {
      result.push({ memory, type: "related", rank: index + 1 })
    })

    return result
  })

  // Reset card index when root memory changes
  createEffect(
    on(currentRootMemory, () => {
      setCurrentCardIndex(0)
    })
  )

  // Auth for API calls
  const { user } = useAuth()

  // Graph view state - use subject graph hook with full Memory objects
  // This hook is only called in DesktopLayout, not on mobile
  const subjectGraphResult = useSubjectGraph(7)

  // Use full Memory objects directly from the response
  // IMPORTANT: Guard .data access with .isLoading check to prevent Suspense from
  // blocking the entire layout. Without this guard, accessing .data while loading
  // triggers suspension of DesktopLayout, which blocks ChatFeed from rendering.
  const graphMemories = createMemo((): Memory[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []
    return data.memories
  })

  // Use pair details directly from the response (already has timestampFormatted)
  // Same guard pattern to prevent suspension
  const graphPairDetails = createMemo(
    (): Record<string, ComprehensivePairDetails> => {
      if (subjectGraphResult.isLoading) return {}
      const data = subjectGraphResult.data
      if (!data) return {}
      return data.details
    }
  )

  const graphExternalMemories = createMemo((): ExternalMemory[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []
    return data.externalMemories ?? []
  })

  // Search state for manual searches in graph view
  type GraphSearchState = {
    isSearching: boolean
    searchTerm: string | null
    memories: Memory[]
    pairDetails: Record<string, ComprehensivePairDetails>
    externalMemories: ExternalMemory[]
    error: string | null
  }

  const [graphSearchState, setGraphSearchState] = createStore<GraphSearchState>(
    {
      isSearching: false,
      searchTerm: null,
      memories: [],
      pairDetails: {},
      externalMemories: [],
      error: null,
    }
  )

  // Derive graph network state from hooks and search state
  const graphNetworkState = createMemo(() => {
    // If we have active search results, show those
    if (graphSearchState.searchTerm !== null) {
      return {
        memories: graphSearchState.memories,
        loading: graphSearchState.isSearching,
        error: graphSearchState.error,
        searchTerm: graphSearchState.searchTerm,
        isInitialLoad: false,
        pairDetails: graphSearchState.pairDetails,
        externalMemories: graphSearchState.externalMemories,
      }
    }

    // Otherwise show lightweight graph data (single API call, no waterfall!)
    // IMPORTANT: Avoid accessing .data without .isLoading guard to prevent suspension.
    // Use graphMemories().length as proxy since graphMemories() is already guarded.
    return {
      memories: graphMemories(),
      loading: subjectGraphResult.isLoading,
      error: subjectGraphResult.error,
      searchTerm: "Top Memory Subjects",
      isInitialLoad:
        subjectGraphResult.isLoading && graphMemories().length === 0,
      pairDetails: graphPairDetails(),
      externalMemories: graphExternalMemories(),
    }
  })

  // Handle search in graph view - single combined API call
  const handleGraphSearch = async (term: string) => {
    if (!user()?.uid) {
      toast.error("User not authenticated")
      return
    }

    try {
      setGraphSearchState({
        isSearching: true,
        searchTerm: term,
        error: null,
      })

      // Single combined API call - no waterfall
      const result = await searchMemoriesWithDetails([term])

      setGraphSearchState({
        isSearching: false,
        searchTerm: term,
        memories: result.memories ?? [],
        pairDetails: result.details ?? {},
        externalMemories: result.externalMemories ?? [],
        error: null,
      })
    } catch (error) {
      console.error("Graph search error:", error)
      setGraphSearchState({
        isSearching: false,
        error: error instanceof Error ? error.message : "Search failed",
      })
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
      externalMemories: [],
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

  // Listen for memories modal opening in widescreen mode (from top nav brain icon
  // or subject link clicks). Redirects modal opens to the sidebar instead.
  // Uses reactive tracking instead of polling for efficiency.
  createEffect(() => {
    // Track modal state reactively - getModalState returns reactive accessor
    const modalState = modal.getModalState(ModalId.memories)

    if (modalState) {
      // Modal is open - intercept and redirect to sidebar
      // Use untrack to prevent infinite loop when closing modal
      untrack(() => {
        // Close the modal since we're handling it in sidebar
        modal.createCloseHandler(ModalId.memories)()

        // Check if a subject link was clicked (activeSubject set by SubjectLinkHandler)
        const activeSubject = getActiveSubject()
        if (activeSubject) {
          // Clear the active subject so it's not consumed again
          clearActiveSubject()
          // Open sidebar in graph view and search for the subject
          withScrollPreservation(() => {
            setSidebarView("graph")
            setSidebarOpen(true)
          })
          handleGraphSearch(activeSubject.name)
          return
        }

        // If we have a root memory selected (from clicking "Show memory graph" on a message),
        // the memory network effect will handle switching to graph view - don't interfere
        if (currentRootMemory()) {
          return
        }

        // Use scroll preservation to prevent ChatFeed from jumping
        withScrollPreservation(() => {
          // Toggle behavior: if subjects is already showing and sidebar is open, collapse it
          if (sidebarView() === "subjects" && sidebarOpen()) {
            setSidebarOpen(false)
          } else {
            // Otherwise, show subjects and expand sidebar
            setSidebarView("subjects")
            setSidebarOpen(true)
          }
        })
      })
    }
  })

  // Auto-load latest message's memory network
  // Only load when we have a complete message with output (assistant response)
  // Only auto-load when in "chats" view
  createEffect(() => {
    if (sidebarView() !== "chats") return

    const latestMessage = getLatestMessage()
    if (!latestMessage || !latestMessage.id) {
      // No messages yet, clear current root memory if it wasn't manually selected
      if (currentRootMemory() && !userSelectedMemoryRef) {
        setCurrentRootMemory(null)
      }
      return
    }

    // Don't load if this is an optimistic message without complete output yet
    const hasCompleteOutput =
      latestMessage.output && latestMessage.output.length > 0
    if (latestMessage.id.startsWith("optimistic-") && !hasCompleteOutput) {
      if (currentRootMemory()?.id === latestMessage.id) {
        setCurrentRootMemory(null)
      }
      return
    }

    // Check if user manually selected a different memory
    const currentMem = currentRootMemory()
    const isManualSelection =
      currentMem &&
      currentMem.id !== latestMessage.id &&
      currentMem.id !== lastAutoLoadedMessageIdRef

    if (isManualSelection) {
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

    // Auto-load latest message
    const shouldLoad =
      !currentMem ||
      currentMem.id !== latestMessage.id ||
      (currentMem.id === latestMessage.id &&
        memories().length === 0 &&
        !loading())

    if (shouldLoad && latestMessage.id !== lastAutoLoadedMessageIdRef) {
      lastAutoLoadedMessageIdRef = latestMessage.id
      setCurrentRootMemory(latestMessage)
      fetchMemories(latestMessage).catch((error) => {
        console.error("Error fetching memories for widescreen:", error)
      })
    }
  })

  // Derive isReady from current state
  const isReady = () =>
    currentRootMemory() && !loading() && memories().length > 0

  // Switch to graph view when sidebar opens from showMemoryNetwork button
  // Uses on() to get previous value and detect false→true transition
  createEffect(
    on(sidebarOpen, (isOpen, wasOpen) => {
      // When sidebar transitions from closed to open and we have a root memory,
      // this was triggered by showMemoryNetwork button - switch to graph view
      if (isOpen && !wasOpen && currentRootMemory()) {
        setSidebarView("graph")
        userSelectedMemoryRef = currentRootMemory()
      }
    })
  )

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

    const minWidth = 350
    const maxWidth = Math.min(800, containerRect.width * 0.5)

    // Clamp to [minWidth, maxWidth] — never collapse from resizing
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

  // Add/remove document-level listeners when resizing starts/stops.
  // Uses onCleanup (NOT return value -- SolidJS effects don't use returns for cleanup).
  createEffect(() => {
    if (isResizing()) {
      document.addEventListener("mousemove", handleResize)
      document.addEventListener("mouseup", handleResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"

      onCleanup(cleanupResize)
    }
  })

  // Safety net: if DesktopLayout unmounts mid-resize, clean up document styles
  onCleanup(cleanupResize)

  // Toggle collapse with scroll position preservation (right sidebar)
  const toggleCollapse = () => {
    withScrollPreservation(() => {
      setSidebarOpen((prev) => !prev)
    })
  }

  // Toggle collapse for left sidebar with scroll preservation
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

    // Clamp to [minWidth, maxWidth] — never collapse from resizing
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

  // Add/remove document-level listeners for left sidebar resizing
  createEffect(() => {
    if (isResizingLeft()) {
      document.addEventListener("mousemove", handleLeftResize)
      document.addEventListener("mouseup", handleLeftResizeEnd)
      document.body.style.cursor = "col-resize"
      document.body.style.userSelect = "none"

      onCleanup(cleanupLeftResize)
    }
  })

  // Safety net: if DesktopLayout unmounts mid-resize, clean up left sidebar styles
  onCleanup(cleanupLeftResize)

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

      {/* Main content area - fullscreen */}
      <div class="widescreen-main flex-1 min-w-0">
        <div class="widescreen-chat-container">
          {/* Left Sidebar - Settings */}
          <aside
            ref={leftSidebarRef}
            aria-label="Settings"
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

          {/* Left Resize Handle with collapse button */}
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
              {/* Collapse button centered in resize handle */}
              <button
                class="widescreen-resize-handle-collapse"
                onClick={(e) => {
                  e.stopPropagation()
                  triggerHaptic(HapticPattern.Light)
                  toggleLeftCollapse()
                }}
                aria-label="Collapse settings sidebar"
              >
                <ChevronLeft class="h-4 w-4" />
              </button>
            </div>
          </Show>

          <main id="main-content" class="widescreen-chat-content">
            {props.topBar}
            {props.chatFeed}
            {/* SendMessage is now inside ChatFeed as sticky element (ChatGPT architecture) */}
          </main>

          {/* Memory Network Sidebar - Attached to chat feed */}
          {/* Resize Handle with centered collapse button */}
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
              {/* Header with 3-way view toggle */}
              <Show when={sidebarOpen()}>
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
                        // Only clear root memory if switching TO graph from another view
                        // Preserve memory context if already in graph view
                        const wasInGraph = sidebarView() === "graph"
                        setSidebarView("graph")
                        if (!wasInGraph) {
                          setCurrentRootMemory(null)
                          userSelectedMemoryRef = null
                        }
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

              {/* Content based on selected view */}
              <Show when={sidebarOpen()}>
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

                {/* Graph View - shows message memory network if selected, otherwise top subjects */}
                <Show when={sidebarView() === "graph"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    {/* Message-specific memory network (when root memory is selected) */}
                    <Show
                      when={currentRootMemory()}
                      fallback={
                        /* Top subjects graph (default when no message selected) */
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
                                externalMemories={
                                  graphNetworkState().externalMemories
                                }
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
                      }
                    >
                      {/* Message memory network */}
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

                {/* Chats View - Shows memory cards for current message */}
                <Show when={sidebarView() === "chats"}>
                  <Suspense
                    fallback={
                      <div class="widescreen-sidebar-loading">
                        <LoadingSpinner size={50} inline={true} />
                      </div>
                    }
                  >
                    <Show
                      when={currentRootMemory()}
                      fallback={
                        <div class="widescreen-sidebar-loading">
                          <div class="text-muted-foreground text-center">
                            <MessageSquare class="h-12 w-12 mx-auto mb-4 opacity-50" />
                            <p>Waiting for messages...</p>
                            <p class="text-sm mt-2">
                              Click on a message's memory icon to view its
                              memories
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
                                ? "Loading memories..."
                                : "Preparing memories..."}
                            </div>
                          </div>
                        }
                      >
                        <div class="flex flex-col h-full overflow-hidden bg-background">
                          {/* Card Slider Content */}
                          <div class="flex-1 p-4 overflow-hidden">
                            <Show
                              when={allMemoriesForSlider().length > 0}
                              fallback={
                                <div class="text-center text-muted-foreground py-8">
                                  <Brain class="h-8 w-8 mx-auto mb-2 opacity-50" />
                                  <p class="text-sm">No memories found</p>
                                </div>
                              }
                            >
                              <div class="w-full h-full">
                                <Show
                                  when={
                                    allMemoriesForSlider()[currentCardIndex()]
                                  }
                                >
                                  {(item) => (
                                    <MemoryCard
                                      memory={item().memory}
                                      details={pairDetails()[item().memory.id]}
                                      memoryType={
                                        item().type === "root"
                                          ? {
                                              icon: "💬",
                                              type: "Current Message",
                                            }
                                          : {
                                              icon: "🧠",
                                              type: "Related Memory",
                                            }
                                      }
                                      rankDisplay={
                                        item().type === "root"
                                          ? "Current"
                                          : `#${item().rank}`
                                      }
                                      showRank={true}
                                      onShowChatMessage={(memory) => {
                                        setPendingMemory(memory)
                                      }}
                                      variant="card"
                                      class="h-full"
                                    />
                                  )}
                                </Show>
                              </div>
                            </Show>
                          </div>

                          {/* Navigation Controls */}
                          <Show when={allMemoriesForSlider().length > 1}>
                            <div class="p-3 border-t border-border flex-shrink-0">
                              {/* Slider */}
                              <div class="px-2 mb-2">
                                <SliderPrimitive
                                  value={[currentCardIndex()]}
                                  minValue={0}
                                  maxValue={Math.max(
                                    0,
                                    allMemoriesForSlider().length - 1
                                  )}
                                  step={1}
                                  onChange={(value) =>
                                    setCurrentCardIndex(value[0])
                                  }
                                  class="relative flex w-full touch-none items-center select-none"
                                  aria-label="Navigate memory cards"
                                >
                                  <SliderPrimitive.Track class="bg-muted relative grow overflow-hidden rounded-full h-2 w-full">
                                    <SliderPrimitive.Fill class="bg-primary absolute h-full" />
                                  </SliderPrimitive.Track>
                                  <SliderPrimitive.Thumb class="border-primary bg-background ring-ring/50 block size-5 shrink-0 rounded-full border-2 shadow-md transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden" />
                                </SliderPrimitive>
                              </div>

                              {/* Card Counter */}
                              <div class="text-center mb-2">
                                <div class="text-xs text-muted-foreground">
                                  {currentCardIndex() + 1} of{" "}
                                  {allMemoriesForSlider().length}
                                </div>
                              </div>

                              {/* Navigation Buttons */}
                              <div class="flex items-center justify-between gap-2">
                                <button
                                  onClick={() => {
                                    triggerHaptic(HapticPattern.Light)
                                    setCurrentCardIndex(
                                      Math.max(0, currentCardIndex() - 1)
                                    )
                                  }}
                                  disabled={currentCardIndex() === 0}
                                  class="flex items-center gap-1 px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm"
                                >
                                  <ChevronLeft class="h-4 w-4" />
                                  Previous
                                </button>

                                <button
                                  onClick={() => {
                                    triggerHaptic(HapticPattern.Light)
                                    setCurrentCardIndex(
                                      Math.min(
                                        allMemoriesForSlider().length - 1,
                                        currentCardIndex() + 1
                                      )
                                    )
                                  }}
                                  disabled={
                                    currentCardIndex() ===
                                    allMemoriesForSlider().length - 1
                                  }
                                  class="flex items-center gap-1 px-3 py-1.5 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors text-sm"
                                >
                                  Next
                                  <ChevronRight class="h-4 w-4" />
                                </button>
                              </div>
                            </div>
                          </Show>
                        </div>
                      </Show>
                    </Show>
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
