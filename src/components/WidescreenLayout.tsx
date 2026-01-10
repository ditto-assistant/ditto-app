import {
  Brain,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  MessageSquare,
} from "lucide-solid"
import { createEffect, createSignal, JSX, Show } from "solid-js"
import { Memory } from "@/api/memories"
import MemoriesDashboardContent from "@/components/modals/MemoriesDashboard/MemoriesDashboardContent"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import { useTheme } from "@/components/theme-provider"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useModal } from "@/hooks/useModal"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"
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

  // Track whether to show dashboard or individual message network
  const [showDashboard, setShowDashboard] = createSignal(true)

  // Dashboard layout mode for MemoriesDashboardContent
  const [dashboardLayoutMode, setDashboardLayoutMode] = createSignal<
    "compact" | "fullscreen"
  >("compact")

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

  // Get user prompt text from input parts or prompt field
  const getUserPromptText = (
    memory:
      | Memory
      | {
          input?: Array<{ type: string; content?: string; text?: string }>
          prompt?: string
        }
  ): string => {
    // First try prompt field (legacy)
    if (memory.prompt) return memory.prompt

    // Then try to extract from input parts (v2)
    if (memory.input && memory.input.length > 0) {
      const textPart = memory.input.find((part) => part.type === "text")
      if (textPart) {
        return (
          (textPart as { content?: string; text?: string }).content ||
          (textPart as { content?: string; text?: string }).text ||
          ""
        )
      }
    }

    return ""
  }

  // Track if user manually selected a memory (via clicking on a message)
  // This is handled by checking if currentRootMemory differs from latest message
  // We'll check this in the auto-load effect instead to avoid race conditions

  // Don't render memory network for optimistic messages - wait for complete response

  // Listen for memories modal opening in widescreen mode
  // Toggle sidebar: if dashboard is showing and expanded, collapse; otherwise expand and show dashboard
  // SolidJS: createEffect auto-tracks reactive dependencies
  createEffect(() => {
    if (!isWidescreen()) return

    const checkModalState = () => {
      const modalState = modal.getModalState("memories")
      if (modalState) {
        // Close the modal since we're handling it in sidebar
        modal.createCloseHandler("memories")()

        // Toggle behavior: if dashboard is already showing and sidebar is open, collapse it
        if (showDashboard() && !isCollapsed()) {
          setIsCollapsed(true)
        } else {
          // Otherwise, show dashboard and expand sidebar
          setShowDashboard(true)
          setIsCollapsed(false)
        }
      }
    }

    // Check immediately
    checkModalState()

    // Set up interval to check modal state (since modal state changes aren't directly observable)
    const interval = setInterval(checkModalState, 100)

    return () => clearInterval(interval)
  })

  // Auto-load latest message's memory network in widescreen mode
  // Only load when we have a complete message with output (assistant response)
  // Skip auto-loading if dashboard is showing
  createEffect(() => {
    if (!isWidescreen() || showDashboard()) return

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

  // Switch to message view when a memory network is opened from a message while in dashboard view
  let previousRootMemoryRef: Memory | null = null
  createEffect(() => {
    if (!isWidescreen()) return

    const currentMem = currentRootMemory()
    // Only switch if:
    // 1. We have a currentRootMemory
    // 2. We're currently in dashboard view
    // 3. The currentRootMemory is different from the previous one (new selection)
    if (
      currentMem &&
      showDashboard() &&
      currentMem.id !== previousRootMemoryRef?.id
    ) {
      // Use setTimeout to avoid calling setState synchronously within effect
      const timeoutId = setTimeout(() => {
        setShowDashboard(false)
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
    // Save scroll position before toggle
    const scrollContainer = document.querySelector(
      ".messages-scroll-view"
    ) as HTMLElement | null
    let scrollRatio = 0
    let absoluteScrollTop = 0
    if (scrollContainer) {
      const maxScroll =
        scrollContainer.scrollHeight - scrollContainer.clientHeight
      scrollRatio = maxScroll > 0 ? scrollContainer.scrollTop / maxScroll : 0
      absoluteScrollTop = scrollContainer.scrollTop
    }

    setIsCollapsed((prev) => !prev)

    // Restore scroll position after layout settles
    // Use setTimeout instead of RAF - layout needs more time to settle after instant snap
    // Also re-query the scroll container in case it was replaced
    setTimeout(() => {
      const container = document.querySelector(
        ".messages-scroll-view"
      ) as HTMLElement | null
      if (container) {
        const newMaxScroll = container.scrollHeight - container.clientHeight
        // Try ratio-based first, fall back to absolute if ratio gives weird results
        const targetScroll = scrollRatio * newMaxScroll
        container.scrollTop = targetScroll
      }
    }, 50)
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
                {/* Header with view toggle */}
                <Show when={!isCollapsed()}>
                  <div class="widescreen-sidebar-header">
                    <div class="widescreen-sidebar-toggle-group">
                      <button
                        class={cn(
                          "widescreen-sidebar-toggle-button",
                          showDashboard() &&
                            "widescreen-sidebar-toggle-button-active"
                        )}
                        onClick={() => {
                          triggerHaptic(HapticPattern.Light)
                          setShowDashboard(true)
                          setCurrentRootMemory(null)
                          userSelectedMemoryRef = null
                        }}
                        aria-label="Show memory dashboard"
                      >
                        <Brain class="h-3.5 w-3.5" />
                        <span>Dashboard</span>
                      </button>
                      <button
                        class={cn(
                          "widescreen-sidebar-toggle-button",
                          !showDashboard() &&
                            "widescreen-sidebar-toggle-button-active"
                        )}
                        onClick={() => {
                          triggerHaptic(HapticPattern.Light)
                          setShowDashboard(false)
                          // Auto-load latest message when switching to message view
                          const latestMessage = getLatestMessage()
                          if (latestMessage) {
                            lastAutoLoadedMessageIdRef = null
                          }
                        }}
                        aria-label="Show message memory network"
                      >
                        <MessageSquare class="h-3.5 w-3.5" />
                        <span>Message</span>
                      </button>
                    </div>
                  </div>
                </Show>

                <Show when={!isCollapsed()}>
                  <Show
                    when={showDashboard()}
                    fallback={
                      <Show
                        when={currentRootMemory() && rootNodeConfig()}
                        fallback={
                          <div class="widescreen-sidebar-loading">
                            <div class="text-muted-foreground text-center">
                              Waiting for messages...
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
                    }
                  >
                    <MemoriesDashboardContent
                      getDashboardLayoutMode={dashboardLayoutMode}
                      setDashboardLayoutMode={setDashboardLayoutMode}
                    />
                  </Show>
                </Show>
              </div>
            </aside>

            {/* Expand button when collapsed - positioned on chat edge */}
            <Show when={isCollapsed()}>
              <div class="widescreen-resize-handle widescreen-resize-handle-collapsed">
                <button
                  class="widescreen-resize-handle-expand"
                  onClick={() => {
                    triggerHaptic(HapticPattern.Light)
                    toggleCollapse()
                  }}
                  aria-label="Expand memory network"
                >
                  <ChevronLeft class="h-4 w-4" />
                </button>
              </div>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
