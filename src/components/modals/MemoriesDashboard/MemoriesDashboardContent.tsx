import {
  ArrowLeft,
  Brain,
  Loader2,
  MessageSquare,
  Network,
  Search,
  Target,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  Setter,
  Show,
  Switch,
} from "solid-js"
import {
  ComprehensivePairDetails,
  getComprehensivePairDetails,
  getPairIdsBySubjectId,
} from "@/api/kg"
import { Memory, searchMemoriesWithDetails } from "@/api/memories"
import { Button } from "@/components/ui/button"
import ErrorState from "@/components/ui/ErrorState"
import { Input } from "@/components/ui/input"
import { LoadingSpinner } from "@/components/ui/loading/LoadingSpinner"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import { useSubjectGraph } from "@/hooks/useSubjectGraph"
import { ModalId, useModal } from "@/hooks/useModal"
import { clearActiveSubject, getActiveSubject } from "@/hooks/useSubjectViewer"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { track } from "@/lib/analytics"
import { getMemoryText, memoryFromPairDetails } from "@/lib/memory-utils"
import { Subject } from "@/types/common"
import ExternalMemoriesView from "./ExternalMemoriesView"
import MemoriesNetworkGraph from "./MemoriesNetworkGraph"
import MemoryDashboardHome from "./MemoryDashboardHome"
import SubjectProfileView from "./SubjectProfileView"
import SubjectsManagementView from "./SubjectsManagementView"
import UnifiedSearchResults from "./UnifiedSearchResults"
import "@/components/modals/MemoryNetwork.css"

export type DashboardView =
  | { type: "home" }
  | { type: "search"; term: string }
  | { type: "subject-profile"; subject: Subject }
  | { type: "subject-graph"; subject: Subject }
  | { type: "graph" }
  | { type: "top-graph" }
  | { type: "subjects" }
  | { type: "external-memories" }

interface MemoriesDashboardContentProps {
  currentView: DashboardView
  setCurrentView: Setter<DashboardView>
  /** Optional root memory for viewing a specific memory's network */
  rootMemory?: Memory | null
  /** Context for sizing adjustments */
  context?: "modal" | "sidebar"
}

