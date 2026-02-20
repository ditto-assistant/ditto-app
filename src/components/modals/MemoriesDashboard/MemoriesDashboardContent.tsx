import {
  Brain,
  ExternalLink,
  Loader2,
  Maximize2,
  RotateCcw,
  Target,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Setter,
  Show,
  Switch,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { ComprehensivePairDetails } from "@/api/kg"
import {
  ExternalMemory,
  Memory,
  searchMemoriesWithDetails,
} from "@/api/memories"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useAuth } from "@/hooks/useAuth"
import { useMemoryCount } from "@/hooks/useMemoryCount"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { clearActiveSubject, getActiveSubject } from "@/hooks/useSubjectViewer"
import { getMemoryText } from "@/lib/memory-utils"
import { Subject } from "@/types/common"
import ExternalMemoryCard from "./ExternalMemoryCard"
import MemoriesNetworkGraph from "./MemoriesNetworkGraph"
import SubjectsManagementView from "./SubjectsManagementView"
import "@/components/modals/MemoryNetwork.css"

interface NetworkState {
  memories: Memory[]
  externalMemories: ExternalMemory[]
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
  getDashboardLayoutMode: () => "compact" | "fullscreen"
  setDashboardLayoutMode: Setter<"compact" | "fullscreen">
  /** Optional root memory for viewing a specific memory's network (from "Show Memories" on a message) */
  rootMemory?: Memory | null
}

