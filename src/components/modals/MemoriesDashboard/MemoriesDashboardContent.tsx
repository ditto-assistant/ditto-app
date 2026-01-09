import { Brain, Loader2, Maximize2, RotateCcw, Target, X } from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { toast } from "sonner-solid"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetailsV1,
} from "@/api/kg"
import { Memory, searchMemoriesV4 } from "@/api/memories"
import { Button } from "@/components/ui/button"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth } from "@/hooks/useAuth"
import { createMemoryStats } from "@/hooks/useMemoryStats"
import MemoriesNetworkGraph from "./MemoriesNetworkGraph"
import SubjectsManagementView from "./SubjectsManagementView"
import "@/components/modals/MemoryNetwork.css"
import { useTopSubjectsMemories } from "@/hooks/useMemoriesSearch"
import { createMemoryCount } from "@/hooks/useMemoryCount"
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
  // IMPORTANT: Don't destructure - access properties directly to maintain reactivity
  const memoryStats = createMemoryStats(15)
  const { count: totalMemoryCount } = createMemoryCount()

  // Dashboard layout mode: 'compact' (subjects with mini-map) or 'fullscreen' (graph)
  const [dashboardLayoutMode, setDashboardLayoutMode] = createSignal<
    "compact" | "fullscreen"
  >("compact")

  let fitGraphRef: (() => void) | null = null

  // Extract subject texts for the cached hook
  const subjectTexts = createMemo(() =>
    memoryStats.topSubjects.slice(0, 10).map((s) => s.subject_text)
  )

  // Build fallback prompt for embedding search if not enough results
  const fallbackPrompt = createMemo(() => {
    if (memoryStats.topSubjects.length === 0) return undefined
    const subjectsList = memoryStats.topSubjects
      .slice(0, 10)
      .map(
        (subject) =>
          `• ${subject.subject_text} (${subject.pair_count} memories)`
      )
      .join("\n")
    return `Here are my most important memory subjects:\n\n${subjectsList}\n\nThese represent the key topics and themes in my conversations with you.`
  })

  // Use cached hook for top subjects memories (persisted in IndexedDB)
  // IMPORTANT: Don't destructure - access properties directly to maintain reactivity
  const topSubjectsResult = useTopSubjectsMemories(subjectTexts, fallbackPrompt)

  // Search state for manual searches
  const [searchState, setSearchState] = createSignal<{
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

  // Modal state
  const [showTopSubjectsModal, setShowTopSubjectsModal] = createSignal(false)
  const [showSearchQueryModal, setShowSearchQueryModal] = createSignal(false)

  // Derive network state from hooks and search state
  const networkState = createMemo<NetworkState>(() => {
    const currentSearchState = searchState()
    // If we have active search results, show those
    if (currentSearchState.searchTerm !== null) {
      return {
        memories: currentSearchState.memories,
        loading: currentSearchState.isSearching,
        loadingType: currentSearchState.isSearching
          ? ("search" as const)
          : null,
        error: currentSearchState.error,
        searchTerm: currentSearchState.searchTerm,
        isInitialLoad: false,
        pairDetails: currentSearchState.pairDetails,
        showTopSubjectsModal: showTopSubjectsModal(),
        showSearchQueryModal: showSearchQueryModal(),
      }
    }

    // Otherwise show top subjects data from cached hook
    // IMPORTANT: Access properties directly (not destructured) to maintain SolidJS reactivity
    return {
      memories: topSubjectsResult.data?.memories ?? [],
      loading: topSubjectsResult.isLoading || memoryStats.loading,
      loadingType: topSubjectsResult.isLoading ? ("initial" as const) : null,
      error: topSubjectsResult.isError
        ? topSubjectsResult.error
        : memoryStats.error,
      searchTerm: "Top Memory Subjects",
      isInitialLoad: topSubjectsResult.isLoading && !topSubjectsResult.data,
      pairDetails: topSubjectsResult.data?.pairDetails ?? {},
      showTopSubjectsModal: showTopSubjectsModal(),
      showSearchQueryModal: showSearchQueryModal(),
    }
  })
  const [viewMode, setViewMode] = createSignal<"cards" | "graph">("graph")

  // Handle view mode change - if switching to cards and not in fullscreen, go fullscreen first
  const handleViewModeChange = (mode: "cards" | "graph") => {
    if (mode === "cards" && dashboardLayoutMode() !== "fullscreen") {
      // Switch to fullscreen first, then set cards mode
      setDashboardLayoutMode("fullscreen")
      // Use setTimeout to ensure fullscreen mode is set before switching view mode
      setTimeout(() => {
        setViewMode("cards")
      }, 0)
    } else {
      setViewMode(mode)
    }
  }

  // Helper function to collect all pair IDs from memories
  const collectPairIds = (memories: Memory[]): string[] => {
    const ids = new Set<string>()
    const collectFromMemory = (memory: Memory) => {
      ids.add(memory.id)
      if (memory.children) {
        memory.children.forEach(collectFromMemory)
      }
    }
    memories.forEach(collectFromMemory)
    return Array.from(ids)
  }

  // Handle manual search - uses React Query caching via searchMemories
  const handleSearch = async (term: string) => {
    if (!user()?.uid) {
      toast.error("User not authenticated")
      return
    }

    try {
      // Set loading state
      setShowTopSubjectsModal(false)
      setSearchState((prev) => ({
        ...prev,
        isSearching: true,
        searchTerm: term,
        error: null,
      }))

      // Fetch memories (cached by React Query via GET)
      const memoriesResponse = await searchMemoriesV4(user()!.uid, [term], {
        stripImages: false,
      })

      if (memoriesResponse.err) {
        throw new Error(memoriesResponse.err)
      }

      const memories = memoriesResponse.ok || []

      // Fetch pair details (cached by React Query via GET)
      const allPairIds = collectPairIds(memories)
      let pairDetails: Record<string, ComprehensivePairDetails> = {}

      if (allPairIds.length > 0) {
        const detailsResp = await getComprehensivePairDetailsV1({
          userID: user()!.uid,
          pairIDs: allPairIds,
        })
        if (detailsResp.ok) {
          pairDetails = detailsResp.ok
        }
      }

      setSearchState({
        isSearching: false,
        searchTerm: term,
        memories,
        pairDetails,
        error: null,
      })
    } catch (error) {
      console.error("Search error:", error)
      setSearchState((prev) => ({
        ...prev,
        isSearching: false,
        error: error instanceof Error ? error.message : "Search failed",
      }))
      toast.error("Search failed. Please try again.")
    }
  }

  // Handle subject click - search for that subject in the graph
  const handleSubjectClick = async (subject: Subject) => {
    // Go to fullscreen graph and search for the subject
    setDashboardLayoutMode("fullscreen")
    await handleSearch(subject.subject_text)
  }

  // Handle view pairs - show pairs for a subject
  const handleViewPairs = async (subject: Subject) => {
    // Go to fullscreen graph and search for the subject
    setDashboardLayoutMode("fullscreen")
    await handleSearch(subject.subject_text)
  }

  // Reset to top subjects view - instant since data is cached by React Query
  const resetToTopSubjects = () => {
    // Clear search state to show cached top subjects data
    setSearchState({
      isSearching: false,
      searchTerm: null,
      memories: [],
      pairDetails: {},
      error: null,
    })
    setShowTopSubjectsModal(false)
    setShowSearchQueryModal(false)

    // Trigger fit after state update
    setTimeout(() => {
      fitGraphRef?.()
    }, 100)
  }

  // Handle neural subject click to run as query (from modal)
  const handleNeuralSubjectClick = async (subjectText: string) => {
    // Close the modal first
    setShowTopSubjectsModal(false)

    // Call the search handler directly with the subject text
    await handleSearch(subjectText)
  }

  // Handle root node click to show appropriate modal
  const handleRootNodeClick = () => {
    if (networkState().searchTerm === "Top Memory Subjects") {
      // Show top subjects modal for initial view
      setShowTopSubjectsModal(true)
    } else {
      // Show search query modal for search results
      setShowSearchQueryModal(true)
    }
  }

  // Format count for display
  const formatCount = (count: number): string => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
    return count.toString()
  }

  // Memoize rootNodeConfig to prevent unnecessary re-renders
  const rootNodeConfig = createMemo(() => {
    const state = networkState()
    return {
      id:
        state.searchTerm === "Top Memory Subjects"
          ? "top-subjects-node"
          : "search-query-node",
      label: state.searchTerm,
      title: `Your search: ${state.searchTerm}`,
      isQueryNode: true,
      color: "#7289da",
      // Add search-specific data for the root node modal
      searchData: {
        searchTerm: state.searchTerm,
        resultCount: state.memories.length,
        timestamp: new Date().toISOString(),
      },
    }
  })

  // Use Show for reactive rendering based on layout mode
  return (
    <Show
      when={dashboardLayoutMode() === "compact"}
      fallback={
        <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
          {/* Header with back button */}
          <div class="flex items-center justify-between p-3 border-b border-border">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDashboardLayoutMode("compact")
                // Reset to graph view when going back to subjects
                setViewMode("graph")
              }}
              class="gap-2"
            >
              <X class="h-4 w-4" />
              Close Graph
            </Button>
            <h2 class="text-sm font-semibold text-muted-foreground">
              Memory Network
            </h2>
            <Button
              variant="ghost"
              size="sm"
              onClick={resetToTopSubjects}
              class="gap-2"
              disabled={networkState().searchTerm === "Top Memory Subjects"}
            >
              <RotateCcw class="h-4 w-4" />
              Reset
            </Button>
          </div>

          {/* Network Visualization */}
          <div class="flex-1 relative overflow-hidden">
            <Show when={memoryStats.loading || networkState().isInitialLoad}>
              <div class="neural-dashboard-loading absolute inset-0 flex flex-col items-center justify-center z-30">
                <div class="flex flex-col items-center gap-4 text-center max-w-md p-8">
                  <div class="relative">
                    <Brain class="h-16 w-16 text-primary neural-pulse" />
                    <div class="absolute inset-0 rounded-full border-2 border-primary/30 animate-ping" />
                    <div
                      class="absolute inset-0 rounded-full border-2 border-secondary/20 animate-ping"
                      style={{ "animation-delay": "0.5s" }}
                    />
                  </div>
                  <div class="space-y-2">
                    <h3 class="text-xl font-semibold text-foreground neural-glow">
                      Initializing Memory Network
                    </h3>
                    <p class="text-muted-foreground">
                      Loading your memory subjects and building the knowledge
                      graph...
                    </p>
                    <div class="neural-connection" />
                  </div>
                  <LoadingSpinner size={24} inline={true} />
                </div>
              </div>
            </Show>
            <Show
              when={
                !memoryStats.loading &&
                !networkState().isInitialLoad &&
                (memoryStats.error || networkState().error)
              }
            >
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
                <div class="max-w-md space-y-4">
                  <div class="w-16 h-16 rounded-full bg-destructive/20 flex items-center justify-center mx-auto neural-glow">
                    <Target class="h-8 w-8 text-destructive" />
                  </div>
                  <h3 class="text-xl font-semibold neural-glow">
                    Unable to Load Network
                  </h3>
                  <p class="text-muted-foreground">
                    {memoryStats.error || networkState().error}
                  </p>
                  <div class="neural-connection" />
                  <Button
                    onClick={resetToTopSubjects}
                    variant="outline"
                    class="neural-dashboard-button"
                  >
                    Try Again
                  </Button>
                </div>
              </div>
            </Show>
            <Show
              when={
                !memoryStats.loading &&
                !networkState().isInitialLoad &&
                !memoryStats.error &&
                !networkState().error &&
                networkState().memories.length === 0 &&
                !networkState().loading
              }
            >
              <div class="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
                <div class="max-w-md space-y-4">
                  <Brain class="h-16 w-16 text-muted-foreground mx-auto neural-pulse" />
                  <h3 class="text-xl font-semibold neural-glow">
                    No Neural Pathways Found
                  </h3>
                  <p class="text-muted-foreground">
                    No memories match your search. Try a different term or
                    return to your top subjects.
                  </p>
                  <div class="neural-connection" />
                  <Button
                    onClick={resetToTopSubjects}
                    variant="outline"
                    class="neural-dashboard-button"
                  >
                    <RotateCcw class="h-4 w-4 mr-2" />
                    Reset to Top Subjects
                  </Button>
                </div>
              </div>
            </Show>
            <Show
              when={
                !memoryStats.loading &&
                !networkState().isInitialLoad &&
                !memoryStats.error &&
                !networkState().error &&
                (networkState().memories.length > 0 || networkState().loading)
              }
            >
              <>
                {/* Loading overlay for searches */}
                <Show when={networkState().loading}>
                  <div class="neural-dashboard-loading absolute inset-0 bg-background/80 backdrop-blur-sm z-30 flex items-center justify-center">
                    <div class="flex flex-col items-center gap-3">
                      <Loader2 class="h-8 w-8 animate-spin text-primary neural-glow" />
                      <p class="text-sm text-muted-foreground">
                        {networkState().loadingType === "search"
                          ? "Searching neural pathways..."
                          : networkState().loadingType === "reset"
                            ? "Loading top subjects..."
                            : "Loading memory network..."}
                      </p>
                      <div class="neural-connection w-32" />
                    </div>
                  </div>
                </Show>

                {/* Network Graph with integrated controls - hidden during loading */}
                <Show when={!networkState().loading}>
                  <MemoriesNetworkGraph
                    memories={networkState().memories}
                    rootNodeConfig={rootNodeConfig()}
                    pairDetails={networkState().pairDetails}
                    onRootNodeClick={handleRootNodeClick}
                    viewMode={viewMode()}
                    onViewModeChange={handleViewModeChange}
                    showCardViewControls={false}
                    context="widescreen"
                    onSearch={handleSearch}
                    onReset={resetToTopSubjects}
                    searchLoading={networkState().loading}
                    defaultShowLegend={false}
                    defaultShowNeuralActivity={false}
                  />
                </Show>
              </>
            </Show>
          </div>

          {/* Top Subjects Modal */}
          <Show
            when={showTopSubjectsModal() && memoryStats.topSubjects.length > 0}
          >
            <>
              {/* Backdrop */}
              <div
                class="fixed inset-0 z-[99] bg-black/30"
                onClick={() => setShowTopSubjectsModal(false)}
              />
              <div
                class="neural-dashboard-legend fixed z-[100] bg-background/95 border border-border/50 rounded-lg p-4 shadow-lg"
                style={{
                  top: "50%",
                  left: "50%",
                  transform: "translate(-50%, -50%)",
                  position: "fixed",
                  width: "min(90vw, 420px)",
                  "max-width": "90vw",
                  "max-height": "80vh",
                  margin: 0,
                  visibility: "visible",
                  opacity: 1,
                  "margin-left": 0,
                  "margin-right": 0,
                  "box-sizing": "border-box",
                }}
              >
                <div class="flex items-center justify-between mb-3">
                  <h4 class="font-semibold text-sm text-primary flex items-center gap-2 neural-glow">
                    <Brain class="h-4 w-4 neural-pulse" />
                    Top Neural Subjects
                  </h4>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowTopSubjectsModal(false)}
                    class="h-6 w-6 p-0 text-muted-foreground hover:text-foreground neural-glow"
                  >
                    ×
                  </Button>
                </div>
                <div class="space-y-2 max-h-60 overflow-y-auto">
                  <For each={memoryStats.topSubjects.slice(0, 8)}>
                    {(subject) => (
                      <button
                        onClick={() =>
                          handleNeuralSubjectClick(subject.subject_text)
                        }
                        class="neural-dashboard-legend-item flex items-center justify-between text-xs bg-muted/50 rounded-md px-2 py-1.5 transition-all hover:bg-muted/70 hover:bg-primary/10 cursor-pointer w-full text-left border border-transparent hover:border-primary/30"
                      >
                        <span class="font-medium text-foreground truncate flex-1 mr-2">
                          {subject.subject_text}
                        </span>
                        <span class="text-muted-foreground font-mono neural-glow">
                          {subject.pair_count}
                        </span>
                      </button>
                    )}
                  </For>
                </div>
                <div class="neural-connection"></div>
                <div class="mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
                  Neural pathways connecting{" "}
                  <span class="neural-glow font-medium">
                    {formatCount(totalMemoryCount)}
                  </span>{" "}
                  memories
                </div>
                <p class="text-xs text-muted-foreground/80 mt-2 italic">
                  Click any subject to explore its memories
                </p>
              </div>
            </>
          </Show>

          {/* Search Query Modal */}
          <Show when={showSearchQueryModal()}>
            <>
              {/* Backdrop */}
              <div
                class="fixed inset-0 z-[99] bg-black/30"
                onClick={() => setShowSearchQueryModal(false)}
              />
              <div
                class="neural-dashboard-legend fixed z-[100] bg-background/95 border border-border/50 rounded-lg p-4 shadow-lg"
                style={{
                  top: "50%",
                  left: "50%",
                  transform: "translate(-50%, -50%)",
                  position: "fixed",
                  width: "min(90vw, 420px)",
                  "max-width": "90vw",
                  "max-height": "80vh",
                  margin: 0,
                  visibility: "visible",
                  opacity: 1,
                  "margin-left": 0,
                  "margin-right": 0,
                  "box-sizing": "border-box",
                }}
              >
                <div class="flex items-center justify-between mb-3">
                  <h4 class="font-semibold text-sm text-primary flex items-center gap-2 neural-glow">
                    <Target class="h-4 w-4 neural-pulse" />
                    Search Query Details
                  </h4>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowSearchQueryModal(false)}
                    class="h-6 w-6 p-0 text-muted-foreground hover:text-foreground neural-glow"
                  >
                    ×
                  </Button>
                </div>
                <div class="space-y-3">
                  <div class="bg-primary/10 border border-primary/30 rounded-lg p-3">
                    <h5 class="font-medium text-primary mb-2">Search Query</h5>
                    <p class="text-sm text-foreground">
                      &ldquo;{networkState().searchTerm}&rdquo;
                    </p>
                  </div>
                  <div class="grid grid-cols-2 gap-3 text-sm">
                    <div class="bg-muted/50 rounded-lg p-3">
                      <span class="text-muted-foreground block">
                        Results Found
                      </span>
                      <span class="font-semibold text-foreground">
                        {networkState().memories.length} memories
                      </span>
                    </div>
                    <div class="bg-muted/50 rounded-lg p-3">
                      <span class="text-muted-foreground block">
                        Search Time
                      </span>
                      <span class="font-semibold text-foreground">
                        {new Date().toLocaleTimeString()}
                      </span>
                    </div>
                  </div>
                  <Show when={networkState().memories.length > 0}>
                    <div class="bg-muted/50 rounded-lg p-3">
                      <h5 class="font-medium text-foreground mb-2">
                        Memory Types Found
                      </h5>
                      <div class="flex flex-wrap gap-2">
                        {(() => {
                          const types = new Map<string, number>()
                          networkState().memories.forEach((memory) => {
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
                          return (
                            <For each={Array.from(types.entries())}>
                              {([type, count]) => (
                                <span class="bg-primary/20 text-primary text-xs px-2 py-1 rounded-full border border-primary/30">
                                  {type} ({count})
                                </span>
                              )}
                            </For>
                          )
                        })()}
                      </div>
                    </div>
                  </Show>
                </div>
                <div class="neural-connection"></div>
                <div class="mt-3 pt-3 border-t border-border/50 text-xs text-muted-foreground">
                  This search explored your neural pathways for relevant
                  memories
                </div>
              </div>
            </>
          </Show>
        </div>
      }
    >
      {/* Compact mode: subjects management view with docked mini-map */}
      <div class="flex flex-col h-full bg-background relative memory-dashboard-with-minimap">
        {/* Subjects list - with padding to avoid minimap */}
        <SubjectsManagementView
          onSubjectClick={handleSubjectClick}
          onOpenGraph={() => {
            setDashboardLayoutMode("fullscreen")
          }}
          onViewPairs={handleViewPairs}
        />

        {/* Docked Mini-Map - positioned absolutely but content avoids it */}
        <div class="memory-minimap-docked">
          <Show when={networkState().loading && networkState().isInitialLoad}>
            <div class="memory-minimap-loading">
              <LoadingSpinner size={18} inline={true} />
            </div>
          </Show>
          <Show when={!networkState().loading && networkState().error}>
            <div class="memory-minimap-error">
              <Target class="h-4 w-4 text-destructive" />
            </div>
          </Show>
          <Show
            when={
              !networkState().loading &&
              !networkState().error &&
              networkState().memories.length === 0
            }
          >
            <div class="memory-minimap-empty">
              <Brain class="h-5 w-5 text-muted-foreground opacity-50" />
            </div>
          </Show>
          <Show
            when={
              !networkState().loading &&
              !networkState().error &&
              networkState().memories.length > 0
            }
          >
            <div class="memory-minimap-graph">
              <MemoriesNetworkGraph
                memories={networkState().memories}
                rootNodeConfig={rootNodeConfig()}
                pairDetails={networkState().pairDetails}
                onRootNodeClick={handleRootNodeClick}
                viewMode="graph"
                onViewModeChange={handleViewModeChange}
                showCardViewControls={false}
                context="minimap"
                onSearch={handleSearch}
                onReset={resetToTopSubjects}
                searchLoading={networkState().loading}
                defaultShowLegend={false}
                defaultShowNeuralActivity={false}
                onFitReady={(fitFn) => {
                  fitGraphRef = fitFn
                }}
              />
            </div>
          </Show>

          {/* Expand Button Overlay */}
          <button
            class="memory-minimap-expand"
            onClick={() => setDashboardLayoutMode("fullscreen")}
            title="Full Graph"
          >
            <Maximize2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </Show>
  )
}