export default function MemoriesDashboardContent(
  props: MemoriesDashboardContentProps
) {
  const memoryNetworkContext = useMemoryNetwork({ optional: true })
  const subjectGraphResult = useSubjectGraph(4)
  const unifiedSearch = useUnifiedMemorySearch()
  const { createCloseHandler } = useModal()
  const closeMemoriesModal = createCloseHandler(ModalId.memories)

  // Search input state (separate from view to preserve input across navigation)
  const [searchInput, setSearchInput] = createSignal("")
  let searchTimeoutRef: ReturnType<typeof setTimeout> | null = null

  // Check if we're in root memory mode
  const isRootMemoryMode = createMemo(() => props.rootMemory != null)

  // Derive data from subjectGraph for the home view
  const graphMemories = createMemo(() => {
    if (subjectGraphResult.isLoading) return []
    return subjectGraphResult.data?.memories ?? []
  })

  const graphPairDetails = createMemo(() => {
    if (subjectGraphResult.isLoading) return {}
    return subjectGraphResult.data?.details ?? {}
  })

  const graphExternalMemories = createMemo(() => {
    if (subjectGraphResult.isLoading) return []
    return subjectGraphResult.data?.externalMemories ?? []
  })

  const topSubjects = createMemo((): Subject[] => {
    if (subjectGraphResult.isLoading) return []
    const data = subjectGraphResult.data
    if (!data) return []
    return data.subjects.map((s) => ({
      id: s.id,
      subjectText: s.title,
      pairCount: s.pairCount,
      isKeySubject: s.pairCount >= 3,
      description: s.description ?? "",
    }))
  })

  // Watch for active subject from useSubjectViewer (e.g., subject link clicks)
  createEffect(() => {
    const active = getActiveSubject()
    if (active) {
      clearActiveSubject()
      // Navigate to subject profile instead of graph search
      const subject: Subject = {
        id: active.id ?? "",
        subjectText: active.name,
        description: active.description ?? "",
        pairCount: 0,
      }
      props.setCurrentView({ type: "subject-profile", subject })
    }
  })

  // Debounced search
  const handleSearchInput = (value: string) => {
    setSearchInput(value)

    if (searchTimeoutRef) {
      clearTimeout(searchTimeoutRef)
    }

    if (value.trim()) {
      searchTimeoutRef = setTimeout(() => {
        track("memories", { action: "search" })
        unifiedSearch.search(value.trim())
        props.setCurrentView({ type: "search", term: value.trim() })
      }, 300)
    } else {
      unifiedSearch.clear()
      props.setCurrentView({ type: "home" })
    }
  }

  const handleSubjectClick = (subject: Subject) => {
    track("memories", { action: "view_subject" })
    props.setCurrentView({ type: "subject-profile", subject })
  }

  const handleSubjectTextClick = (subjectText: string) => {
    // Try to find the subject ID from loaded data (pair details, top subjects)
    let subjectId = ""
    // Search in pair details (graph or search results)
    const allDetails = {
      ...graphPairDetails(),
      ...subjectGraphDetails(),
    }
    for (const detail of Object.values(allDetails)) {
      const match = detail.subjects?.find((s) => s.subjectText === subjectText)
      if (match?.id) {
        subjectId = match.id
        break
      }
    }
    // Search in top subjects
    if (!subjectId) {
      const match = topSubjects().find((s) => s.subjectText === subjectText)
      if (match?.id) subjectId = match.id
    }
    const subject: Subject = {
      id: subjectId,
      subjectText,
      description:
        topSubjects().find((s) => s.subjectText === subjectText)?.description ??
        Object.values(allDetails)
          .flatMap((detail) => detail.subjects ?? [])
          .find((subject) => subject.subjectText === subjectText)
          ?.description ??
        "",
      pairCount: 0,
    }
    props.setCurrentView({ type: "subject-profile", subject })
  }

  const handleMemoryClick = (memory: Memory) => {
    setPendingMemory(memory)
  }

  const handleGraphClick = (memory: Memory) => {
    memoryNetworkContext.showMemoryNetwork(memory)
  }

  // Subject graph state — loaded when viewing a subject's graph
  const [subjectGraphMemories, setSubjectGraphMemories] = createSignal<
    Memory[]
  >([])
  const [subjectGraphDetails, setSubjectGraphDetails] = createSignal<
    Record<string, ComprehensivePairDetails>
  >({})
  const [subjectGraphLoading, setSubjectGraphLoading] = createSignal(false)

  const handleSubjectGraph = (subject: Subject) => {
    props.setCurrentView({ type: "subject-graph", subject })
  }

  // Fetch memories when subject-graph view is activated (from any source)
  createEffect(() => {
    const view = props.currentView
    if (view.type === "subject-graph") {
      const subject = (view as { type: "subject-graph"; subject: Subject })
        .subject
      setSubjectGraphLoading(true)
      setSubjectGraphMemories([])

      const fetchGraph = async () => {
        // Try pair-based approach first for complete data
        if (subject.id) {
          const pairResult = await getPairIdsBySubjectId(subject.id)
          if (pairResult.ok && pairResult.ok.pairIds.length > 0) {
            // Limit to 20 for graph readability
            const pairIds = pairResult.ok.pairIds.slice(0, 20)
            const detailsResult = await getComprehensivePairDetails({
              pairIDs: pairIds,
            })
            const details: Record<string, ComprehensivePairDetails> =
              detailsResult.ok || {}
            const memories = pairIds
              .map((id): Memory | null => {
                const d = details[id]
                if (!d) return null
                return memoryFromPairDetails(id, d)
              })
              .filter((m): m is Memory => m !== null)
            setSubjectGraphMemories(memories)
            setSubjectGraphDetails(details)
            return
          }
        }
        // Fallback: semantic search
        const query = subject.description
          ? `${subject.subjectText} ${subject.description}`
          : subject.subjectText
        const result = await searchMemoriesWithDetails([query])
        setSubjectGraphMemories(result.memories)
        setSubjectGraphDetails(result.details)
      }

      fetchGraph()
        .catch(() => {
          setSubjectGraphMemories([])
          setSubjectGraphDetails({})
        })
        .finally(() => setSubjectGraphLoading(false))
    }
  })

  // Default root node config for top subjects graph (narrow screen)
  const defaultRootNodeConfig = () => ({
    id: "top-memories-root",
    label: "Top Subjects",
    title: "Top Subjects",
    isQueryNode: false,
    color: "#d14d4d", // Muted construction paper red for center
  })

  const handleRootNodeClick = () => {
    props.setCurrentView({ type: "subjects" })
  }

  // Root node config for graph view (when in root memory mode)
  const rootNodeConfig = createMemo(() => {
    if (!isRootMemoryMode() || !props.rootMemory) return null
    const { prompt } = getMemoryText(props.rootMemory)
    let cleanPrompt = prompt || ""
    if (
      cleanPrompt.includes("![") &&
      cleanPrompt.includes("](") &&
      cleanPrompt.includes(")")
    ) {
      cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "[image]")
    }
    return {
      id: props.rootMemory.id || "root-memory-node",
      label: cleanPrompt
        ? cleanPrompt.substring(0, 30) + (cleanPrompt.length > 30 ? "..." : "")
        : "Memory",
      title: cleanPrompt
        ? `Central Memory: ${cleanPrompt}`
        : "Central Memory: N/A",
      isQueryNode: false,
      originalMemory: props.rootMemory,
      color: "#FF5733",
    }
  })

  return (
    <div class="flex flex-col h-full bg-background text-foreground overflow-hidden">
      {/* Unified Search Bar - hidden in graph/subjects views */}
      <Show
        when={
          props.currentView.type !== "graph" &&
          props.currentView.type !== "top-graph" &&
          props.currentView.type !== "subject-graph" &&
          props.currentView.type !== "subjects" &&
          props.currentView.type !== "external-memories"
        }
      >
        <div class="px-4 py-3 border-b border-border/50 flex-shrink-0">
          <div class="relative">
            <Search class="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search memories and subjects..."
              value={searchInput()}
              onInput={(e: InputEvent & { currentTarget: HTMLInputElement }) =>
                handleSearchInput(e.currentTarget.value)
              }
              class="pl-10 bg-card border-none shadow-paper ring-1 ring-black/5 rounded-xl h-10 font-medium"
              aria-label="Search memories and subjects"
            />
            <Show when={unifiedSearch.isSearching}>
              <Loader2 class="absolute right-3 top-1/2 transform -translate-y-1/2 h-4 w-4 animate-spin text-muted-foreground" />
            </Show>
          </div>
        </div>
      </Show>

      {/* View content */}
      <div class="flex-1 overflow-hidden">
        <Switch>
          {/* Home view */}
          <Match when={props.currentView.type === "home"}>
            <Show
              when={!subjectGraphResult.isLoading}
              fallback={
                <div class="flex flex-col items-center justify-center h-full gap-4 p-8">
                  <Brain class="h-12 w-12 text-primary opacity-60" />
                  <LoadingSpinner size={24} inline={true} />
                  <p class="text-sm text-muted-foreground">
                    Loading your memories...
                  </p>
                </div>
              }
            >
              <Show
                when={!subjectGraphResult.error}
                fallback={
                  <div class="flex items-center justify-center h-full p-8">
                    <ErrorState
                      class="max-w-md"
                      icon={<Target class="h-8 w-8 text-destructive" />}
                      title="Unable to Load Memories"
                      message={subjectGraphResult.error || "Unknown error"}
                      onRetry={() => subjectGraphResult.refetch()}
                      retryLabel="Try Again"
                    />
                  </div>
                }
              >
                <MemoryDashboardHome
                  subjects={topSubjects()}
                  memories={graphMemories()}
                  externalMemories={graphExternalMemories()}
                  pairDetails={graphPairDetails()}
                  onSubjectClick={handleSubjectClick}
                  onMemoryClick={handleMemoryClick}
                  onGraphClick={handleGraphClick}
                  onSubjectTextClick={handleSubjectTextClick}
                  onViewGraph={
                    props.context !== "sidebar"
                      ? () => props.setCurrentView({ type: "top-graph" })
                      : undefined
                  }
                  onViewSubjects={() =>
                    props.setCurrentView({ type: "subjects" })
                  }
                  onViewExternalMemories={() =>
                    props.setCurrentView({ type: "external-memories" })
                  }
                />
              </Show>
            </Show>
          </Match>

          {/* Search results view */}
          <Match when={props.currentView.type === "search"}>
            <UnifiedSearchResults
              searchTerm={unifiedSearch.searchTerm ?? ""}
              isSearching={unifiedSearch.isSearching}
              subjects={unifiedSearch.subjects}
              memories={unifiedSearch.memories}
              externalMemories={unifiedSearch.externalMemories}
              pairDetails={unifiedSearch.pairDetails}
              error={unifiedSearch.error}
              onSubjectClick={handleSubjectClick}
              onMemoryClick={handleMemoryClick}
              onSubjectTextClick={handleSubjectTextClick}
            />
          </Match>

          {/* Subject profile view */}
          <Match when={props.currentView.type === "subject-profile"}>
            <SubjectProfileView
              subject={
                (
                  props.currentView as {
                    type: "subject-profile"
                    subject: Subject
                  }
                ).subject
              }
              onBack={() => {
                // Go back to search if we came from search, otherwise home
                if (searchInput().trim()) {
                  props.setCurrentView({
                    type: "search",
                    term: searchInput().trim(),
                  })
                } else {
                  props.setCurrentView({ type: "home" })
                }
              }}
              onMemoryClick={handleMemoryClick}
              onGraphClick={handleGraphClick}
              onSubjectGraph={handleSubjectGraph}
              onSubjectTextClick={handleSubjectTextClick}
            />
          </Match>

          {/* Graph view (for "Show Memory Network" from chat) */}
          <Match when={props.currentView.type === "graph"}>
            <Show
              when={isRootMemoryMode() && rootNodeConfig()}
              fallback={
                <div class="flex flex-col items-center justify-center h-full gap-3 p-8">
                  <Brain class="h-10 w-10 text-muted-foreground opacity-40" />
                  <p class="text-sm text-muted-foreground">
                    No memory network to display
                  </p>
                </div>
              }
            >
              <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                <div class="flex-1 relative overflow-hidden">
                  <Show
                    when={
                      !memoryNetworkContext.loading() ||
                      memoryNetworkContext.memories().length > 0
                    }
                    fallback={
                      <div class="flex flex-col items-center justify-center h-full gap-4">
                        <Brain class="h-12 w-12 text-primary opacity-60" />
                        <LoadingSpinner size={24} inline={true} />
                        <p class="text-sm text-muted-foreground">
                          Loading memory network...
                        </p>
                      </div>
                    }
                  >
                    <MemoriesNetworkGraph
                      memories={memoryNetworkContext.memories()}
                      rootNodeConfig={rootNodeConfig()!}
                      pairDetails={memoryNetworkContext.pairDetails()}
                      context="chatfeed"
                      defaultShowLegend={false}
                      defaultShowNeuralActivity={false}
                      onBack={() => props.setCurrentView({ type: "home" })}
                    />
                  </Show>
                </div>
              </div>
            </Show>
          </Match>

          {/* Top subjects graph (narrow screen only) */}
          <Match when={props.currentView.type === "top-graph"}>
            <Show
              when={!subjectGraphResult.isLoading}
              fallback={
                <div class="flex flex-col items-center justify-center h-full gap-4">
                  <Brain class="h-12 w-12 text-primary opacity-60" />
                  <LoadingSpinner size={24} inline={true} />
                  <p class="text-sm text-muted-foreground">
                    Loading memory network...
                  </p>
                </div>
              }
            >
              <Show
                when={graphMemories().length > 0}
                fallback={
                  <div class="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
                    <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
                      <Network class="h-7 w-7 text-primary opacity-70" />
                    </div>
                    <div>
                      <p class="text-sm font-medium text-foreground">
                        Your memory graph is empty
                      </p>
                      <p class="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                        Start a conversation and Ditto will begin building your
                        personal memory network.
                      </p>
                    </div>
                    <button
                      class="inline-flex items-center gap-2 mt-2 px-4 py-2 rounded-xl border-none bg-card text-[var(--construction-blue)] font-bold shadow-paper ring-1 ring-black/5 hover:-translate-y-0.5 hover:shadow-lg transition-all"
                      onClick={closeMemoriesModal}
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
                      memories={graphMemories()}
                      rootNodeConfig={defaultRootNodeConfig()}
                      pairDetails={graphPairDetails()}
                      context="chatfeed"
                      nodeScale={0.6}
                      defaultShowLegend={false}
                      defaultShowNeuralActivity={false}
                      onRootNodeClick={handleRootNodeClick}
                      onBack={
                        props.context === "sidebar"
                          ? () => props.setCurrentView({ type: "home" })
                          : undefined
                      }
                    />
                  </div>
                </div>
              </Show>
            </Show>
          </Match>

          {/* Subject-specific graph */}
          <Match when={props.currentView.type === "subject-graph"}>
            <Show
              when={!subjectGraphLoading()}
              fallback={
                <div class="flex flex-col items-center justify-center h-full gap-4">
                  <Brain class="h-12 w-12 text-primary opacity-60" />
                  <LoadingSpinner size={24} inline={true} />
                  <p class="text-sm text-muted-foreground">
                    Loading graph for{" "}
                    {
                      (
                        props.currentView as {
                          type: "subject-graph"
                          subject: Subject
                        }
                      ).subject.subjectText
                    }
                    ...
                  </p>
                </div>
              }
            >
              <Show
                when={subjectGraphMemories().length > 0}
                fallback={
                  <div class="flex flex-col items-center justify-center h-full gap-3 p-8 text-center">
                    <div class="flex items-center justify-center h-14 w-14 rounded-full bg-primary/10">
                      <Network class="h-7 w-7 text-primary opacity-70" />
                    </div>
                    <div>
                      <p class="text-sm font-medium text-foreground">
                        No graph data for this subject yet
                      </p>
                      <p class="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                        Keep chatting with Ditto and this subject's memory
                        network will grow over time.
                      </p>
                    </div>
                  </div>
                }
              >
                <div class="neural-dashboard-container flex flex-col h-full text-foreground relative overflow-hidden bg-background">
                  <div class="flex-1 relative overflow-hidden">
                    <MemoriesNetworkGraph
                      memories={subjectGraphMemories()}
                      rootNodeConfig={{
                        id: `subject-${(props.currentView as { type: "subject-graph"; subject: Subject }).subject.id}`,
                        label: (
                          props.currentView as {
                            type: "subject-graph"
                            subject: Subject
                          }
                        ).subject.subjectText,
                        title:
                          (
                            props.currentView as {
                              type: "subject-graph"
                              subject: Subject
                            }
                          ).subject.description || undefined,
                        isQueryNode: true,
                        color: "#D4A017",
                      }}
                      pairDetails={subjectGraphDetails()}
                      context="chatfeed"
                      defaultShowLegend={false}
                      defaultShowNeuralActivity={false}
                      onBack={
                        props.context === "sidebar"
                          ? () => props.setCurrentView({ type: "home" })
                          : undefined
                      }
                    />
                  </div>
                </div>
              </Show>
            </Show>
          </Match>

          {/* Subjects management view */}
          <Match when={props.currentView.type === "subjects"}>
            <div class="flex flex-col h-full overflow-hidden">
              <Show when={props.context === "sidebar"}>
                <div class="px-3 py-2 border-b border-border flex-shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => props.setCurrentView({ type: "home" })}
                    class="gap-1.5 p-1 h-auto text-muted-foreground hover:text-foreground"
                    aria-label="Back to dashboard"
                  >
                    <ArrowLeft class="h-4 w-4" />
                    <span class="text-sm">Dashboard</span>
                  </Button>
                </div>
              </Show>
              <div class="flex-1 overflow-hidden">
                <SubjectsManagementView
                  onSubjectClick={handleSubjectClick}
                  onViewPairs={(subject) =>
                    props.setCurrentView({
                      type: "subject-profile",
                      subject,
                    })
                  }
                />
              </div>
            </div>
          </Match>

          {/* External memories browse view */}
          <Match when={props.currentView.type === "external-memories"}>
            <ExternalMemoriesView
              onBack={() => props.setCurrentView({ type: "home" })}
            />
          </Match>
        </Switch>
      </div>
    </div>
  )
}
