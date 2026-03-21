import { Slider as SliderPrimitive } from "@kobalte/core/slider"
import {
  ArrowLeft,
  BarChart3,
  Brain,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Focus,
  Grid3X3,
  Info,
  Loader2,
  RotateCcw,
  Search,
  Target,
  Trash,
  X,
} from "lucide-solid"
import { debounce } from "perfect-debounce"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  on,
  Show,
} from "solid-js"
import { createStore } from "solid-js/store"
import { toast } from "sonner-solid"
import { DataSet } from "vis-data"
import {
  Edge,
  FitOptions,
  Node,
  Options,
  Network as VisNetwork,
} from "vis-network"
import { Memory } from "@/api/getMemories"
import { ComprehensivePairDetails, PairSubject } from "@/api/kg"
import type { ExternalMemory } from "@/api/memories"
import ChatMessage from "@/components/chat-message/ChatMessage"
import MemoryCard from "@/components/MemoryCard"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { MOBILE_CLICK_DEBOUNCE_MS } from "@/constants"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { createMemoryDeletion } from "@/hooks/useMemoryDeletion"
import { createMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId, useModal } from "@/hooks/useModal"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { getMemoryText } from "@/lib/memory-utils"
import { getPlatformInfo } from "@/lib/platform"
import { cn } from "@/lib/utils"

// Using WeakMap to allow garbage collection when references are no longer needed
const persistedNodePositions = new Map<string, { x: number; y: number }>()

// Cleanup function to prevent memory leaks - limits cache size
const MAX_CACHED_POSITIONS = 1000
const cleanupNodePositions = () => {
  if (persistedNodePositions.size > MAX_CACHED_POSITIONS) {
    const entriesToDelete = persistedNodePositions.size - MAX_CACHED_POSITIONS
    const iterator = persistedNodePositions.keys()
    for (let i = 0; i < entriesToDelete; i++) {
      const key = iterator.next().value
      if (key) persistedNodePositions.delete(key)
    }
  }
}

interface RootNodeConfig {
  id: string
  label: string
  title?: string
  color?: string
  isQueryNode?: boolean
  originalMemory?: Memory
}

interface MemoriesNetworkGraphProps {
  memories: Memory[]
  externalMemories?: ExternalMemory[]
  rootNodeConfig: RootNodeConfig
  pairDetails?: Record<string, ComprehensivePairDetails>
  onRootNodeClick?: () => void
  viewMode?: "cards" | "graph"
  onViewModeChange?: (mode: "cards" | "graph") => void
  showCardViewControls?: boolean
  // New props for reorganization
  context?: "dashboard" | "chatfeed" | "widescreen" | "minimap"
  /** Scale factor for memory nodes (default 1.0). Use 0.6 for dense graphs. */
  nodeScale?: number
  onSearch?: (searchTerm: string) => Promise<void>
  onReset?: () => void
  searchLoading?: boolean
  // Control legend and neural activity visibility
  defaultShowLegend?: boolean
  defaultShowNeuralActivity?: boolean
  // Expose fit function for external control
  onFitReady?: (fitFn: () => void) => void
}

const SUBJECT_NODE_COLOR = "#2ECC71"
const KEY_SUBJECT_COLOR = "#FFD700"
const EXTERNAL_MEMORY_COLOR = "#00BCD4" // Cyan for external memories
const SUBJECT_NODE_SIZE = 18
const MAX_SUBJECTS_PER_PAIR = 5

// Memory type detection
const getMemoryType = (memory: Memory): { icon: string; type: string } => {
  const { prompt } = getMemoryText(memory)
  const promptLower = prompt.toLowerCase()
  if (promptLower.includes("?")) return { icon: "❓", type: "question" }
  if (
    promptLower.includes("create") ||
    promptLower.includes("make") ||
    promptLower.includes("generate")
  )
    return { icon: "🎨", type: "creative" }
  if (promptLower.includes("remind") || promptLower.includes("remember"))
    return { icon: "⏰", type: "reminder" }
  if (promptLower.includes("analyze") || promptLower.includes("think"))
    return { icon: "🧠", type: "analysis" }
  return { icon: "💭", type: "thought" }
}

// Image detection in memory content
const hasImages = (content: string): boolean => {
  return (
    content.includes("![") && content.includes("](") && content.includes(")")
  )
}

// Memory depth calculation
const getMemoryDepth = (memory: Memory): number => {
  if (!memory.children || memory.children.length === 0) return 1
  return 1 + Math.max(...memory.children.map(getMemoryDepth))
}

