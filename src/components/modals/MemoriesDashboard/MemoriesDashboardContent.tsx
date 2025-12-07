import React, { useEffect, useState, useRef, useCallback, useMemo } from "react"
import {
  Brain,
  Loader2,
  Target,
  RotateCcw,
  GripHorizontal,
  ChevronUp,
  ChevronDown,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryStats } from "@/hooks/useMemoryStats"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { getMemories, Memory } from "@/api/getMemories"
import { getComprehensivePairDetails, ComprehensivePairDetails } from "@/api/kg"
import MemoriesNetworkGraph from "./MemoriesNetworkGraph"
import SubjectsManagementView from "./SubjectsManagementView"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { toast } from "sonner"
import "@/components/modals/MemoryNetwork.css"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { Subject } from "@/types/common"

interface NetworkState {
  memories: Memory[]
  loading: boolean
  loadingType: "initial" | "search" | "reset" | null
  error: string | null
  searchTerm: string
  isInitialLoad: boolean
  pairDetails: Record<string, ComprehensivePairDetails>
  showTopSubjectsModal: boolean
  showSearchQueryModal: boolean
}

interface MemoriesDashboardContentProps {
  onClose?: () => void
}

export default function MemoriesDashboardContent({
  onClose: _onClose,
}: MemoriesDashboardContentProps) {
  const { user } = useAuth()
  const { preferences } = useModelPreferences()
  const {
    topSubjects,
    loading: statsLoading,
    error: statsError,
  } = useMemoryStats(15)
  const { count: totalMemoryCount } = useMemoryCount()

  // Dashboard layout mode: 'compact' (subjects management) or 'fullscreen' (graph)
  const [dashboardLayoutMode, setDashboardLayoutMode] = useState<
    "compact" | "fullscreen"
  >("compact")

  // Graph height state for resizing (in pixels)
  const [graphHeight, setGraphHeight] = useState<number>(300) // Default to ~1/3 of typical viewport
  const [isResizingGraph, setIsResizingGraph] = useState(false)
  const graphContainerRef = useRef<HTMLDivElement>(null)
  const fitGraphRef = useRef<(() => void) | null>(null)

  // Graph visibility state: 'collapsed' (hidden), 'visible' (shown with custom height)
  const [graphVisibility, setGraphVisibility] = useState<
    "collapsed" | "visible"
  >("visible")

  // Resize handlers for graph height
  const handleGraphResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    setIsResizingGraph(true)
  }, [])

  const handleGraphResize = useCallback(
    (e: MouseEvent) => {
      if (!isResizingGraph || !graphContainerRef.current) return

      const container = graphContainerRef.current.closest(
        ".flex.flex-col.h-full"
      )
      if (!container) return

      const containerRect = container.getBoundingClientRect()
      const newHeight = e.clientY - containerRect.top

      // Constrain between min and max heights
      const minHeight = 150
      const maxHeight = Math.max(containerRect.height * 0.9, 300)

      if (newHeight >= minHeight && newHeight <= maxHeight) {
        setGraphHeight(newHeight)
      } else if (newHeight < minHeight) {
        // Auto-collapse if dragged too small
        setGraphVisibility("collapsed")
        setIsResizingGraph(false)
      }
    },
    [isResizingGraph]
  )

  const handleGraphResizeEnd = useCallback(() => {
    setIsResizingGraph(false)
  }, [])

  useEffect(() => {
    if (isResizingGraph) {
      document.addEventListener("mousemove", handleGraphResize)
      document.addEventListener("mouseup", handleGraphResizeEnd)
      document.body.style.cursor = "row-resize"
      document.body.style.userSelect = "none"

      return () => {
        document.removeEventListener("mousemove", handleGraphResize)
        document.removeEventListener("mouseup", handleGraphResizeEnd)
        document.body.style.cursor = ""
        document.body.style.userSelect = ""
      }
    }
  }, [isResizingGraph, handleGraphResize, handleGraphResizeEnd])

  // Toggle collapse
  const toggleGraphCollapse = useCallback(() => {
    setGraphVisibility((prev) => {
      const newVisibility = prev === "collapsed" ? "visible" : "collapsed"
      // When expanding, trigger fit after animation completes
      if (newVisibility === "visible" && fitGraphRef.current) {
        setTimeout(() => {
          fitGraphRef.current?.()
        }, 550) // Wait for animation to complete (500ms + small buffer)
      }
      return newVisibility
    })
  }, [])

  // Cache for top subjects data to make reset instant
  const topSubjectsCacheRef = useRef<{
    memories: Memory[]
    pairDetails: Record<string, ComprehensivePairDetails>
  } | null>(null)

  const [networkState, setNetworkState] = useState<NetworkState>({
    memories: [],
    loading: true,
    loadingType: "initial",
    error: null,
    searchTerm: "",
    isInitialLoad: true,
    pairDetails: {},
    showTopSubjectsModal: false,
    showSearchQueryModal: false,
  })
  const [viewMode, setViewMode] = useState<"cards" | "graph">("graph")

  // Handle view mode change - if switching to cards and not in fullscreen, go fullscreen first
  const handleViewModeChange = useCallback(
    (mode: "cards" | "graph") => {
      if (mode === "cards" && dashboardLayoutMode !== "fullscreen") {
        // Switch to fullscreen first, then set cards mode
        setDashboardLayoutMode("fullscreen")
        // Use setTimeout to ensure fullscreen mode is set before switching view mode
        setTimeout(() => {
          setViewMode("cards")
        }, 0)
      } else {
        setViewMode(mode)
      }
    },
    [dashboardLayoutMode]
  )

  // Clear cache when component unmounts
  useEffect(() => {
    return () => {
      console.log("🗑️ Clearing top subjects cache on component unmount")
      topSubjectsCacheRef.current = null
    }
  }, [])

  // Helper function to collect all pair IDs from memories
  const collectPairIds = useCallback((memories: Memory[]): string[] => {
    const ids = new Set<string>()
    const collectFromMemory = (memory: Memory) => {
      ids.add(memory.id)
      if (memory.children) {
        memory.children.forEach(collectFromMemory)
      }
    }
    memories.forEach(collectFromMemory)
    return Array.from(ids)
  }, [])

  // Create initial network view from top subjects
  const createTopSubjectsPrompt = useCallback(() => {
    if (topSubjects.length === 0) return ""

    const subjectsList = topSubjects
      .slice(0, 10) // Show top 10 subjects
      .map(
        (subject) =>
          `• ${subject.subject_text} (${subject.pair_count} memories)`
      )
      .join("\n")

    return `Here are my most important memory subjects:\n\n${subjectsList}\n\nThese represent the key topics and themes in my conversations with you.`
  }, [topSubjects])

  // Shared function to load top subjects with optimized endpoint
  const loadTopSubjectsData = useCallback(async () => {
    if (!user?.uid || !preferences || !topSubjects.length) {
      return { memories: [], pairDetails: {} }
    }

    console.log("🔄 Loading top subjects data using optimized endpoint...")

    const allMemories: Memory[] = []
    const allPairDetails: Record<string, ComprehensivePairDetails> = {}

    // Try to load memories for each top subject
    for (const subject of topSubjects.slice(0, 10)) {
      try {
        const memoriesResponse = await getMemories({
          userID: user.uid,
          longTerm: {
            query: subject.subject_text,
            nodeCounts: preferences.memory.longTermMemoryChain,
          },
          stripImages: false,
        })

        if (memoriesResponse.ok) {
          const subjectMemories = memoriesResponse.ok?.longTerm || []
          // Avoid duplicates
          const existingIds = new Set(allMemories.map((m) => m.id))
          subjectMemories.forEach((memory) => {
            if (!existingIds.has(memory.id)) {
              allMemories.push(memory)
            }
          })
        } else if (memoriesResponse.err) {
          console.warn(
            `Failed to load memories for subject "${subject.subject_text}":`,
            memoriesResponse.err
          )
        }
      } catch (error) {
        console.error(
          `Error loading memories for subject "${subject.subject_text}":`,
          error
        )
      }
    }

    // Check if we have enough memories, regardless of which method was used
    if (allMemories.length < 5) {
      console.log(
        "⚠️ Still not enough memories (" +
          allMemories.length +
          "), trying embedding search fallback"
      )
      // If we don't have enough memories from subjects, fall back to embedding search
      const prompt = createTopSubjectsPrompt()
      const memoriesResponse = await getMemories({
        userID: user.uid,
        longTerm: {
          query: prompt,
          nodeCounts: preferences.memory.longTermMemoryChain,
        },
        stripImages: false,
      })

      if (memoriesResponse.ok) {
        const fallbackMemories = memoriesResponse.ok?.longTerm || []
        // Merge with existing memories (avoid duplicates)
        const existingIds = new Set(allMemories.map((m) => m.id))
        fallbackMemories.forEach((memory) => {
          if (!existingIds.has(memory.id)) {
            allMemories.push(memory)
          }
        })
      }
    }

    // Fetch comprehensive pair details for all collected memories
    const allPairIds = collectPairIds(allMemories)

    if (allPairIds.length > 0) {
      const detailsResp = await getComprehensivePairDetails({
        pairIDs: allPairIds,
      })
      if (detailsResp.ok) {
        // Merge with existing pair details
        Object.assign(allPairDetails, detailsResp.ok)
      }
    }

    return { memories: allMemories, pairDetails: allPairDetails }
  }, [
    user?.uid,
    preferences,
    topSubjects,
    createTopSubjectsPrompt,
    collectPairIds,
  ])

  // Initialize the network with top subjects as a synthetic "search"
  useEffect(() => {
    const initializeNetwork = async () => {
      if (!user?.uid || !preferences || statsLoading || !topSubjects.length) {
        return
      }

      try {
        setNetworkState((prev) => ({ ...prev, loading: true, error: null }))

        const { memories, pairDetails } = await loadTopSubjectsData()

        // Cache the top subjects data for instant reset
        topSubjectsCacheRef.current = { memories, pairDetails }

        setNetworkState({
          memories: memories,
          loading: false,
          loadingType: null,
          error: null,
          searchTerm: "Top Memory Subjects",
          isInitialLoad: false,
          pairDetails: pairDetails,
          showTopSubjectsModal: false,
          showSearchQueryModal: false,
        })
      } catch (error) {
        console.error("Error initializing network:", error)
        setNetworkState((prev) => ({
          ...prev,
          loading: false,
          error:
            error instanceof Error
              ? error.message
              : "Failed to load memory network",
          isInitialLoad: false,
        }))
      }
    }

    initializeNetwork()
  }, [
    user?.uid,
    preferences,
    topSubjects,
    statsLoading,
    createTopSubjectsPrompt,
    loadTopSubjectsData,
  ])

  // Handle manual search - now will be called from MemoriesNetworkGraph
  const handleSearch = useCallback(
    async (searchTerm: string) => {
      if (!user?.uid || !preferences) {
        toast.error("User not authenticated")
        return
      }

      try {
        setNetworkState((prev) => ({
          ...prev,
          loading: true,
          loadingType: "search",
          error: null,
          searchTerm,
          showTopSubjectsModal: false,
        }))

        const memoriesResponse = await getMemories({
          userID: user.uid,
          longTerm: {
            query: searchTerm,
            nodeCounts: preferences.memory.longTermMemoryChain,
          },
          stripImages: false,
        })

        if (memoriesResponse.err) {
          throw new Error(memoriesResponse.err)
        }

        const memories = memoriesResponse.ok?.longTerm || []

        // Fetch pair details for search results
        const allPairIds = collectPairIds(memories)
        let pairDetails: Record<string, ComprehensivePairDetails> = {}

        if (allPairIds.length > 0) {
          const detailsResp = await getComprehensivePairDetails({
            pairIDs: allPairIds,
          })
          if (detailsResp.ok) {
            pairDetails = detailsResp.ok
          }
        }

        setNetworkState((prev) => ({
          ...prev,
          memories,
          loading: false,
          loadingType: null,
          error: null,
          pairDetails,
        }))
      } catch (error) {
        console.error("Search error:", error)
        setNetworkState((prev) => ({
          ...prev,
          loading: false,
          loadingType: null,
          error: error instanceof Error ? error.message : "Search failed",
        }))
        toast.error("Search failed. Please try again.")
      }
    },
    [user?.uid, preferences, collectPairIds]
  )

  // Handle subject click - search for that subject in the graph
  const handleSubjectClick = useCallback(
    async (subject: Subject) => {
      // Ensure graph is visible and search for the subject
      setGraphVisibility("visible")
      await handleSearch(subject.subject_text)
    },
    [handleSearch]
  )

  // Handle view pairs - show pairs for a subject
  const handleViewPairs = useCallback(
    async (subject: Subject) => {
      // Ensure graph is visible and search for the subject
      setGraphVisibility("visible")
      await handleSearch(subject.subject_text)
    },
    [handleSearch]
  )

  // Reset to top subjects view - now will be called from MemoriesNetworkGraph
  const resetToTopSubjects = useCallback(async () => {
    if (!user?.uid || !preferences || !topSubjects.length) {
      return
    }

    // Ensure graph is visible when resetting
    setGraphVisibility("visible")

    // Check if we have cached data for instant reset
    if (topSubjectsCacheRef.current) {
      console.log("✅ Using cached top subjects data for instant reset")
      setNetworkState({
        memories: topSubjectsCacheRef.current.memories,
        loading: false,
        loadingType: null,
        error: null,
        searchTerm: "Top Memory Subjects",
        isInitialLoad: false,
        pairDetails: topSubjectsCacheRef.current.pairDetails,
        showTopSubjectsModal: false,
        showSearchQueryModal: false,
      })
      // Trigger fit after state update
      setTimeout(() => {
        fitGraphRef.current?.()
      }, 100)
      return
    }

    try {
      setNetworkState((prev) => ({
        ...prev,
        loading: true,
        loadingType: "reset",
        error: null,
        searchTerm: "Top Memory Subjects",
        isInitialLoad: false,
        showTopSubjectsModal: false,
      }))

      console.log("🔄 Resetting to optimized top subjects view...")

      const { memories, pairDetails } = await loadTopSubjectsData()

      // Update cache
      topSubjectsCacheRef.current = { memories, pairDetails }

      setNetworkState({
        memories: memories,
        loading: false,
        loadingType: null,
        error: null,
        searchTerm: "Top Memory Subjects",
        isInitialLoad: false,
        pairDetails: pairDetails,
        showTopSubjectsModal: false,
        showSearchQueryModal: false,
      })

      // Trigger fit after state update
      setTimeout(() => {
        fitGraphRef.current?.()
      }, 100)
    } catch (error) {
      console.error("Error resetting to top subjects:", error)
      setNetworkState((prev) => ({
        ...prev,
        loading: false,
        loadingType: null,
        error: error instanceof Error ? error.message : "Failed to reset",
        isInitialLoad: false,
      }))
    }
  }, [user?.uid, preferences, topSubjects, loadTopSubjectsData])

  // Handle neural subject click to run as query (from modal)
  const handleNeuralSubjectClick = useCallback(
    async (subjectText: string) => {
      // Close the modal first
      setNetworkState((prev) => ({ ...prev, showTopSubjectsModal: false }))

      // Call the search handler directly with the subject text
      await handleSearch(subjectText)
    },
    [handleSearch]
  )

  // Handle root node click to show appropriate modal
  const handleRootNodeClick = useCallback(() => {
    setNetworkState((prev) => {
      if (prev.searchTerm === "Top Memory Subjects") {
        // Show top subjects modal for initial view
        return { ...prev, showTopSubjectsModal: true }
      } else {
        // Show search query modal for search results
        return { ...prev, showSearchQueryModal: true }
      }
    })
  }, []) // No dependencies to prevent network re-render

  // Format count for display
  const formatCount = (count: number): string => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
    return count.toString()
  }

  // Memoize rootNodeConfig to prevent unnecessary re-renders
  const rootNodeConfig = useMemo(
    () => ({
      id:
        networkState.searchTerm === "Top Memory Subjects"
          ? "top-subjects-node"
          : "search-query-node",
      label: networkState.searchTerm,
      title: `Your search: ${networkState.searchTerm}`,
      isQueryNode: true,
      color: "#7289da",
      // Add search-specific data for the root node modal
      searchData: {
        searchTerm: networkState.searchTerm,
        resultCount: networkState.memories.length,
        timestamp: new Date().toISOString(),
      },
    }),
    [networkState.searchTerm, networkState.memories.length]
  )

  // If in compact mode, show subjects management view with optional graph
  if (dashboardLayoutMode === "compact") {
    return (
      <div className="flex flex-col h-full">
        {/* Graph Section */}
        <div
          ref={graphContainerRef}
          className={`relative bg-background overflow-hidden transition-all duration-500 ease-in-out ${
            graphVisibility === "collapsed" ? "h-0 opacity-0" : "opacity-100"
          }`}
          style={{
            height:
              graphVisibility === "collapsed" ? "0px" : `${graphHeight}px`,
            minHeight: graphVisibility === "collapsed" ? "0px" : "150px",
            maxHeight: graphVisibility === "collapsed" ? "0px" : "90%",
          }}
        >
          {/* Graph Content */}
          {networkState.loading && networkState.isInitialLoad ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <LoadingSpinner size={24} inline={true} />
              <p className="text-sm text-muted-foreground mt-2">
                Loading network...
              </p>
            </div>
          ) : networkState.error ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
              <Target className="h-8 w-8 text-destructive mb-2" />
              <p className="text-sm text-muted-foreground">
                {networkState.error}
              </p>
            </div>
          ) : networkState.memories.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
              <Brain className="h-8 w-8 text-muted-foreground mb-2 opacity-50" />
              <p className="text-sm text-muted-foreground">
                No memories to display
              </p>
            </div>
          ) : (
            <MemoriesNetworkGraph
              key={`graph-${networkState.searchTerm}-${networkState.memories.length}`}
              memories={networkState.memories}
              rootNodeConfig={rootNodeConfig}
              pairDetails={networkState.pairDetails}
              onRootNodeClick={handleRootNodeClick}
              viewMode={viewMode}
              onViewModeChange={handleViewModeChange}
              showCardViewControls={false}
              context="widescreen"
              onSearch={handleSearch}
              onReset={resetToTopSubjects}
              searchLoading={networkState.loading}
              defaultShowLegend={false}
              defaultShowNeuralActivity={false}
              onFitReady={(fitFn) => {
                fitGraphRef.current = fitFn
              }}
            />
          )}
        </div>

        {/* Resize Handle */}
        <div
          className={`dashboard-graph-resize-handle ${
            isResizingGraph ? "dashboard-graph-resize-handle-active" : ""
          } ${graphVisibility === "collapsed" ? "dashboard-graph-resize-handle-collapsed" : ""}`}
          onMouseDown={handleGraphResizeStart}
          style={{
            cursor: graphVisibility === "collapsed" ? "pointer" : "row-resize",
          }}
        >
          {/* Collapse button - always visible */}
          {graphVisibility !== "collapsed" && (
            <button
              onClick={toggleGraphCollapse}
              className="dashboard-graph-resize-handle-collapse"
              title="Collapse graph"
            >
              <ChevronUp className="h-3 w-3" />
            </button>
          )}
          {graphVisibility === "collapsed" && (
            <button
              onClick={toggleGraphCollapse}
              className="dashboard-graph-resize-handle-expand"
              title="Show graph"
            >
              <ChevronDown className="h-3 w-3" />
            </button>
          )}
          {/* Resize handle grip - revealed on hover */}
          <div className="dashboard-graph-resize-handle-grip">
            <GripHorizontal className="h-4 w-4" />
          </div>
        </div>

        {/* Subjects List Section */}
        <div className="flex-1 overflow-hidden min-h-0 flex flex-col">
          {graphVisibility === "collapsed" && (
            <div className="p-2 border-b border-border flex-shrink-0">
              <Button
                variant="ghost"
                size="sm"
                onClick={toggleGraphCollapse}
                className="h-7 px-2 text-xs w-full justify-start"
              >
                <Brain className="h-3 w-3 mr-2" />
                Show Network Graph
              </Button>
            </div>
          )}
          <div className="flex-1 overflow-hidden min-h-0">
            <SubjectsManagementView
              onSubjectClick={handleSubjectClick}
              onOpenGraph={() => {
                setDashboardLayoutMode("fullscreen")
              }}
              onViewPairs={handleViewPairs}
            />
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
      {/* Header with back button */}
      <div className="flex items-center justify-between p-3 border-b border-border">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setDashboardLayoutMode("compact")
            // Reset to graph view when going back to subjects
            setViewMode("graph")
          }}
          className="gap-2"
        >
          <RotateCcw className="h-4 w-4" />
          Back to Subjects
        </Button>
        <h2 className="text-sm font-semibold text-muted-foreground">
          Full Network Graph
        </h2>
      </div>

      {/* Network Visualization */}
      <div className="flex-1 relative overflow-hidden">
        {statsLoading || networkState.isInitialLoad ? (
          <div className="neural-dashboard-loading absolute inset-0 flex flex-col items-center justify-center z-30">
            <div className="flex flex-col items-center gap-4 text-center max-w-md p-8">
              <div className="relative">
                <Brain className="h-16 w-16 text-primary neural-pulse" />
                <div className="absolute inset-0 rounded-full border-2 border-primary/30 animate-ping" />
                <div
                  className="absolute inset-0 rounded-full border-2 border-secondary/20 animate-ping"
                  style={{ animationDelay: "0.5s" }}
                />
              </div>
              <div className="space-y-2">
                <h3 className="text-xl font-semibold text-foreground neural-glow">
                  Initializing Memory Network
                </h3>
                <p className="text-muted-foreground">
                  Loading your memory subjects and building the knowledge
                  graph...
                </p>
                <div className="neural-connection" />
              </div>
              <LoadingSpinner size={24} inline={true} />
            </div>
          </div>
        ) : statsError || networkState.error ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
            <div className="max-w-md space-y-4">
              <div className="w-16 h-16 rounded-full bg-destructive/20 flex items-center justify-center mx-auto neural-glow">
                <Target className="h-8 w-8 text-destructive" />
              </div>
              <h3 className="text-xl font-semibold neural-glow">
                Unable to Load Network
              </h3>
              <p className="text-muted-foreground">
                {statsError || networkState.error}
              </p>
              <div className="neural-connection" />
              <Button
                onClick={resetToTopSubjects}
                variant="outline"
                className="neural-dashboard-button"
              >
                Try Again
              </Button>
            </div>
          </div>
        ) : networkState.memories.length === 0 && !networkState.loading ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
            <div className="max-w-md space-y-4">
              <Brain className="h-16 w-16 text-muted-foreground mx-auto neural-pulse" />
              <h3 className="text-xl font-semibold neural-glow">
                No Neural Pathways Found
              </h3>
              <p className="text-muted-foreground">
                No memories match your search. Try a different term or return to
                your top subjects.
              </p>
              <div className="neural-connection" />
              <Button
                onClick={resetToTopSubjects}
                variant="outline"
                className="neural-dashboard-button"
              >
                <RotateCcw className="h-4 w-4 mr-2" />
                Reset to Top Subjects
              </Button>
            </div>
          </div>
        ) : (
          <>
            {/* Loading overlay for searches */}
            {networkState.loading && (
              <div className="neural-dashboard-loading absolute inset-0 bg-background/80 backdrop-blur-sm z-30 flex items-center justify-center">
                <div className="flex flex-col items-center gap-3">
                  <Loader2 className="h-8 w-8 animate-spin text-primary neural-glow" />
                  <p className="text-sm text-muted-foreground">
                    {networkState.loadingType === "search"
                      ? "Searching neural pathways..."
                      : networkState.loadingType === "reset"
                        ? "Loading top subjects..."
                        : "Loading memory network..."}
                  </p>
                  <div className="neural-connection w-32" />
                </div>
              </div>
            )}

            {/* Network Graph with integrated controls - hidden during loading */}
            {!networkState.loading && (
              <MemoriesNetworkGraph
                key={`graph-fullscreen-${networkState.searchTerm}-${networkState.memories.length}`}
                memories={networkState.memories}
                rootNodeConfig={rootNodeConfig}
                pairDetails={networkState.pairDetails}
                onRootNodeClick={handleRootNodeClick}
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
                showCardViewControls={false}
                context="widescreen"
                onSearch={handleSearch}
                onReset={resetToTopSubjects}
                searchLoading={networkState.loading}
                defaultShowLegend={false}
                defaultShowNeuralActivity={false}
              />
            )}
          </>
        )}
      </div>

      {/* Top Subjects Modal */}
      {networkState.showTopSubjectsModal && topSubjects.length > 0 && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-[99] bg-black/30"
            onClick={() =>
              setNetworkState((prev) => ({
                ...prev,
                showTopSubjectsModal: false,
              }))
            }
          />
          <div
            className="neural-dashboard-legend fixed z-[100] bg-background/95 border border-border/50 rounded-lg p-4 shadow-lg"
            style={{
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              position: "fixed",
              width: "min(90vw, 420px)",
              maxWidth: "90vw",
              maxHeight: "80vh",
              margin: 0,
              visibility: "visible",
              opacity: 1,
              marginLeft: 0,
              marginRight: 0,
              boxSizing: "border-box",
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-semibold text-sm text-primary flex items-center gap-2 neural-glow">
                <Brain className="h-4 w-4 neural-pulse" />
                Top Neural Subjects
              </h4>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setNetworkState((prev) => ({
                    ...prev,
                    showTopSubjectsModal: false,
                  }))
                }
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground neural-glow"
              >
                ×
              </Button>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {topSubjects.slice(0, 8).map((subject, _index) => (
                <button
                  key={subject.id}
                  onClick={() => handleNeuralSubjectClick(subject.subject_text)}
                  className="neural-dashboard-legend-item flex items-center justify-between text-xs bg-muted/50 rounded-md px-2 py-1.5 transition-all hover:bg-muted/70 hover:bg-primary/10 cursor-pointer w-full text-left border border-transparent hover:border-primary/30"
                >
                  <span className="font-medium text-foreground truncate flex-1 mr-2">
                    {subject.subject_text}
                  </span>
                  <span className="text-muted-foreground font-mono neural-glow">
                    {subject.pair_count}
                  </span>
                </button>
              ))}
            </div>
            <div className="neural-connection"></div>
            <div className="mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
              Neural pathways connecting{" "}
              <span className="neural-glow font-medium">
                {formatCount(totalMemoryCount)}
              </span>{" "}
              memories
            </div>
            <p className="text-xs text-muted-foreground/80 mt-2 italic">
              💡 Click any subject to explore its memories
            </p>
          </div>
        </>
      )}

      {/* Search Query Modal */}
      {networkState.showSearchQueryModal && (
        <>
          {/* Backdrop */}
          <div
            className="fixed inset-0 z-[99] bg-black/30"
            onClick={() =>
              setNetworkState((prev) => ({
                ...prev,
                showSearchQueryModal: false,
              }))
            }
          />
          <div
            className="neural-dashboard-legend fixed z-[100] bg-background/95 border border-border/50 rounded-lg p-4 shadow-lg"
            style={{
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              position: "fixed",
              width: "min(90vw, 420px)",
              maxWidth: "90vw",
              maxHeight: "80vh",
              margin: 0,
              visibility: "visible",
              opacity: 1,
              marginLeft: 0,
              marginRight: 0,
              boxSizing: "border-box",
            }}
          >
            <div className="flex items-center justify-between mb-3">
              <h4 className="font-semibold text-sm text-primary flex items-center gap-2 neural-glow">
                <Target className="h-4 w-4 neural-pulse" />
                Search Query Details
              </h4>
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  setNetworkState((prev) => ({
                    ...prev,
                    showSearchQueryModal: false,
                  }))
                }
                className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground neural-glow"
              >
                ×
              </Button>
            </div>
            <div className="space-y-3">
              <div className="bg-primary/10 border border-primary/30 rounded-lg p-3">
                <h5 className="font-medium text-primary mb-2">Search Query</h5>
                <p className="text-sm text-foreground">
                  &ldquo;{networkState.searchTerm}&rdquo;
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-muted/50 rounded-lg p-3">
                  <span className="text-muted-foreground block">
                    Results Found
                  </span>
                  <span className="font-semibold text-foreground">
                    {networkState.memories.length} memories
                  </span>
                </div>
                <div className="bg-muted/50 rounded-lg p-3">
                  <span className="text-muted-foreground block">
                    Search Time
                  </span>
                  <span className="font-semibold text-foreground">
                    {new Date().toLocaleTimeString()}
                  </span>
                </div>
              </div>
              {networkState.memories.length > 0 && (
                <div className="bg-muted/50 rounded-lg p-3">
                  <h5 className="font-medium text-foreground mb-2">
                    Memory Types Found
                  </h5>
                  <div className="flex flex-wrap gap-2">
                    {(() => {
                      const types = new Map<string, number>()
                      networkState.memories.forEach((memory) => {
                        const prompt = memory.prompt?.toLowerCase() || ""
                        let type = "thought"
                        if (prompt.includes("?")) type = "question"
                        else if (
                          prompt.includes("create") ||
                          prompt.includes("make") ||
                          prompt.includes("generate")
                        )
                          type = "creative"
                        else if (
                          prompt.includes("remind") ||
                          prompt.includes("remember")
                        )
                          type = "reminder"
                        else if (
                          prompt.includes("analyze") ||
                          prompt.includes("think")
                        )
                          type = "analysis"

                        types.set(type, (types.get(type) || 0) + 1)
                      })
                      return Array.from(types.entries()).map(
                        ([type, count]) => (
                          <span
                            key={type}
                            className="bg-primary/20 text-primary text-xs px-2 py-1 rounded-full border border-primary/30"
                          >
                            {type} ({count})
                          </span>
                        )
                      )
                    })()}
                  </div>
                </div>
              )}
            </div>
            <div className="neural-connection"></div>
            <div className="mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
              💡 This search explored your neural pathways for relevant memories
            </div>
          </div>
        </>
      )}
    </div>
  )
}
