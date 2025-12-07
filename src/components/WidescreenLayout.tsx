import React, {
  ReactNode,
  useEffect,
  useState,
  useRef,
  useCallback,
} from "react"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useConversationHistory } from "@/hooks/useConversationHistory"
import MemoriesNetworkGraph from "@/components/modals/MemoriesDashboard/MemoriesNetworkGraph"
import MemoriesDashboardContent from "@/components/modals/MemoriesDashboard/MemoriesDashboardContent"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useTheme } from "@/components/theme-provider"
import { useModal } from "@/hooks/useModal"
import {
  ChevronRight,
  ChevronLeft,
  GripVertical,
  Brain,
  MessageSquare,
} from "lucide-react"
import { Memory } from "@/api/getMemories"
import { cn } from "@/lib/utils"
import "./WidescreenLayout.css"
import "@/components/modals/MemoryNetwork.css"

interface WidescreenLayoutProps {
  topBar: ReactNode
  chatFeed: ReactNode
  sendMessage: ReactNode
}

export default function WidescreenLayout({
  topBar,
  chatFeed,
  sendMessage,
}: WidescreenLayoutProps) {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const {
    memories,
    loading,
    currentRootMemory,
    fetchMemories,
    setLoading,
    setCurrentRootMemory,
  } = useMemoryNetwork()
  const { messages, optimisticMessage } = useConversationHistory()
  const { theme } = useTheme()
  const modal = useModal()
  const lastAutoLoadedMessageIdRef = useRef<string | null>(null)
  const userSelectedMemoryRef = useRef<Memory | null>(null)

  // Sidebar state
  const [sidebarWidth, setSidebarWidth] = useState(600)
  const [isCollapsed, setIsCollapsed] = useState(false)
  const [isResizing, setIsResizing] = useState(false)
  const sidebarRef = useRef<HTMLDivElement>(null)
  const resizeHandleRef = useRef<HTMLDivElement>(null)

  // Track whether to show dashboard or individual message network
  const [showDashboard, setShowDashboard] = useState(true)

  // Calculate effective theme
  const effectiveTheme =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme

  // Find the latest message with output (most recent assistant message)
  const getLatestMessage = useCallback((): Memory | null => {
    if (messages.length === 0) return null
    // Messages are in reverse chronological order, so find the first one with output
    return messages.find((msg) => msg.output && msg.output.length > 0) || null
  }, [messages])

  // Get user prompt text from input parts or prompt field
  const getUserPromptText = useCallback(
    (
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
    },
    []
  )

  // Track if user manually selected a memory (via clicking on a message)
  // This is handled by checking if currentRootMemory differs from latest message
  // We'll check this in the auto-load effect instead to avoid race conditions

  // Don't render memory network for optimistic messages - wait for complete response

  // Listen for memories modal opening in widescreen mode
  useEffect(() => {
    if (!isWidescreen) return

    const checkModalState = () => {
      const modalState = modal.getModalState("memories")
      if (modalState) {
        // Modal is open, show dashboard in sidebar instead
        setShowDashboard(true)
        setIsCollapsed(false)
        // Close the modal since we're showing it in sidebar
        modal.createCloseHandler("memories")()
      }
    }

    // Check immediately
    checkModalState()

    // Set up interval to check modal state (since modal state changes aren't directly observable)
    const interval = setInterval(checkModalState, 100)

    return () => clearInterval(interval)
  }, [isWidescreen, modal])

  // Auto-load latest message's memory network in widescreen mode
  // Only load when we have a complete message with output (assistant response)
  // Skip auto-loading if dashboard is showing
  useEffect(() => {
    if (!isWidescreen || showDashboard) return

    const latestMessage = getLatestMessage()
    if (!latestMessage || !latestMessage.id) {
      // No messages yet, clear current root memory if it wasn't manually selected
      if (currentRootMemory && !userSelectedMemoryRef.current) {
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
      if (currentRootMemory?.id === latestMessage.id) {
        setCurrentRootMemory(null)
      }
      return
    }

    // Check if user manually selected a different memory (currentRootMemory differs from latest)
    const isManualSelection =
      currentRootMemory &&
      currentRootMemory.id !== latestMessage.id &&
      currentRootMemory.id !== lastAutoLoadedMessageIdRef.current

    if (isManualSelection) {
      // User manually selected a memory, track it and don't auto-switch
      userSelectedMemoryRef.current = currentRootMemory
      return
    }

    // Clear manual selection if we're back to the latest message
    if (
      currentRootMemory &&
      currentRootMemory.id === latestMessage.id &&
      userSelectedMemoryRef.current
    ) {
      userSelectedMemoryRef.current = null
    }

    // Auto-load latest message if:
    // 1. No current root memory is set, OR
    // 2. Current root memory is different from latest message (auto-update to latest), OR
    // 3. We have the same message but haven't loaded memories yet
    const shouldLoad =
      !currentRootMemory ||
      currentRootMemory.id !== latestMessage.id ||
      (currentRootMemory.id === latestMessage.id &&
        memories.length === 0 &&
        !loading)

    if (shouldLoad && latestMessage.id !== lastAutoLoadedMessageIdRef.current) {
      lastAutoLoadedMessageIdRef.current = latestMessage.id
      setLoading(true)
      setCurrentRootMemory(latestMessage)
      fetchMemories(latestMessage).catch((error) => {
        console.error("Error fetching memories for widescreen:", error)
        setLoading(false)
      })
    }
  }, [
    isWidescreen,
    messages,
    optimisticMessage,
    currentRootMemory,
    memories.length,
    loading,
    fetchMemories,
    setLoading,
    setCurrentRootMemory,
    showDashboard,
    getLatestMessage,
  ])

  // Derive isReady from current state instead of using effect
  const isReady =
    isWidescreen && currentRootMemory && !loading && memories.length > 0

  // Switch to message view when a memory network is opened from a message while in dashboard view
  const previousRootMemoryRef = useRef<Memory | null>(null)
  useEffect(() => {
    if (!isWidescreen) return

    // Only switch if:
    // 1. We have a currentRootMemory
    // 2. We're currently in dashboard view
    // 3. The currentRootMemory is different from the previous one (new selection)
    if (
      currentRootMemory &&
      showDashboard &&
      currentRootMemory.id !== previousRootMemoryRef.current?.id
    ) {
      // Use setTimeout to avoid calling setState synchronously within effect
      const timeoutId = setTimeout(() => {
        setShowDashboard(false)
        // Track that this was a manual selection
        userSelectedMemoryRef.current = currentRootMemory
      }, 0)

      return () => clearTimeout(timeoutId)
    }

    // Update the previous ref
    previousRootMemoryRef.current = currentRootMemory
  }, [currentRootMemory, isWidescreen, showDashboard, setShowDashboard])

  // Resize handle handlers
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setIsResizing(true)
  }, [])

  const handleResize = useCallback(
    (e: MouseEvent) => {
      if (!isResizing || !sidebarRef.current) return

      const container = sidebarRef.current.closest(".widescreen-chat-container")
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
    },
    [isResizing]
  )

  const handleResizeEnd = useCallback(() => {
    setIsResizing(false)
  }, [])

  useEffect(() => {
    if (isResizing) {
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
  }, [isResizing, handleResize, handleResizeEnd])

  // Toggle collapse
  const toggleCollapse = useCallback(() => {
    setIsCollapsed((prev) => !prev)
  }, [])

  // Prepare root node config for memory network
  const rootNodeConfig = currentRootMemory
    ? {
        id: currentRootMemory.id || "root-memory-node",
        label: (() => {
          const prompt = getUserPromptText(currentRootMemory)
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
            cleanPrompt.substring(0, 30) +
            (cleanPrompt.length > 30 ? "..." : "")
          )
        })(),
        title: (() => {
          const prompt = getUserPromptText(currentRootMemory)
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
        originalMemory: currentRootMemory,
        color: "#FF5733",
      }
    : null

  if (!isWidescreen) {
    // Standard mobile/tablet layout
    return (
      <div className="app fixed inset-0 touch-pan-y flex flex-col h-svh">
        <div className="flex flex-col h-full">
          {topBar}
          {chatFeed}
          {sendMessage}
        </div>
      </div>
    )
  }

  // Widescreen layout with memory network sidebar attached to chat
  return (
    <div className="widescreen-layout fixed inset-0 flex h-svh overflow-hidden">
      {/* Background gradient */}
      <div className="widescreen-background absolute inset-0" />

      {/* Main content area - fullscreen */}
      <div className="widescreen-main flex-1 min-w-0">
        <div className="widescreen-chat-container">
          <div className="widescreen-chat-content">
            {topBar}
            {chatFeed}
            {sendMessage}
          </div>

          {/* Memory Network Sidebar - Attached to chat feed */}
          {isWidescreen && (
            <>
              {/* Resize Handle with centered collapse button */}
              {!isCollapsed && (
                <div
                  ref={resizeHandleRef}
                  className={cn(
                    "widescreen-resize-handle",
                    isResizing && "widescreen-resize-handle-active"
                  )}
                  onMouseDown={handleResizeStart}
                  style={{ cursor: "col-resize" }}
                >
                  <div className="widescreen-resize-handle-grip">
                    <GripVertical className="h-4 w-4" />
                  </div>
                  {/* Collapse button centered in resize handle */}
                  <button
                    className="widescreen-resize-handle-collapse"
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleCollapse()
                    }}
                    aria-label="Collapse sidebar"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Sidebar */}
              <div
                ref={sidebarRef}
                className={cn(
                  "widescreen-sidebar",
                  isCollapsed && "widescreen-sidebar-collapsed"
                )}
                style={{
                  width: isCollapsed ? 0 : `${sidebarWidth}px`,
                  minWidth: isCollapsed ? 0 : `${sidebarWidth}px`,
                }}
              >
                <div
                  className="widescreen-sidebar-content"
                  data-theme={effectiveTheme}
                >
                  {/* Header with view toggle */}
                  {!isCollapsed && (
                    <div className="widescreen-sidebar-header">
                      <div className="widescreen-sidebar-toggle-group">
                        <button
                          className={cn(
                            "widescreen-sidebar-toggle-button",
                            showDashboard &&
                              "widescreen-sidebar-toggle-button-active"
                          )}
                          onClick={() => {
                            setShowDashboard(true)
                            setCurrentRootMemory(null)
                            userSelectedMemoryRef.current = null
                          }}
                          aria-label="Show memory dashboard"
                        >
                          <Brain className="h-3.5 w-3.5" />
                          <span>Dashboard</span>
                        </button>
                        <button
                          className={cn(
                            "widescreen-sidebar-toggle-button",
                            !showDashboard &&
                              "widescreen-sidebar-toggle-button-active"
                          )}
                          onClick={() => {
                            setShowDashboard(false)
                            // Auto-load latest message when switching to message view
                            const latestMessage = getLatestMessage()
                            if (latestMessage) {
                              lastAutoLoadedMessageIdRef.current = null
                            }
                          }}
                          aria-label="Show message memory network"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>Message</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {!isCollapsed && (
                    <>
                      {showDashboard ? (
                        <MemoriesDashboardContent />
                      ) : currentRootMemory && rootNodeConfig ? (
                        isReady ? (
                          <div className="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                            <div className="flex-1 relative overflow-hidden">
                              <MemoriesNetworkGraph
                                memories={memories || []}
                                rootNodeConfig={rootNodeConfig}
                                context="widescreen"
                                onSearch={undefined}
                                onReset={undefined}
                                searchLoading={false}
                                defaultShowLegend={false}
                                defaultShowNeuralActivity={false}
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="widescreen-sidebar-loading">
                            <LoadingSpinner size={50} inline={true} />
                            <div className="text-muted-foreground mt-4">
                              {loading || !currentRootMemory
                                ? "Loading memory network..."
                                : "Preparing memory network..."}
                            </div>
                          </div>
                        )
                      ) : (
                        <div className="widescreen-sidebar-loading">
                          <div className="text-muted-foreground text-center">
                            Waiting for messages...
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Expand button when collapsed - positioned on chat edge */}
              {isCollapsed && (
                <div className="widescreen-resize-handle widescreen-resize-handle-collapsed">
                  <button
                    className="widescreen-resize-handle-expand"
                    onClick={toggleCollapse}
                    aria-label="Expand memory network"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