const MemoriesNetworkGraph: Component<MemoriesNetworkGraphProps> = (props) => {
  // Destructure with defaults
  const showCardViewControls = () => props.showCardViewControls ?? true
  const context = () => props.context ?? "dashboard"
  const searchLoading = () => props.searchLoading ?? false
  let containerRef: HTMLDivElement | null = null
  let networkRef: VisNetwork | null = null
  let nodesDatasetRef: DataSet<Node> | null = null
  let memoryMapRef: Map<
    string,
    Memory | { isQueryNode: boolean; query?: string; originalMemory?: Memory }
  > = new Map()
  let subjectMapRef: Map<string, PairSubject> = new Map()
  let externalMemoryMapRef: Map<string, ExternalMemory> = new Map()
  let initializationRef: boolean = false

  // Removed createMemoryNodeViewer - now using inline chat message view
  // Use optional mode since MemoriesNetworkGraph may render inside ModalProvider's
  // ErrorBoundary. Without optional: true, if context is somehow unavailable the
  // throw is caught by ErrorBoundary and shows "Failed to Load Modal".
  const {
    pairDetails: contextPairDetails,
    deleteMemory: deleteMemoryFromNetwork,
  } = createMemoryNetwork({ optional: true })
  const { confirmMemoryDeletion } = createMemoryDeletion()
  // Use the memories modal z-index as base so preview cards stack correctly
  // relative to other modals instead of using hardcoded values that break stacking
  const { getModalState } = useModal()
  const baseZIndex = () => (getModalState(ModalId.memories)?.zIndex ?? 10) + 1
  const [isReady, setIsReady] = createSignal(false)
  // Removed isOpeningNode - no longer needed with inline chat view
  // Auto-collapse legend and neural activity in widescreen context
  const [showLegend, setShowLegend] = createSignal(
    props.defaultShowLegend !== undefined
      ? props.defaultShowLegend
      : context() !== "widescreen" && context() !== "minimap"
  )
  const [showNeuralActivity, setShowNeuralActivity] = createSignal(
    props.defaultShowNeuralActivity !== undefined
      ? props.defaultShowNeuralActivity
      : context() !== "widescreen" && context() !== "minimap"
  )
  // Consolidated modal state using discriminated union
  type Position = { x: number; y: number }
  type ModalState =
    | { type: "none" }
    | { type: "memory"; memory: Memory; position: Position }
    | { type: "subject"; subject: PairSubject; position: Position }
    | { type: "external"; externalMemory: ExternalMemory; position: Position }
    | {
        type: "chat"
        memory: Memory
        position: Position
        previousMemory?: { memory: Memory; position: Position }
        isAnimatingBack?: boolean
      }

  const [modalState, setModalState] = createStore<ModalState>({ type: "none" })
  const [internalViewMode, setInternalViewMode] = createSignal<
    "graph" | "cards"
  >("graph")

  // Use external viewMode if provided, otherwise use internal state
  // Use createMemo to ensure proper reactivity when props.viewMode changes
  const viewMode = createMemo(() => props.viewMode ?? internalViewMode())
  const setViewMode = (mode: "cards" | "graph") => {
    if (props.onViewModeChange) {
      props.onViewModeChange(mode)
    } else {
      setInternalViewMode(mode)
    }
  }
  const [currentCardIndex, setCurrentCardIndex] = createSignal(0)
  const { isMobile } = getPlatformInfo()
  const { effectiveTheme } = useTheme()

  // Use external pair details if provided, otherwise fall back to context
  const pairDetails = () => props.pairDetails || contextPairDetails()

  // Header state and functionality
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let searchInputRef: HTMLInputElement | undefined
  const [searchExpanded, setSearchExpanded] = createSignal(false)

  // Handle search functionality
  const handleSearch = async () => {
    const searchTerm = searchInputRef?.value?.trim()
    if (!searchTerm) {
      toast.error("Please enter a search term")
      return
    }

    if (props.onSearch) {
      await props.onSearch(searchTerm)
      setSearchExpanded(false) // Collapse search after search
    }
  }

  // Handle Enter key in search
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      handleSearch()
    }
  }

  // Handle reset functionality
  const handleReset = () => {
    if (searchInputRef) {
      searchInputRef.value = ""
    }
    setSearchExpanded(false) // Collapse search on reset
    if (props.onReset) {
      props.onReset()
    }
  }

  // Get query indicator text based on context
  const getQueryIndicatorText = () => {
    const label = props.rootNodeConfig.label
    // Always use the root node label when it's meaningful
    if (label && label !== "Loading...") {
      return label.length > 40 ? label.substring(0, 40) + "..." : label
    }
    if (context() === "chatfeed") {
      return "User's Message"
    }
    return label || "Loading..."
  }

  // Badge color based on root node type
  const badgeColorClass = () => {
    const color = props.rootNodeConfig.color
    if (props.rootNodeConfig.isQueryNode) {
      // Subject graph: gold
      return {
        ring: "ring-amber-500/70",
        shadow: "shadow-amber-500/50",
        icon: "text-amber-500",
        text: "text-amber-500",
      }
    }
    if (color === "#8B5CF6") {
      // Top subjects: purple
      return {
        ring: "ring-violet-500/70",
        shadow: "shadow-violet-500/50",
        icon: "text-violet-500",
        text: "text-violet-500",
      }
    }
    // Default: primary
    return {
      ring: "ring-primary/70",
      shadow: "shadow-primary/50",
      icon: "text-primary",
      text: "text-primary",
    }
  }

  // Track data changes to determine when network needs rebuilding
  // NOTE: We only update the ref inside the effect, not during render!
  // This ensures the effect sees "true" and can act on it before we mark it as processed.
  let lastBuiltHashRef: string = ""
  const currentDataHash = createMemo(() =>
    JSON.stringify({
      memoriesLength: props.memories.length,
      memoriesIds: props.memories
        .map((m) => m.id)
        .sort()
        .join(","),
      externalMemoriesLength: props.externalMemories?.length ?? 0,
      externalMemoriesIds: (props.externalMemories ?? [])
        .map((m) => m.id)
        .sort()
        .join(","),
      rootId: props.rootNodeConfig.id,
      rootLabel: props.rootNodeConfig.label,
      pairDetailsKeys: Object.keys(pairDetails()).sort().join(","),
      pairDetailsLength: Object.keys(pairDetails()).length,
      effectiveTheme: effectiveTheme(),
    })
  )
  const shouldRebuildNetwork = () => lastBuiltHashRef !== currentDataHash()

  // Memoize network statistics for rendering
  const networkStats = createMemo(() => {
    const totalMemories = props.memories.length + 1
    const pd = pairDetails()
    const totalSubjects = Object.values(pd).reduce(
      (sum, pd) => sum + pd.subjects.length,
      0
    )
    const keySubjects = Object.values(pd).reduce(
      (sum, pd) =>
        sum + pd.subjects.filter((s: PairSubject) => s.isKeySubject).length,
      0
    )

    return {
      totalMemories,
      totalSubjects,
      keySubjects,
      avgSubjectsPerMemory:
        totalMemories > 0 ? (totalSubjects / totalMemories).toFixed(1) : "0",
      memoryDepth:
        props.memories.length > 0
          ? Math.max(...props.memories.map((m) => getMemoryDepth(m)), 1)
          : 1,
    }
  })

  // Ref to hold current data values for the network building effect.
  // This allows the effect to read current values without depending on them,
  // since shouldRebuildNetwork already handles detecting when data changes.
  // In SolidJS, we compute these at effect time, not during render
  const getBuildData = () => ({
    memories: props.memories,
    externalMemories: props.externalMemories ?? [],
    rootNodeConfig: props.rootNodeConfig,
    pairDetails: pairDetails(),
    networkStats: networkStats(),
    effectiveTheme: effectiveTheme(),
  })

  // Memoize ranked memories for card view
  const rankedMemories = createMemo(() => {
    const allMemories: Array<{
      memory: Memory
      depth: number
      rank: number
      parentRank?: number
      childRank?: number
    }> = []

    // Add L1 memories (depth 1)
    props.memories.forEach((memory, index) => {
      allMemories.push({
        memory,
        depth: 1,
        rank: index + 1,
        parentRank: undefined,
        childRank: undefined,
      })

      // Add L2 memories (depth 2) with parent-child ranking
      if (memory.children && memory.children.length > 0) {
        memory.children.forEach((child, childIndex) => {
          allMemories.push({
            memory: child,
            depth: 2,
            rank: index + 1,
            parentRank: index + 1,
            childRank: childIndex + 1,
          })
        })
      }
    })

    // Sort by relevance (L1 first, then L2, maintaining parent-child relationships)
    return allMemories.sort((a, b) => {
      if (a.depth !== b.depth) return a.depth - b.depth
      if (a.depth === 2 && a.parentRank !== b.parentRank) {
        return (a.parentRank || 0) - (b.parentRank || 0)
      }
      return (a.childRank || 0) - (b.childRank || 0)
    })
  })

  // Minimize overlays on mobile (reactive - responds to window resize)
  const isSmallScreen = useMediaQuery("(max-width: 768px)")

  createEffect(() => {
    if (isSmallScreen()) {
      setShowLegend(false)
      setShowNeuralActivity(false)
    }
  })

  let isFittingRef: boolean = false
  let fitTimeoutRef: NodeJS.Timeout | null = null

  const fitAllNodes = () => {
    if (isFittingRef) return
    if (fitTimeoutRef) {
      clearTimeout(fitTimeoutRef)
      fitTimeoutRef = null
    }
    if (networkRef && nodesDatasetRef && nodesDatasetRef.length > 0) {
      try {
        isFittingRef = true
        const fitOptions: FitOptions = {
          nodes: nodesDatasetRef.getIds(),
          animation: { duration: 800, easingFunction: "easeOutCubic" },
        }
        networkRef.fit(fitOptions)
        fitTimeoutRef = setTimeout(() => {
          isFittingRef = false
          fitTimeoutRef = null
        }, 850)
      } catch (e) {
        console.error("Error fitting nodes:", e)
        isFittingRef = false
      }
    }
  }

  // Handle window resize
  createEffect(() => {
    const handleResize = () => {
      if (networkRef) {
        networkRef.redraw()
        networkRef.setSize("100%", "100%")
        setTimeout(() => {
          fitAllNodes()
        }, 100)
      }
    }

    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  })

  // Cleanup all modals when view mode changes
  createEffect(() => {
    if (viewMode() === "cards") {
      // Clear all modals when switching to card view to prevent z-index conflicts
      setModalState({ type: "none" })
    }
  })

  // Cleanup all modals when memories change to prevent stale modal states
  createEffect(
    on(
      () => props.memories,
      () => setModalState({ type: "none" })
    )
  )

  const handleNodeClick = (nodeId: string) => {
    const processNodeClick = (nodeId: string) => {
      // Handle root node click
      if (nodeId === props.rootNodeConfig.id && props.onRootNodeClick) {
        if (isMobile) {
          // Add extra delay on mobile to ensure modal renders properly
          setTimeout(() => props.onRootNodeClick!(), 100)
        } else {
          props.onRootNodeClick()
        }
        return
      }

      // Check if this is a subject node (nodeId format: "shared-subject-subjectId")
      if (nodeId.startsWith("shared-subject-")) {
        // Find the subject in our subject map (more reliable than searching pairDetails)
        const foundSubject = subjectMapRef.get(nodeId)

        if (foundSubject) {
          // Get canvas position for modal placement
          const canvas = containerRef?.querySelector("canvas")
          if (canvas && networkRef) {
            const canvasPosition = canvas.getBoundingClientRect()
            const nodePosition = networkRef.getPositions([nodeId])[nodeId]

            if (nodePosition) {
              // Convert network coordinates to screen coordinates
              const scale = networkRef.getScale()
              const viewPosition = networkRef.getViewPosition()

              const screenX =
                canvasPosition.left +
                (nodePosition.x - viewPosition.x) * scale +
                canvasPosition.width / 2
              const screenY =
                canvasPosition.top +
                (nodePosition.y - viewPosition.y) * scale +
                canvasPosition.height / 2

              setModalState({
                type: "subject",
                subject: foundSubject,
                position: { x: screenX, y: screenY },
              })
            }
          }
        }
        return
      }

      // Check if this is an external memory node
      if (nodeId.startsWith("external-memory-")) {
        const extMem = externalMemoryMapRef.get(nodeId)
        if (extMem) {
          const canvas = containerRef?.querySelector("canvas")
          if (canvas && networkRef) {
            const canvasPosition = canvas.getBoundingClientRect()
            const nodePosition = networkRef.getPositions([nodeId])[nodeId]
            if (nodePosition) {
              const scale = networkRef.getScale()
              const viewPosition = networkRef.getViewPosition()
              const screenX =
                canvasPosition.left +
                (nodePosition.x - viewPosition.x) * scale +
                canvasPosition.width / 2
              const screenY =
                canvasPosition.top +
                (nodePosition.y - viewPosition.y) * scale +
                canvasPosition.height / 2
              setModalState({
                type: "external",
                externalMemory: extMem,
                position: { x: screenX, y: screenY },
              })
            }
          }
        }
        return
      }

      // Check if this is a memory node (not a query node which has isQueryNode property)
      const memory = memoryMapRef.get(nodeId)
      if (memory && !("isQueryNode" in memory)) {
        // Get canvas position for modal placement
        const canvas = containerRef?.querySelector("canvas")
        if (canvas && networkRef) {
          const canvasPosition = canvas.getBoundingClientRect()
          const nodePosition = networkRef.getPositions([nodeId])[nodeId]

          if (nodePosition) {
            // Convert network coordinates to screen coordinates
            const scale = networkRef.getScale()
            const viewPosition = networkRef.getViewPosition()

            const screenX =
              canvasPosition.left +
              (nodePosition.x - viewPosition.x) * scale +
              canvasPosition.width / 2
            const screenY =
              canvasPosition.top +
              (nodePosition.y - viewPosition.y) * scale +
              canvasPosition.height / 2

            setModalState({
              type: "memory",
              memory: memory as Memory,
              position: { x: screenX, y: screenY },
            })
          }
        }
      }
    }

    if (isMobile) {
      // Use debounced handler for mobile to prevent double-clicks
      const debouncedMobileClick = debounce((nodeId: string) => {
        processNodeClick(nodeId)
      }, MOBILE_CLICK_DEBOUNCE_MS)
      debouncedMobileClick(nodeId)
    } else {
      // Process immediately for desktop
      processNodeClick(nodeId)
    }
  }

  // Network building effect - simplified and stable
  // Data is read from getBuildData to avoid depending on values that change when the network renders.
  // shouldRebuildNetwork already detects when data actually changes via hashing.
  createEffect(() => {
    if (!shouldRebuildNetwork() || !containerRef || initializationRef) {
      return
    }

    // Mark this hash as processed so we don't rebuild again until data changes
    lastBuiltHashRef = currentDataHash()
    const buildNetwork = () => {
      // Read current data from getter to avoid stale closures while keeping deps minimal
      const {
        memories,
        externalMemories,
        rootNodeConfig,
        pairDetails,
        networkStats,
        effectiveTheme,
      } = getBuildData()

      const nodeFontColor = effectiveTheme === "dark" ? "#FFFFFF" : "#000000"

      const container = containerRef
      if (!container) return

      const nodes = new DataSet<Node>()
      const edges = new DataSet<Edge>()
      memoryMapRef.clear()
      subjectMapRef.clear()
      externalMemoryMapRef.clear()

      setIsReady(false)
      initializationRef = true

      // Enhanced root node with neural styling
      const rootSize = 40 + Math.min(networkStats.totalSubjects * 2, 20)

      // Clean root node label by replacing markdown image syntax with emoji
      let cleanRootLabel = rootNodeConfig.label
      if (rootNodeConfig.originalMemory) {
        const { prompt: rootPrompt } = getMemoryText(
          rootNodeConfig.originalMemory
        )
        if (hasImages(rootPrompt)) {
          cleanRootLabel = cleanRootLabel.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
        }
      }

      nodes.add({
        id: rootNodeConfig.id,
        label:
          cleanRootLabel.substring(0, 30) +
          (cleanRootLabel.length > 30 ? "..." : ""),
        title: `${rootNodeConfig.title || cleanRootLabel}\n\n🧠 Neural Activity:\n• ${networkStats.totalMemories} memories\n• ${networkStats.totalSubjects} subjects\n• ${networkStats.keySubjects} key subjects`,
        color: {
          background:
            rootNodeConfig.color ||
            (rootNodeConfig.isQueryNode ? "#ED4245" : "#3498DB"),
          border: effectiveTheme === "light" ? "#000000" : "#ffffff",
          highlight: {
            background: "#7289da",
            border: effectiveTheme === "light" ? "#9D4EDD" : "#ffffff",
          },
        },
        level: 0,
        shape: "dot",
        size: rootSize,
        font: { size: 14, color: nodeFontColor, face: "Inter, Arial" },
        x: persistedNodePositions.get(rootNodeConfig.id)?.x,
        y: persistedNodePositions.get(rootNodeConfig.id)?.y,
      })
      if (rootNodeConfig.originalMemory) {
        memoryMapRef.set(rootNodeConfig.id, rootNodeConfig.originalMemory)
      }

      const addMemoryRecursive = (
        memory: Memory,
        parentNodeId: string,
        depth: number,
        path: string
      ) => {
        const nodeId = `${path}-${memory.id}`
        if (memoryMapRef.has(nodeId)) return

        const colors = ["#3498DB", "#2ECC71", "#9B59B6", "#F1C40F", "#E74C3C"]
        const nodeColor = colors[depth % colors.length]
        const memoryType = getMemoryType(memory)

        // Clean prompt text by replacing markdown image syntax with emoji
        const { prompt: memoryPrompt } = getMemoryText(memory)
        let cleanPrompt = memoryPrompt
        const promptHasImages = hasImages(cleanPrompt)
        if (promptHasImages) {
          // Replace ![alt](url) with 🖼️
          cleanPrompt = cleanPrompt.replace(/!\[[^\]]*\]\([^)]+\)/g, "🖼️")
        }

        const label = cleanPrompt
          ? cleanPrompt.substring(0, 20) +
            (cleanPrompt.length > 20 ? "..." : "")
          : "Memory"

        // Enhanced node with depth-based sizing - fully opaque for better glow
        // L1 memory nodes (depth = 1) are 30% larger for better visibility
        const scale = props.nodeScale ?? 1.0
        let nodeSize = Math.max(Math.floor((28 - depth * 4) * scale), 8)
        if (depth === 1) {
          nodeSize = Math.floor(nodeSize * 1.3) // 30% larger for L1 memories
        }
        const opacity = 1.0 // Make all nodes fully opaque for better glow effects

        nodes.add({
          id: nodeId,
          label: `${memoryType.icon} ${label}`,
          title: `${memoryType.type.toUpperCase()}\n${cleanPrompt ? `Prompt: ${cleanPrompt}` : "Memory"}\n\nDepth: Level ${depth + 1}`,
          color: {
            background: nodeColor,
            border: effectiveTheme === "light" ? "#000000" : "#ffffff",
            highlight: {
              background: "#7289da",
              border: effectiveTheme === "light" ? "#9D4EDD" : "#ffffff",
            },
          },
          level: depth + 1,
          shape: "dot",
          size: nodeSize,
          font: {
            size: Math.max(11 - depth, 9),
            color: nodeFontColor,
            face: "Inter, Arial",
          },
          opacity: opacity,
          x: persistedNodePositions.get(nodeId)?.x,
          y: persistedNodePositions.get(nodeId)?.y,
        })
        memoryMapRef.set(nodeId, memory)

        if (parentNodeId) {
          // Dynamic edge thickness based on memory relevance
          const relevanceScore = memory.vector_distance || 0.5
          const edgeWidth = Math.max(1, Math.floor(relevanceScore * 4))

          edges.add({
            from: parentNodeId,
            to: nodeId,
            arrows: { to: { enabled: true, scaleFactor: 0.6 } },
            length: 80 + depth * 30,
            width: edgeWidth,
            color: {
              color:
                effectiveTheme === "light"
                  ? `rgba(0, 0, 0, ${opacity * 0.6})` // Black for light mode
                  : `rgba(64, 224, 208, ${opacity})`, // Turquoise for dark mode
              highlight: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
              hover: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
            },
            smooth: { enabled: true, type: "dynamic", roundness: 0.3 },
          })
        }

        // Remove individual subject nodes creation from here
        // Subject consolidation will happen later

        if (memory.children && memory.children.length > 0) {
          memory.children.forEach((child) => {
            addMemoryRecursive(child, nodeId, depth + 1, `${path}-${memory.id}`)
          })
        }
      }

      memories.forEach((rootMemory, index) => {
        addMemoryRecursive(rootMemory, rootNodeConfig.id, 1, `child-${index}`)
      })

      // Consolidate subjects across all memory pairs
      const consolidatedSubjects = new Map<
        string,
        {
          subject: PairSubject
          connectedMemoryNodes: string[]
          totalConnections: number
        }
      >()

      // Collect all subjects and their connections
      Object.entries(pairDetails).forEach(([pairId, details]) => {
        if (details && details.subjects && details.subjects.length > 0) {
          details.subjects.forEach((subj: PairSubject) => {
            const subjectKey = subj.subjectText // Use subject_text as unique key

            if (consolidatedSubjects.has(subjectKey)) {
              const existing = consolidatedSubjects.get(subjectKey)!
              // Find the memory node for this pair
              const memoryNodeId = Array.from(memoryMapRef.keys()).find(
                (nodeId) => {
                  const memory = memoryMapRef.get(nodeId)
                  return memory && "id" in memory && memory.id === pairId
                }
              )
              if (
                memoryNodeId &&
                !existing.connectedMemoryNodes.includes(memoryNodeId)
              ) {
                existing.connectedMemoryNodes.push(memoryNodeId)
                existing.totalConnections++
              }
              // Keep the subject with higher pair_count
              if (subj.pairCount > existing.subject.pairCount) {
                existing.subject = subj
              }
            } else {
              // Find the memory node for this pair
              const memoryNodeId = Array.from(memoryMapRef.keys()).find(
                (nodeId) => {
                  const memory = memoryMapRef.get(nodeId)
                  return memory && "id" in memory && memory.id === pairId
                }
              )
              consolidatedSubjects.set(subjectKey, {
                subject: subj,
                connectedMemoryNodes: memoryNodeId ? [memoryNodeId] : [],
                totalConnections: 1,
              })
            }
          })
        }
      })

      // Create consolidated subject nodes
      const subjectEntries = Array.from(consolidatedSubjects.entries())
        .sort((a, b) => b[1].totalConnections - a[1].totalConnections) // Sort by total connections
        .slice(0, MAX_SUBJECTS_PER_PAIR * 3) // Allow more subjects for the whole network

      subjectEntries.forEach(([_, data], idx) => {
        const subj = data.subject
        const connections = data.totalConnections

        // Calculate size based on total connections across the network
        const subjectSize = Math.min(
          SUBJECT_NODE_SIZE + Math.log(connections + 1) * 5, // Larger scaling for shared nodes
          45 // Increased max size for important subjects
        )

        const subjectColor = subj.isKeySubject
          ? KEY_SUBJECT_COLOR
          : SUBJECT_NODE_COLOR
        const subjectNodeId = `shared-subject-${subj.id}`

        // Strategic positioning: arrange in a loose grid around the network
        const gridCols = Math.ceil(Math.sqrt(subjectEntries.length))
        const gridRow = Math.floor(idx / gridCols)
        const gridCol = idx % gridCols

        const spacing = 120
        const offsetX = (gridCol - gridCols / 2) * spacing
        const offsetY =
          (gridRow - Math.ceil(subjectEntries.length / gridCols) / 2) * spacing

        // Add some randomization to avoid perfect grid
        const randomOffset = 30
        const finalX = offsetX + (Math.random() - 0.5) * randomOffset
        const finalY = offsetY + (Math.random() - 0.5) * randomOffset

        nodes.add({
          id: subjectNodeId,
          label: `${subj.subjectText.substring(0, 18)}${subj.subjectText.length > 18 ? "..." : ""}\n(${connections} ${connections === 1 ? "memory" : "memories"})`,
          title: `Subject: ${subj.subjectText}\nConnected to ${connections} memories across network\n${subj.isKeySubject ? "⭐ Key Subject" : "Regular Subject"}${subj.description ? `\n\n${subj.description}` : ""}`,
          color: {
            background: subjectColor,
            border:
              effectiveTheme === "light"
                ? "#000000"
                : subj.isKeySubject
                  ? "#FFD700"
                  : "#2ECC71",
            highlight: {
              background: "#7289da",
              border: effectiveTheme === "light" ? "#9D4EDD" : "#ffffff",
            },
          },
          level: 10, // High level to keep subjects on the periphery
          shape: "dot",
          size: subjectSize,
          font: {
            size: Math.min(10 + Math.log(connections), 14), // Dynamic font size
            color: nodeFontColor,
            face: "Inter, Arial",
            multi: "md",
            strokeWidth: 1,
            strokeColor: effectiveTheme === "light" ? "#ffffff" : "#000000",
          },
          x: finalX,
          y: finalY,
        })

        // Store subject in the subject map for lookup
        subjectMapRef.set(subjectNodeId, subj)

        // Connect to all related memory nodes
        data.connectedMemoryNodes.forEach((memoryNodeId) => {
          const connectionStrength = Math.min(connections, 5) // Cap edge thickness

          // Determine edge color based on theme
          const keySubjectColor =
            effectiveTheme === "light"
              ? `rgba(0, 0, 0, ${0.4 + connectionStrength * 0.1})` // Black for light mode
              : `rgba(255, 215, 0, ${0.3 + connectionStrength * 0.1})` // Yellow for dark mode
          const regularSubjectColor =
            effectiveTheme === "light"
              ? `rgba(0, 0, 0, ${0.3 + connectionStrength * 0.1})` // Black for light mode
              : `rgba(143, 217, 168, ${0.3 + connectionStrength * 0.1})` // Green for dark mode

          edges.add({
            from: memoryNodeId,
            to: subjectNodeId,
            color: {
              color: subj.isKeySubject ? keySubjectColor : regularSubjectColor,
              highlight: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
            },
            dashes: [3, 7], // Distinctive dashed pattern for subject connections
            arrows: { to: { enabled: false } },
            length: 100 + connections * 10, // Longer edges for shared subjects
            width: Math.min(0.5 + Math.log(connections) * 0.5, 4), // Dynamic width based on connections
            smooth: { enabled: true, type: "curvedCW", roundness: 0.3 },
          })
        })
      })

      // Add external memory nodes (only show if similarity > 50%)
      externalMemories
        .filter((m) => (m.similarity ?? 0) > 0.5)
        .forEach((extMem, _idx) => {
          const nodeId = `external-memory-${extMem.id}`
          const preview =
            extMem.content.length > 25
              ? extMem.content.substring(0, 25) + "..."
              : extMem.content
          const sourceLabel = extMem.source || "External"
          const similarityPct = extMem.similarity
            ? `${Math.round(extMem.similarity * 100)}%`
            : ""

          const nodeSize = 22 + (extMem.similarity ? extMem.similarity * 10 : 0)

          nodes.add({
            id: nodeId,
            label: `🔗 ${preview}`,
            title: `External Memory (${sourceLabel})\n${extMem.content}${extMem.sourceContext ? `\n\nSource: ${extMem.sourceContext}` : ""}${similarityPct ? `\nSimilarity: ${similarityPct}` : ""}`,
            color: {
              background: EXTERNAL_MEMORY_COLOR,
              border: effectiveTheme === "light" ? "#000000" : "#00BCD4",
              highlight: {
                background: "#26C6DA",
                border: effectiveTheme === "light" ? "#9D4EDD" : "#ffffff",
              },
            },
            level: 1,
            shape: "diamond",
            size: nodeSize,
            font: {
              size: 10,
              color: nodeFontColor,
              face: "Inter, Arial",
            },
            x: persistedNodePositions.get(nodeId)?.x,
            y: persistedNodePositions.get(nodeId)?.y,
          })
          externalMemoryMapRef.set(nodeId, extMem)

          // Connect to root node
          edges.add({
            from: rootNodeConfig.id,
            to: nodeId,
            arrows: { to: { enabled: true, scaleFactor: 0.6 } },
            length: 120,
            width: 1.5,
            color: {
              color:
                effectiveTheme === "light"
                  ? "rgba(0, 188, 212, 0.5)"
                  : "rgba(0, 188, 212, 0.7)",
              highlight: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
              hover: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
            },
            dashes: [5, 5],
            smooth: { enabled: true, type: "dynamic", roundness: 0.3 },
          })
        })

      nodesDatasetRef = nodes

      if (container) {
        const options: Options = {
          layout: { hierarchical: false },
          // Make canvas background transparent so parent gradient shows through
          autoResize: true,
          physics: {
            enabled: true,
            solver: "forceAtlas2Based",
            forceAtlas2Based: {
              gravitationalConstant: -80,
              centralGravity: 0.005,
              springLength: 140,
              springConstant: 0.06,
              damping: 0.6,
              avoidOverlap: 1.2,
            },
            stabilization: {
              enabled: true,
              iterations: 300,
              fit: true,
              updateInterval: 25,
              onlyDynamicEdges: false,
            },
            adaptiveTimestep: true,
            wind: { x: 0, y: 0 },
            // Mobile-specific physics optimizations
            ...(isMobile && {
              stabilization: {
                enabled: true,
                iterations: 200, // Fewer iterations for faster stabilization on mobile
                fit: true,
                updateInterval: 50, // Slower updates for better performance on mobile
                onlyDynamicEdges: false,
              },
              adaptiveTimestep: true,
              // Reduce physics complexity on mobile for better performance
              forceAtlas2Based: {
                gravitationalConstant: -60, // Reduced gravity for more stable layout
                centralGravity: 0.003,
                springLength: 120,
                springConstant: 0.08,
                damping: 0.7, // Increased damping for stability
                avoidOverlap: 1.0,
              },
            }),
          },
          interaction: {
            dragNodes: true,
            tooltipDelay: 150,
            hover: true,
            zoomView: true,
            dragView: true,
            multiselect: false,
            selectable: true,
            selectConnectedEdges: true,
            hoverConnectedEdges: true,
            navigationButtons: false,
            // Mobile-specific improvements
            ...(isMobile && {
              tooltipDelay: 0, // Immediate tooltip on mobile
              hover: false, // Disable hover on mobile for better touch
              dragNodes: false, // Disable node dragging on mobile to prevent accidental moves
            }),
          },
          // Click to use should be at top level, not in interaction
          clickToUse: false,
          nodes: {
            borderWidth: effectiveTheme === "light" ? 1 : 0,
            borderWidthSelected: effectiveTheme === "light" ? 2 : 0,
            font: { color: nodeFontColor, size: 12, face: "Inter, Arial" },
            color: {
              border: effectiveTheme === "light" ? "#000000" : "transparent",
            },
            shadow: {
              enabled: true,
              color:
                effectiveTheme === "light"
                  ? "rgba(0, 0, 0, 0.25)"
                  : "rgba(0, 0, 0, 0.8)",
              size: effectiveTheme === "light" ? 15 : 25,
              x: 0,
              y: 3,
            },
            opacity: 1.0,
            chosen: {
              node: function (
                values: any,
                id: string | number,
                selected: boolean,
                hovering: boolean
              ) {
                if (hovering) {
                  values.color = "#FFFFFF"
                  values.shadow = true
                  values.shadowColor = "rgba(255, 255, 255, 0.8)"
                  values.shadowSize = 30
                }
              },
              label: false,
            },
            // Mobile-specific node improvements
            ...(isMobile && {
              size: 20, // Ensure minimum size for touch
              borderWidth: effectiveTheme === "light" ? 1 : 0,
              opacity: 1.0,
              shadow: {
                enabled: true,
                color:
                  effectiveTheme === "light"
                    ? "rgba(0, 0, 0, 0.3)"
                    : "rgba(0, 0, 0, 0.85)",
                size: effectiveTheme === "light" ? 18 : 30,
                x: 0,
                y: 3,
              },
            }),
          },
          edges: {
            smooth: { enabled: true, type: "dynamic", roundness: 0.4 },
            color: {
              color: effectiveTheme === "light" ? "#000000" : "#40E0D0",
              highlight: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
              hover: effectiveTheme === "light" ? "#9D4EDD" : "#FFFFFF",
              inherit: "from",
              opacity: effectiveTheme === "light" ? 0.6 : 0.8,
            },
          },
        }

        // Function to make canvas transparent
        const makeCanvasTransparent = () => {
          const canvas = container.querySelector("canvas")
          if (canvas) {
            canvas.style.setProperty("background", "transparent", "important")
            canvas.style.setProperty(
              "background-color",
              "transparent",
              "important"
            )
          }
        }

        if (networkRef) {
          networkRef.setData({ nodes, edges })
          networkRef.setOptions(options)
          // Reapply transparency after update in light mode
          if (effectiveTheme === "light") {
            makeCanvasTransparent()
            setTimeout(makeCanvasTransparent, 50)
            setTimeout(makeCanvasTransparent, 200)
          }
        } else {
          networkRef = new VisNetwork(container, { nodes, edges }, options)

          // Make canvas background transparent for light mode gradient
          if (effectiveTheme === "light") {
            makeCanvasTransparent()
            setTimeout(makeCanvasTransparent, 0)
            setTimeout(makeCanvasTransparent, 50)
            setTimeout(makeCanvasTransparent, 200)
            setTimeout(makeCanvasTransparent, 500)
          }

          // Ensure mobile-specific settings are applied immediately
          if (isMobile) {
            // Force immediate interaction readiness on mobile
            setTimeout(() => {
              if (networkRef) {
                networkRef.setOptions({
                  interaction: {
                    tooltipDelay: 0,
                    hover: false,
                    dragNodes: false,
                  },
                })
              }
            }, 100)
          }

          networkRef.on("click", (params) => {
            if (params.nodes.length > 0) {
              const clickedNodeId = params.nodes[0] as string
              handleNodeClick(clickedNodeId)
            }
          })

          // Add mobile-specific touch handling to prevent double-click issues
          if (isMobile) {
            let touchStartTime = 0
            let touchStartNode: string | number | null = null

            networkRef.on("oncontext", () => {
              // Disable context menu on mobile to prevent interference
              return false
            })

            // Override the click behavior on mobile for better control
            const canvas = container.querySelector("canvas")
            if (canvas) {
              canvas.addEventListener(
                "touchstart",
                (e) => {
                  touchStartTime = Date.now()
                  // Get the touched node if any
                  const params = networkRef?.getNodeAt({
                    x:
                      e.touches[0].clientX -
                      canvas.getBoundingClientRect().left,
                    y:
                      e.touches[0].clientY - canvas.getBoundingClientRect().top,
                  })
                  touchStartNode = params || null
                },
                { passive: true }
              )

              canvas.addEventListener(
                "touchend",
                (e) => {
                  const touchDuration = Date.now() - touchStartTime
                  // Only process if it's a quick tap (< 300ms) and on the same node
                  if (touchDuration < 300 && touchStartNode) {
                    const params = networkRef?.getNodeAt({
                      x:
                        e.changedTouches[0].clientX -
                        canvas.getBoundingClientRect().left,
                      y:
                        e.changedTouches[0].clientY -
                        canvas.getBoundingClientRect().top,
                    })

                    if (params && params === touchStartNode) {
                      // Prevent the vis-network click event from firing
                      e.preventDefault()
                      e.stopPropagation()

                      // Handle the click manually with our debouncing
                      handleNodeClick(String(params))
                    }
                  }
                  touchStartNode = null
                },
                { passive: false }
              )
            }
          }

          // Mobile-specific optimizations are handled in the options above

          // Add additional event handling for better mobile compatibility
          if (isMobile) {
            // Ensure the network is ready for interaction immediately
            networkRef.on("stabilizationIterationsDone", () => {
              // Force the network to be immediately interactive on mobile
              if (networkRef) {
                networkRef.setOptions({
                  interaction: {
                    tooltipDelay: 0,
                    hover: false,
                  },
                })
              }
            })
          }
        }

        networkRef.once("stabilizationIterationsDone", () => {
          setIsReady(true)
          initializationRef = false

          // Disable physics after stabilization to prevent perpetual motion
          if (networkRef) {
            networkRef.setOptions({
              physics: {
                enabled: false,
              },
            })
          }

          // Force resize and fit
          setTimeout(() => {
            if (networkRef) {
              networkRef.redraw()
              networkRef.setSize("100%", "100%")
            }
            fitAllNodes()
          }, 200)
          if (networkRef && nodesDatasetRef) {
            networkRef.storePositions()
            nodesDatasetRef
              .get({ fields: ["id", "x", "y"] })
              .forEach((node) => {
                if (node.x != null && node.y != null) {
                  persistedNodePositions.set(node.id as string, {
                    x: node.x,
                    y: node.y,
                  })
                }
              })
            cleanupNodePositions() // Prevent memory leaks
          }
        })

        const resizeObserver = new ResizeObserver(() => {
          if (isReady() && networkRef && !isFittingRef) {
            if (fitTimeoutRef) clearTimeout(fitTimeoutRef)
            fitTimeoutRef = setTimeout(() => fitAllNodes(), 300)
          }
        })
        if (container) resizeObserver.observe(container)

        if (networkRef && (memories.length > 0 || nodes.length > 1)) {
          networkRef.stabilize(300)
        }

        return () => {
          initializationRef = false
          if (container) resizeObserver.unobserve(container)
          resizeObserver.disconnect()
          if (networkRef && nodesDatasetRef) {
            networkRef.storePositions()
            nodesDatasetRef
              .get({ fields: ["id", "x", "y"] })
              .forEach((node) => {
                if (node.x != null && node.y != null) {
                  persistedNodePositions.set(node.id as string, {
                    x: node.x,
                    y: node.y,
                  })
                }
              })
            cleanupNodePositions() // Prevent memory leaks
          }
        }
      }
    }

    buildNetwork()
  })

  createEffect(() => {
    if (
      isReady() &&
      (props.memories.length > 0 ||
        (nodesDatasetRef && nodesDatasetRef.length > 1)) &&
      !isFittingRef
    ) {
      if (fitTimeoutRef) clearTimeout(fitTimeoutRef)
      fitTimeoutRef = setTimeout(() => fitAllNodes(), 200)
    }
  })

  // Expose fit function to parent component
  createEffect(() => {
    if (props.onFitReady && fitAllNodes) {
      props.onFitReady(fitAllNodes)
    }
  })

  // Early return for empty state - rendered as Show component in SolidJS
  const showEmptyState = () =>
    props.memories.length === 0 &&
    props.rootNodeConfig.isQueryNode &&
    !isReady() &&
    containerRef?.parentElement?.style.display !== "none"

  return (
    <Show
      when={!showEmptyState()}
      fallback={
        <div class="flex flex-col items-center justify-center flex-1 min-h-[150px] text-muted-foreground text-lg text-center gap-3">
          <Brain size={32} class="text-primary/60" />
          <p class="text-base font-medium">Your Neural Memory Network</p>
          <p class="text-sm opacity-70">
            Search to explore your AI's hippocampus
          </p>
        </div>
      }
    >
      <div
        class="flex flex-col w-full h-full relative"
        data-theme={effectiveTheme()}
      >
        {/* Unified Header Controls - hidden for minimap */}
        <Show when={context() !== "minimap"}>
          <div class="neural-dashboard-header shrink-0 backdrop-blur-md border-b border-border bg-background/95">
            {/* Top Row - Compact Controls */}
            <div class="flex items-center justify-between p-3">
              {/* Left Side - View Toggle */}
              <div class="flex items-center gap-2 flex-1">
                <div class="flex bg-background/80 rounded-full ring-1 ring-primary/70 shadow-sm shadow-primary/50 p-1 h-10">
                  <button
                    onClick={() => {
                      triggerHaptic(HapticPattern.Light)
                      setViewMode("cards")
                    }}
                    class={cn(
                      "px-3 py-1 rounded-full text-xs font-medium transition-all",
                      viewMode() === "cards"
                        ? "bg-primary text-primary-foreground shadow-md"
                        : "text-foreground hover:bg-muted"
                    )}
                  >
                    Cards
                  </button>
                  <button
                    onClick={() => {
                      triggerHaptic(HapticPattern.Light)
                      setViewMode("graph")
                    }}
                    class={cn(
                      "px-3 py-1 rounded-full text-xs font-medium transition-all",
                      viewMode() === "graph"
                        ? "bg-primary text-primary-foreground shadow-md"
                        : "text-foreground hover:bg-muted"
                    )}
                  >
                    Graph
                  </button>
                </div>
              </div>

              {/* Center - Query Title */}
              <div class="flex-1 flex justify-center">
                <div
                  class={`h-10 px-4 md:px-5 rounded-full ring-1 ${badgeColorClass().ring} shadow-sm ${badgeColorClass().shadow} bg-background/80 flex items-center gap-2 max-w-[85vw] md:max-w-xl`}
                >
                  <Target class={`h-4 w-4 ${badgeColorClass().icon}`} />
                  <span
                    class={`query-label truncate max-w-[60vw] md:max-w-none text-sm font-medium ${badgeColorClass().text}`}
                  >
                    {getQueryIndicatorText()}
                  </span>
                </div>
              </div>

              {/* Right Side - Reset and Search Toggle */}
              <div class="flex items-center gap-2 flex-1 justify-end">
                <Show when={props.onReset}>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={handleReset}
                    class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-primary/70 shadow-sm shadow-primary/50 hover:scale-110 hover:ring-primary hover:shadow-md hover:shadow-primary/80 transition-all bg-background/80 hover:bg-background/90"
                    title="Reset to Top Subjects"
                    aria-label="Reset to top subjects"
                  >
                    <RotateCcw class="h-5 w-5 text-foreground" />
                  </Button>
                </Show>
                <Show when={props.onSearch}>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setSearchExpanded(!searchExpanded())}
                    class="h-10 w-10 p-0 rounded-full border-none ring-1 ring-primary/70 shadow-sm shadow-primary/50 hover:scale-110 hover:ring-primary hover:shadow-md hover:shadow-primary/80 transition-all bg-background/80 hover:bg-background/90"
                    title={searchExpanded() ? "Hide Search" : "Show Search"}
                    aria-label={
                      searchExpanded() ? "Hide search" : "Show search"
                    }
                  >
                    <Show
                      when={searchExpanded()}
                      fallback={<Search class="h-5 w-5 text-foreground" />}
                    >
                      <ChevronUp class="h-5 w-5 text-foreground" />
                    </Show>
                  </Button>
                </Show>
              </div>
            </div>

            {/* Collapsible Search Section */}
            <Show when={props.onSearch}>
              <div
                class={cn(
                  "transition-all duration-300 ease-in-out overflow-hidden",
                  searchExpanded()
                    ? "max-h-32 opacity-100"
                    : "max-h-0 opacity-0"
                )}
              >
                <div class="p-3 pt-0">
                  <div class="flex gap-2 items-center">
                    <div class="relative flex-1">
                      <Search class="absolute left-3 top-1/2 transform -translate-y-1/2 text-muted-foreground h-4 w-4 neural-glow" />
                      <Input
                        ref={searchInputRef}
                        placeholder="Search your neural memories..."
                        class="neural-dashboard-search-input pl-10 bg-background/80 border-border/60 focus:border-primary/50 focus:ring-primary/20"
                        onKeyDown={handleKeyDown}
                        disabled={searchLoading()}
                      />
                    </div>
                    <Button
                      onClick={handleSearch}
                      disabled={searchLoading()}
                      class="neural-dashboard-button px-4 bg-primary hover:bg-primary/90 h-9"
                    >
                      <Show when={searchLoading()} fallback="Search">
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </Show>
                    </Button>
                  </div>
                </div>
                <div class="neural-connection mx-3 mb-3"></div>
              </div>
            </Show>
          </div>
        </Show>

        {/* Main Content Area */}
        <div class="flex-1 relative overflow-hidden">
          {/* Network Controls - hidden for minimap */}
          <Show when={viewMode() === "graph" && context() !== "minimap"}>
            <div class="memory-network-controls">
              <button
                class="memory-network-control-button"
                onClick={() => {
                  triggerHaptic(HapticPattern.Light)
                  fitAllNodes()
                }}
                title="Fit to screen"
                aria-label="Fit all nodes to screen"
              >
                <Focus size={18} />
              </button>
              {/* Only show card view button when not in ChatFeed or Widescreen context and showCardViewControls is true */}
              <Show
                when={
                  showCardViewControls() &&
                  context() !== "chatfeed" &&
                  context() !== "widescreen"
                }
              >
                <button
                  class="memory-network-control-button"
                  onClick={() => {
                    triggerHaptic(HapticPattern.Light)
                    setViewMode("cards")
                  }}
                  title="Switch to Card View"
                  aria-label="Switch to card view"
                >
                  <Grid3X3 size={18} />
                </button>
              </Show>
            </div>
          </Show>

          {/* Legend */}
          <Show
            when={viewMode() === "graph" && showLegend()}
            fallback={
              <Show when={viewMode() === "graph" && context() !== "minimap"}>
                <button
                  class="memory-network-legend-toggle"
                  onClick={() => {
                    triggerHaptic(HapticPattern.Light)
                    setShowLegend(true)
                  }}
                  title="Show legend"
                  aria-label="Show legend"
                >
                  <Info size={16} />
                </button>
              </Show>
            }
          >
            <div class="memory-network-legend">
              <div class="legend-header">
                <span class="legend-title">Legend</span>
                <button
                  class="legend-close"
                  onClick={() => {
                    triggerHaptic(HapticPattern.Light)
                    setShowLegend(false)
                  }}
                >
                  <X size={14} />
                </button>
              </div>

              <div class="legend-item">
                <span class="legend-swatch node query"></span>
                <span>Query Root</span>
              </div>
              <div class="legend-item">
                <span class="legend-swatch node memory"></span>
                <span>L2 Memory</span>
              </div>
              <div class="legend-item">
                <span class="legend-swatch node subject"></span>
                <span>L1 Memory</span>
              </div>
              <div class="legend-item">
                <span class="legend-swatch node key-subject"></span>
                <span>Key Subject</span>
              </div>
              <Show when={(props.externalMemories?.length ?? 0) > 0}>
                <div class="legend-item">
                  <span
                    class="legend-swatch node"
                    style={{
                      background: EXTERNAL_MEMORY_COLOR,
                      "border-radius": "2px",
                      transform: "rotate(45deg)",
                      width: "10px",
                      height: "10px",
                    }}
                  ></span>
                  <span>External Memory</span>
                </div>
              </Show>

              <div class="legend-note">Node size = connection count</div>
            </div>
          </Show>

          {/* Network Statistics */}
          <Show
            when={
              viewMode() === "graph" &&
              showNeuralActivity() &&
              context() !== "minimap"
            }
          >
            <div class="memory-network-stats">
              <div class="memory-network-stats-title">
                <div class="flex items-center justify-between">
                  <span>🧠 Neural Activity</span>
                  <button
                    onClick={() => {
                      triggerHaptic(HapticPattern.Light)
                      setShowNeuralActivity(false)
                    }}
                    class="text-white/60 hover:text-white/90 transition-colors p-1 rounded hover:bg-white/10"
                    title="Hide Neural Activity"
                    aria-label="Hide neural activity"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
              <div class="memory-network-stats-item">
                <span>Memories:</span>
                <span class="memory-network-stats-value">
                  {networkStats().totalMemories}
                </span>
              </div>
              <div class="memory-network-stats-item">
                <span>Subjects:</span>
                <span class="memory-network-stats-value">
                  {networkStats().totalSubjects}
                </span>
              </div>
              <div class="memory-network-stats-item">
                <span>Key Subjects:</span>
                <span class="memory-network-stats-value">
                  {networkStats().keySubjects}
                </span>
              </div>
              <div class="memory-network-stats-item">
                <span>Max Depth:</span>
                <span class="memory-network-stats-value">
                  {networkStats().memoryDepth}
                </span>
              </div>
              <div class="memory-network-stats-item">
                <span>Avg Subjects:</span>
                <span class="memory-network-stats-value">
                  {networkStats().avgSubjectsPerMemory}
                </span>
              </div>
            </div>
          </Show>

          {/* Neural Activity Toggle Button (when hidden) */}
          <Show
            when={
              viewMode() === "graph" &&
              !showNeuralActivity() &&
              context() !== "minimap"
            }
          >
            <button
              onClick={() => {
                triggerHaptic(HapticPattern.Light)
                setShowNeuralActivity(true)
              }}
              class="memory-network-control-button"
              style={{
                position: "absolute",
                bottom: "16px",
                left: "16px",
                "z-index": 30,
              }}
              title="Show Neural Activity"
              aria-label="Show neural activity"
            >
              <BarChart3 size={20} />
            </button>
          </Show>

          {/* Floating Memory Preview */}
          <Show when={modalState.type === "memory"}>
            {/* Backdrop for click-outside */}
            <div
              class="fixed inset-0 bg-black/30"
              style={{ "z-index": baseZIndex() }}
              onClick={() => setModalState({ type: "none" })}
            />
            <div
              class="fixed"
              style={{
                "z-index": baseZIndex() + 1,
                left: "50%",
                top: "50%",
                transform: "translate(-50%, -50%)",
              }}
              onClick={(e) => {
                // Prevent clicks inside the modal from bubbling up to the backdrop
                e.stopPropagation()
              }}
            >
              <Show when={modalState.type === "memory"}>
                <MemoryCard
                  memory={
                    (
                      modalState as {
                        type: "memory"
                        memory: Memory
                        position: { x: number; y: number }
                      }
                    ).memory
                  }
                  details={
                    pairDetails()[
                      (
                        modalState as {
                          type: "memory"
                          memory: Memory
                          position: { x: number; y: number }
                        }
                      ).memory.id
                    ]
                  }
                  memoryType={getMemoryType(
                    (
                      modalState as {
                        type: "memory"
                        memory: Memory
                        position: { x: number; y: number }
                      }
                    ).memory
                  )}
                  showCloseButton={true}
                  onClose={() => setModalState({ type: "none" })}
                  onShowChatMessage={(memory) => {
                    // Capture previous memory state before transitioning to chat
                    const prev =
                      modalState.type === "memory"
                        ? {
                            memory: (
                              modalState as {
                                type: "memory"
                                memory: Memory
                                position: { x: number; y: number }
                              }
                            ).memory,
                            position: (
                              modalState as {
                                type: "memory"
                                memory: Memory
                                position: { x: number; y: number }
                              }
                            ).position,
                          }
                        : undefined

                    setModalState({
                      type: "chat",
                      memory,
                      position: prev?.position ?? { x: 0, y: 0 },
                      previousMemory: prev,
                      isAnimatingBack: false,
                    })
                  }}
                  variant="modal"
                />
              </Show>
            </div>
          </Show>

          {/* Floating Key Subject Preview */}
          <Show when={modalState.type === "subject"}>
            {/* Backdrop for click-outside */}
            <div
              class="fixed inset-0 bg-black/30"
              style={{ "z-index": baseZIndex() }}
              onClick={() => setModalState({ type: "none" })}
            />
            <div
              class="memory-preview-card fixed"
              style={{
                "z-index": baseZIndex() + 1,
                left: "50%",
                top: "50%",
                transform: "translate(-50%, -50%)",
              }}
              onClick={(e) => {
                // Prevent clicks inside the modal from bubbling up to the backdrop
                e.stopPropagation()
              }}
            >
              {(() => {
                const subject = (
                  modalState as {
                    type: "subject"
                    subject: PairSubject
                    position: { x: number; y: number }
                  }
                ).subject
                const subjectName = subject.subjectText
                const subjectDescription = subject.description

                return (
                  <>
                    <div class="memory-preview-header">
                      <div class="memory-preview-icon">⭐</div>
                      <div class="memory-preview-title">
                        Key Subject: {subjectName}
                      </div>
                      <div class="flex items-center gap-2 ml-auto">
                        <button
                          onClick={() => setModalState({ type: "none" })}
                          class="p-2 hover:bg-white/10 rounded-lg transition-colors"
                          title="Close"
                          aria-label="Close subject details"
                        >
                          <X size={16} class="text-white/60" />
                        </button>
                      </div>
                    </div>
                    <div class="memory-preview-content">
                      <div class="mb-3">
                        <p class="text-sm text-white/90 mb-2">
                          <strong>Subject:</strong> {subjectName}
                        </p>
                        <Show when={subjectDescription}>
                          <p class="text-sm text-white/80 mb-2">
                            <strong>Description:</strong> {subjectDescription}
                          </p>
                        </Show>
                      </div>

                      <div class="mb-4 p-4 bg-white/5 rounded-lg">
                        <h4 class="text-sm font-semibold text-blue-400 mb-3">
                          📊 Statistics
                        </h4>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                          <div class="flex justify-between">
                            <span class="text-white/70">
                              Total Connections:
                            </span>
                            <span class="font-medium text-green-400">
                              {subject.pairCount}
                            </span>
                          </div>
                          <div class="flex justify-between">
                            <span class="text-white/70">Subject Type:</span>
                            <span class="font-medium text-yellow-400">
                              {subject.isKeySubject ? "Key Subject" : "Regular"}
                            </span>
                          </div>
                          <div class="flex justify-between">
                            <span class="text-white/70">Network Impact:</span>
                            <span class="font-medium text-purple-400">
                              {(
                                (subject.pairCount /
                                  networkStats().totalMemories) *
                                100
                              ).toFixed(1)}
                              %
                            </span>
                          </div>
                          <div class="flex justify-between">
                            <span class="text-white/70">Relevance Score:</span>
                            <span class="font-medium text-orange-400">
                              {Math.min(subject.pairCount * 20, 100)}%
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </Show>

          {/* Floating External Memory Preview */}
          <Show when={modalState.type === "external"}>
            {/* Backdrop for click-outside */}
            <div
              class="fixed inset-0 z-9999 bg-black/30"
              onClick={() => setModalState({ type: "none" })}
            />
            <div
              class="memory-preview-card fixed z-10000"
              style={{
                left: "50%",
                top: "50%",
                transform: "translate(-50%, -50%)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {(() => {
                const extMem = (
                  modalState as {
                    type: "external"
                    externalMemory: ExternalMemory
                    position: Position
                  }
                ).externalMemory

                const sourceColors: Record<string, string> = {
                  cursor: "#3B82F6",
                  "claude-code": "#8B5CF6",
                  mcp: "#71717A",
                  note: "#22C55E",
                  document: "#F59E0B",
                }
                const sourceColor =
                  sourceColors[extMem.source?.toLowerCase()] ?? "#71717A"
                const sourceLabel = extMem.source || "External"

                return (
                  <>
                    <div class="memory-preview-header">
                      <div class="memory-preview-icon">🔗</div>
                      <div class="memory-preview-title">External Memory</div>
                      <div class="flex items-center gap-2 ml-auto">
                        <button
                          onClick={() => setModalState({ type: "none" })}
                          class="p-2 hover:bg-white/10 rounded-lg transition-colors"
                          title="Close"
                        >
                          <X size={16} class="text-white/60" />
                        </button>
                      </div>
                    </div>
                    <div class="memory-preview-content">
                      <div class="flex items-center gap-2 mb-3">
                        <span
                          class="text-[11px] font-semibold text-white px-2 py-0.5 rounded"
                          style={{ background: sourceColor }}
                        >
                          {sourceLabel}
                        </span>
                        <Show
                          when={
                            extMem.similarity != null && extMem.similarity! > 0
                          }
                        >
                          <span class="text-xs font-mono text-white/60 bg-white/10 px-2 py-0.5 rounded">
                            {Math.round(extMem.similarity! * 100)}% match
                          </span>
                        </Show>
                      </div>
                      <Show when={extMem.sourceContext}>
                        <p class="text-xs text-white/50 font-mono mb-3">
                          {extMem.sourceContext}
                        </p>
                      </Show>
                      <div class="bg-white/5 rounded-lg p-3 mb-3">
                        <p class="text-sm text-white/90 whitespace-pre-wrap leading-relaxed">
                          {extMem.content}
                        </p>
                      </div>
                      <Show when={extMem.description}>
                        <div class="border-t border-white/10 pt-3">
                          <h5 class="text-xs font-semibold text-white/60 mb-1">
                            Description
                          </h5>
                          <p class="text-sm text-white/80 italic">
                            {extMem.description}
                          </p>
                        </div>
                      </Show>
                      <div class="mt-3 text-xs text-white/40">
                        {new Date(extMem.timestamp).toLocaleString()}
                      </div>
                    </div>
                  </>
                )
              })()}
            </div>
          </Show>

          {/* Floating Chat Message View - Use portal-like approach */}
          <Show when={modalState.type === "chat"}>
            {/* Backdrop for click-outside */}
            <div
              class="fixed inset-0 bg-black/30"
              style={{ "z-index": baseZIndex() + 2 }}
              onClick={() => setModalState({ type: "none" })}
            />
            <div
              class={`memory-preview-card chat-message-modal fixed transition-all duration-300 ease-in-out ${
                modalState.type === "chat" && modalState.isAnimatingBack
                  ? "animate-slide-out-left"
                  : "animate-slide-in-right"
              }`}
              style={{
                "z-index": baseZIndex() + 3,
                // Force visibility on mobile
                visibility: "visible",
                opacity: 1,
              }}
              onClick={(e) => {
                // Prevent clicks inside the modal from bubbling up to the backdrop
                e.stopPropagation()
              }}
            >
              {(() => {
                const chatState = modalState as {
                  type: "chat"
                  memory: Memory
                  position: { x: number; y: number }
                  previousMemory?: {
                    memory: Memory
                    position: { x: number; y: number }
                  }
                  isAnimatingBack?: boolean
                }
                const memory = chatState.memory

                // Edge case: memory object validation
                if (!memory || !memory.id) {
                  return (
                    <div class="p-4 text-center">
                      <div class="text-red-400 mb-2">⚠️</div>
                      <div class="text-white/80">Invalid memory data</div>
                      <button
                        onClick={() => setModalState({ type: "none" })}
                        class="mt-4 px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
                      >
                        Close
                      </button>
                    </div>
                  )
                }

                return (
                  <>
                    <div class="memory-preview-header">
                      <div class="memory-preview-icon">💬</div>
                      <div class="memory-preview-title">Chat Messages</div>
                      <div class="flex items-center gap-2 ml-auto">
                        <Show when={chatState.previousMemory}>
                          <button
                            onClick={() => {
                              // Set isAnimatingBack to true while preserving other state
                              setModalState({
                                type: "chat",
                                memory: chatState.memory,
                                position: chatState.position,
                                previousMemory: chatState.previousMemory,
                                isAnimatingBack: true,
                              })
                              setTimeout(() => {
                                const prev = chatState.previousMemory
                                if (prev) {
                                  setModalState({
                                    type: "memory",
                                    memory: prev.memory,
                                    position: prev.position,
                                  })
                                } else {
                                  setModalState({ type: "none" })
                                }
                              }, 300)
                            }}
                            class="p-2 hover:bg-white/10 rounded-lg transition-colors"
                            title="Back to Memory Details"
                            aria-label="Back to memory details"
                          >
                            <ArrowLeft size={16} class="text-gray-400" />
                          </button>
                        </Show>
                        <button
                          onClick={() => setModalState({ type: "none" })}
                          class="p-2 hover:bg-white/10 rounded-lg transition-colors"
                          title="Close"
                          aria-label="Close memory details"
                        >
                          <X size={16} class="text-gray-400" />
                        </button>
                      </div>
                    </div>
                    <div class="memory-preview-content chat-message-content">
                      <div class="space-y-6">
                        {(() => {
                          const { prompt, response } = getMemoryText(memory)
                          return (
                            <>
                              {/* User message */}
                              <ChatMessage
                                content={prompt || "No prompt available"}
                                timestamp={memory.timestamp || new Date()}
                                isUser={true}
                                hideActions={{
                                  delete: true,
                                  memories: true,
                                }}
                                menuProps={{
                                  id: memory.id,
                                  onShowMemories: () => {
                                    // Handle show memories if needed
                                  },
                                }}
                              />

                              {/* Assistant message */}
                              <ChatMessage
                                content={response || "No response available"}
                                timestamp={memory.timestamp || new Date()}
                                isUser={false}
                                hideActions={{
                                  delete: true,
                                  memories: true,
                                }}
                                menuProps={{
                                  id: memory.id,
                                  onShowMemories: () => {
                                    // Handle show memories if needed
                                  },
                                }}
                              />
                            </>
                          )
                        })()}
                      </div>
                    </div>
                    {/* Delete button footer */}
                    <div class="flex justify-end p-3 border-t border-white/10 bg-background/5">
                      <Button
                        variant="destructive"
                        onClick={() => {
                          confirmMemoryDeletion(memory.id, {
                            onSuccess: () => {
                              // Close the modal and update the network
                              setModalState({ type: "none" })
                              deleteMemoryFromNetwork(memory.id)
                            },
                          })
                        }}
                        class="flex items-center gap-2"
                      >
                        <Trash size={16} /> Delete Memory
                      </Button>
                    </div>
                  </>
                )
              })()}
            </div>
            {/* Click outside to close */}
            <div
              class="absolute inset-0 -z-10"
              onClick={() => setModalState({ type: "none" })}
            />
          </Show>

          <div
            ref={(el) => (containerRef = el)}
            class="absolute inset-0 w-full h-full overflow-hidden"
            style={{
              visibility: isReady() ? "visible" : "hidden",
              background:
                effectiveTheme() === "light"
                  ? "linear-gradient(180deg, #fafafa 0%, #ffffff 100%)"
                  : `linear-gradient(
                    135deg,
                    rgba(114, 137, 218, 0.25) 0%,
                    rgba(46, 204, 113, 0.25) 50%,
                    rgba(241, 196, 15, 0.25) 100%
                  ),
                  rgb(25, 25, 25)`,
              "backdrop-filter": "blur(0.5px)",
              position: "relative",
            }}
          >
            {/* Subtle glass overlay */}
            <div
              class="absolute inset-0 pointer-events-none"
              style={{
                background: `
                radial-gradient(circle at 10% 20%, rgba(255, 255, 255, 0.08) 0%, transparent 30%),
                radial-gradient(circle at 90% 90%, rgba(255, 255, 255, 0.06) 0%, transparent 40%),
                radial-gradient(circle at 70% 10%, rgba(147, 197, 253, 0.04) 0%, transparent 35%)
              `,
                "mix-blend-mode": "soft-light",
              }}
            />
          </div>

          {/* Card View */}
          <Show when={viewMode() === "cards"}>
            <div class="absolute inset-0 w-full h-full bg-background flex flex-col overflow-hidden">
              {/* Card Content */}
              <div class="flex-1 p-4 overflow-hidden">
                <Show
                  when={rankedMemories().length > 0}
                  fallback={
                    <div class="text-center text-muted-foreground">
                      <Brain size={48} class="mx-auto mb-4 opacity-50" />
                      <p>No memories found</p>
                    </div>
                  }
                >
                  <div class="w-full h-full">
                    <Show when={rankedMemories()[currentCardIndex()]}>
                      <MemoryCard
                        memory={rankedMemories()[currentCardIndex()].memory}
                        details={
                          pairDetails()[
                            rankedMemories()[currentCardIndex()].memory.id
                          ]
                        }
                        memoryType={getMemoryType(
                          rankedMemories()[currentCardIndex()].memory
                        )}
                        rankDisplay={
                          rankedMemories()[currentCardIndex()].depth === 1
                            ? `#${rankedMemories()[currentCardIndex()].rank}`
                            : `#${rankedMemories()[currentCardIndex()].parentRank}.${rankedMemories()[currentCardIndex()].childRank}`
                        }
                        showRank={true}
                        onShowChatMessage={(memory) => {
                          // Set the chat message modal (discriminated union ensures no conflicts)
                          setModalState({
                            type: "chat",
                            memory,
                            position: { x: 0, y: 0 },
                            isAnimatingBack: false,
                          })
                        }}
                        variant="card"
                        class="w-full h-full"
                      />
                    </Show>
                  </div>
                </Show>
              </div>

              {/* Navigation Controls */}
              <div class="p-3 border-t border-border flex-shrink-0">
                {/* Slider */}
                <div class="px-2 mb-2">
                  <SliderPrimitive
                    value={[currentCardIndex()]}
                    minValue={0}
                    maxValue={Math.max(0, rankedMemories().length - 1)}
                    step={1}
                    onChange={(value) => setCurrentCardIndex(value[0])}
                    class="relative flex w-full touch-none items-center select-none"
                    aria-label="Navigate memory cards"
                  >
                    <SliderPrimitive.Track class="bg-muted relative grow overflow-hidden rounded-full h-3 w-full">
                      <SliderPrimitive.Fill class="bg-primary absolute h-full" />
                    </SliderPrimitive.Track>
                    <SliderPrimitive.Thumb class="border-primary bg-background ring-ring/50 block size-7 shrink-0 rounded-full border-2 shadow-md transition-[color,box-shadow] hover:ring-4 focus-visible:ring-4 focus-visible:outline-hidden" />
                  </SliderPrimitive>
                </div>

                {/* Card Counter */}
                <div class="text-center mb-2">
                  <div class="text-sm text-muted-foreground">
                    {currentCardIndex() + 1} of {rankedMemories().length}
                  </div>
                </div>

                {/* Navigation Buttons */}
                <div class="flex items-center justify-between">
                  <button
                    onClick={() =>
                      setCurrentCardIndex(Math.max(0, currentCardIndex() - 1))
                    }
                    disabled={currentCardIndex() === 0}
                    class="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft size={16} />
                    Previous
                  </button>

                  <button
                    onClick={() =>
                      setCurrentCardIndex(
                        Math.min(
                          rankedMemories().length - 1,
                          currentCardIndex() + 1
                        )
                      )
                    }
                    disabled={
                      currentCardIndex() === rankedMemories().length - 1
                    }
                    class="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    Next
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </div>
          </Show>

          <Show
            when={
              !isReady() &&
              nodesDatasetRef !== null &&
              (nodesDatasetRef as DataSet<Node>).length > 0
            }
          >
            <div class="memory-network-loading">
              <div class="memory-network-loading-spinner"></div>
              <div class="memory-network-loading-text">
                Mapping your neural pathways...
              </div>
            </div>
          </Show>
        </div>
      </div>
    </Show>
  )
}

export default MemoriesNetworkGraph