export default function MemoriesDashboardContent(
  props: MemoriesDashboardContentProps
) {
  const { user } = useAuth()
  const { count: totalMemoryCount } = useMemoryCount()
  // Use optional mode since MemoriesDashboardContent renders inside ModalProvider's
  // ErrorBoundary. Without optional: true, if context is somehow unavailable the
  // throw is caught by ErrorBoundary and shows "Failed to Load Modal".
  const memoryNetworkContext = useMemoryNetwork({ optional: true })

  let fitGraphRef: (() => void) | null = null

  // Check if we're in root memory mode (viewing a specific memory's network)
  const isRootMemoryMode = createMemo(() => props.rootMemory != null)

  // Use subject graph hook with full Memory objects (only when not in root memory mode)
  const subjectGraphResult = useSubjectGraph(7)

  // Use full Memory objects directly from the response
  const graphMemories = createMemo((): Memory[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []
    return data.memories
  })

  // Use pair details directly from the response (already has timestampFormatted)
  const graphPairDetails = createMemo(
    (): Record<string, ComprehensivePairDetails> => {
      if (subjectGraphResult.isLoading) return {}
      const data = subjectGraphResult.data
      if (!data) return {}
      return data.details
    }
  )

  // Get external memories from graph data
  const graphExternalMemories = createMemo((): ExternalMemory[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []
    return data.externalMemories ?? []
  })

  // Get top subjects from graph data for the modal
  const topSubjects = createMemo((): Subject[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []

    return data.subjects.map((s) => ({
      id: s.id,
      subjectText: s.title,
      pairCount: s.pairCount,
      isKeySubject: s.pairCount >= 3,
      description: "",
    }))
  })

  // Search state for manual searches
  type SearchState = {
    isSearching: boolean
    searchTerm: string | null
    memories: Memory[]
    externalMemories: ExternalMemory[]
    pairDetails: Record<string, ComprehensivePairDetails>
    error: string | null
  }

  const [searchState, setSearchState] = createStore<SearchState>({
    isSearching: false,
    searchTerm: null,
    memories: [],
    externalMemories: [],
    pairDetails: {},
    error: null,
  })

  // Modal state
  const [showTopSubjectsModal, setShowTopSubjectsModal] = createSignal(false)
  const [showSearchQueryModal, setShowSearchQueryModal] = createSignal(false)

  // Derive network state from hooks and search state
  const networkState = createMemo<NetworkState>(() => {
    // If in root memory mode, use data from memoryNetworkContext
    if (isRootMemoryMode()) {
      return {
        memories: memoryNetworkContext.memories(),
        externalMemories: [],
        loading: memoryNetworkContext.loading(),
        loadingType: memoryNetworkContext.loading()
          ? ("initial" as const)
          : null,
        error: null, // Errors are handled by toast in the context
        searchTerm: "", // Not used in root memory mode
        isInitialLoad:
          memoryNetworkContext.loading() &&
          memoryNetworkContext.memories().length === 0,
        pairDetails: memoryNetworkContext.pairDetails(),
        showTopSubjectsModal: false,
        showSearchQueryModal: false,
      }
    }

    // If we have active search results, show those
    if (searchState.searchTerm !== null) {
      return {
        memories: searchState.memories,
        externalMemories: searchState.externalMemories,
        loading: searchState.isSearching,
        loadingType: searchState.isSearching ? ("search" as const) : null,
        error: searchState.error,
        searchTerm: searchState.searchTerm,
        isInitialLoad: false,
        pairDetails: searchState.pairDetails,
        showTopSubjectsModal: showTopSubjectsModal(),
        showSearchQueryModal: showSearchQueryModal(),
      }
    }

    // Otherwise show lightweight graph data (single API call, no waterfall!)
    return {
      memories: graphMemories(),
      externalMemories: graphExternalMemories(),
      loading: subjectGraphResult.isLoading,
      loadingType: subjectGraphResult.isLoading ? ("initial" as const) : null,
      error: subjectGraphResult.error,
      searchTerm: "Top Memory Subjects",
      isInitialLoad: subjectGraphResult.isLoading && !subjectGraphResult.data,
      pairDetails: graphPairDetails(),
      showTopSubjectsModal: showTopSubjectsModal(),
      showSearchQueryModal: showSearchQueryModal(),
    }
  })
  const [viewMode, setViewMode] = createSignal<"cards" | "graph">("graph")

  // Handle view mode change - if switching to cards and not in fullscreen, go fullscreen first
  const handleViewModeChange = (mode: "cards" | "graph") => {
    if (mode === "cards" && props.getDashboardLayoutMode() !== "fullscreen") {
      // Switch to fullscreen first, then set cards mode
      props.setDashboardLayoutMode("fullscreen")
      // Use setTimeout to ensure fullscreen mode is set before switching view mode
      setTimeout(() => {
        setViewMode("cards")
      }, 0)
    } else {
      setViewMode(mode)
    }
  }

  // Handle manual search - single combined API call with full Memory objects
  const handleSearch = async (term: string) => {
    if (!user()?.uid) {
      toast.error("User not authenticated")
      return
    }

    try {
      // Set loading state
      setShowTopSubjectsModal(false)
      setSearchState({
        isSearching: true,
        searchTerm: term,
        error: null,
      })

      // Single combined API call - returns full Memory objects, pair details, and external memories
      const result = await searchMemoriesWithDetails([term])
      setSearchState({
        isSearching: false,
        searchTerm: term,
        memories: result.memories,
        externalMemories: result.externalMemories ?? [],
        pairDetails: result.details,
        error: null,
      })
    } catch (error) {
      console.error("Search error:", error)
      setSearchState({
        isSearching: false,
        error: error instanceof Error ? error.message : "Search failed",
      })
      toast.error("Search failed. Please try again.")
    }
  }

  // Watch for active subject from useSubjectViewer (e.g., subject link clicks)
  // SubjectLinkHandler atomically promotes pendingSubject -> activeSubject,
  // so this effect only tracks activeSubject (no risk of recursive cascades).
  createEffect(() => {
    const active = getActiveSubject()
    if (active) {
      clearActiveSubject()
      props.setDashboardLayoutMode("fullscreen")
      handleSearch(active.name)
    }
  })

  // Handle subject click - search for that subject in the graph
  const handleSubjectClick = async (subject: Subject) => {
    // Go to fullscreen graph and search for the subject
    props.setDashboardLayoutMode("fullscreen")
    await handleSearch(subject.subjectText)
  }

  // Handle view pairs - show pairs for a subject
  const handleViewPairs = async (subject: Subject) => {
    // Go to fullscreen graph and search for the subject
    props.setDashboardLayoutMode("fullscreen")
    await handleSearch(subject.subjectText)
  }

  // Reset to top subjects view - instant since data is cached by React Query
  const resetToTopSubjects = () => {
    // Clear search state to show cached top subjects data
    setSearchState({
      isSearching: false,
      searchTerm: null,
      memories: [],
      externalMemories: [],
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
    // Root memory mode - show the memory as a red root node (like old memoryNetwork modal)
    if (isRootMemoryMode() && props.rootMemory) {
      const { prompt } = getMemoryText(props.rootMemory)

      // Clean prompt text by replacing markdown image syntax with emoji
      let cleanPrompt = prompt || ""
      if (
        cleanPrompt.includes("![") &&
        cleanPrompt.includes("](") &&
        cleanPrompt.includes(")")
      ) {
        cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
      }

      return {
        id: props.rootMemory.id || "root-memory-node",
        label: cleanPrompt
          ? cleanPrompt.substring(0, 30) +
            (cleanPrompt.length > 30 ? "..." : "")
          : "Memory",
        title: cleanPrompt
          ? `Central Memory: ${cleanPrompt}`
          : "Central Memory: N/A",
        isQueryNode: false,
        originalMemory: props.rootMemory,
        color: "#FF5733", // Red for root memory mode
      }
    }

    // Normal mode - blue root node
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

  // Create reactive accessor for layout mode comparison
  const isCompactMode = createMemo(
    () => props.getDashboardLayoutMode() === "compact"
  )

  // Use Show for reactive rendering based on layout mode
  return (
    <Show
      when={isCompactMode()}
      fallback={
        <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
          {/* Network Visualization - Using Switch/Match for mutually exclusive states */}
          <div class="flex-1 relative overflow-hidden">
            <Switch>
              {/* Loading state */}
              <Match
                when={
                  subjectGraphResult.isLoading || networkState().isInitialLoad
                }
              >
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
              </Match>

              {/* Error state */}
              <Match when={subjectGraphResult.error || networkState().error}>
                <div class="absolute inset-0 flex flex-col items-center justify-center text-center p-8">
                  <ErrorState
                    class="max-w-md"
                    icon={<Target class="h-8 w-8 text-destructive" />}
                    title="Unable to Load Network"
                    message={
                      subjectGraphResult.error ||
                      networkState().error ||
                      "An unknown error occurred"
                    }
                    onRetry={resetToTopSubjects}
                    retryLabel="Try Again"
                  />
                </div>
              </Match>

              {/* Empty state - no memories */}
              <Match
                when={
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
              </Match>

              {/* Success state - has data */}
              <Match
                when={
                  networkState().memories.length > 0 || networkState().loading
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

                  {/* Network Graph with integrated controls */}
                  <Show when={!networkState().loading}>
                    <MemoriesNetworkGraph
                      memories={networkState().memories}
                      rootNodeConfig={rootNodeConfig()}
                      pairDetails={networkState().pairDetails}
                      onRootNodeClick={
                        isRootMemoryMode() ? undefined : handleRootNodeClick
                      }
                      viewMode={viewMode()}
                      onViewModeChange={handleViewModeChange}
                      showCardViewControls={false}
                      // In root memory mode, disable search/reset since user is focused on a specific memory
                      context={isRootMemoryMode() ? "chatfeed" : undefined}
                      onSearch={isRootMemoryMode() ? undefined : handleSearch}
                      onReset={
                        isRootMemoryMode() ? undefined : resetToTopSubjects
                      }
                      searchLoading={networkState().loading}
                      defaultShowLegend={false}
                      defaultShowNeuralActivity={false}
                    />
                  </Show>

                  {/* External Memories Section */}
                  <Show when={networkState().externalMemories.length > 0}>
                    <div class="absolute bottom-0 left-0 right-0 z-20 bg-background/95 backdrop-blur-sm border-t border-border/50 max-h-[40%] overflow-y-auto">
                      <div class="p-3">
                        <h4 class="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <ExternalLink class="h-3 w-3" />
                          External Memories (
                          {networkState().externalMemories.length})
                        </h4>
                        <div class="space-y-2">
                          <For each={networkState().externalMemories}>
                            {(extMem) => <ExternalMemoryCard memory={extMem} />}
                          </For>
                        </div>
                      </div>
                    </div>
                  </Show>
                </>
              </Match>
            </Switch>
          </div>

          {/* Top Subjects Modal */}
          <Show when={showTopSubjectsModal() && topSubjects().length > 0}>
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
                  <For each={topSubjects().slice(0, 8)}>
                    {(subject) => (
                      <button
                        onClick={() =>
                          handleNeuralSubjectClick(subject.subjectText)
                        }
                        class="neural-dashboard-legend-item flex items-center justify-between text-xs bg-muted/50 rounded-md px-2 py-1.5 transition-all hover:bg-muted/70 hover:bg-primary/10 cursor-pointer w-full text-left border border-transparent hover:border-primary/30"
                      >
                        <span class="font-medium text-foreground truncate flex-1 mr-2">
                          {subject.subjectText}
                        </span>
                        <span class="text-muted-foreground font-mono neural-glow">
                          {subject.pairCount}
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
                            const { prompt } = getMemoryText(memory)
                            const promptLower = prompt.toLowerCase()
                            let type = "thought"
                            if (promptLower.includes("?")) type = "question"
                            else if (
                              promptLower.includes("create") ||
                              promptLower.includes("make") ||
                              promptLower.includes("generate")
                            )
                              type = "creative"
                            else if (
                              promptLower.includes("remind") ||
                              promptLower.includes("remember")
                            )
                              type = "reminder"
                            else if (
                              promptLower.includes("analyze") ||
                              promptLower.includes("think")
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
            props.setDashboardLayoutMode("fullscreen")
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
            onClick={() => props.setDashboardLayoutMode("fullscreen")}
            title="Full Graph"
          >
            <Maximize2 class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </Show>
  )
}
