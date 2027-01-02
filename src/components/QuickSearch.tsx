import {
  mainAgentVisibleName,
  resolveMainAgentIdentity,
} from "@/lib/mainAgentIdentity"
import { queryData } from "@/lib/queryData"
import { useNavigate } from "@solidjs/router"
import { FileText, Loader2 } from "lucide-solid"
import {
  Bot,
  Hash,
  MessageSquare,
  Pin,
  Search,
  Sparkles,
  Workflow,
  X,
} from "@/components/shell/AppIcons"
import {
  Component,
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { createHotkeys } from "@/lib/hotkeys"
import { AppIcon } from "@/components/apps/AppIcon"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { requestConnectorManager } from "@/components/apps/connectorManagerRequest"
import { useConnectedAppSearch } from "@/hooks/useConnectedAppSearch"
import {
  type ConnectedAppResult,
  searchConnectedApps,
} from "@/lib/connectedAppSearch"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useComposeContext } from "@/contexts/ComposeContext"
import { msg, Plural, T, useT, Var } from "@/i18n"
import { useUnifiedMemorySearch } from "@/hooks/useUnifiedMemorySearch"
import { setPendingMemory } from "@/hooks/useMemoryNodeViewer"
import {
  normalizeSettingsSurfaceTab,
  requestSettings,
  requestSubjectView,
  requestThreadView,
} from "@/hooks/useHomeScreen"
import {
  isSettingsNavItemVisible,
  settingsHeadingForTab,
  type SettingsNavItem,
  settingsNavItems,
} from "@/components/modals/Settings/settingsNav"
import type { Capability } from "@/capabilities/schema"
import { parseCapabilityDeepLink } from "@/capabilities/deepLink"
import { useCachedFeatureLookup } from "@/hooks/useFeatures"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useChatAgentDirectory } from "@/hooks/useChatAgentDirectory"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { track } from "@/lib/analytics"
import { busyControlAttrs } from "@/lib/busyControlAttrs"
import { moveFocusFromPressed } from "@/lib/restoreFocusIfDropped"
import { restoreFocusAfterModalClose } from "@/lib/modal-accessibility"
import { interfaceSpatialMotionAllowed } from "@/lib/interfaceMotion"
import { cn } from "@/lib/utils"
import type { ChatAgent } from "@/api/chatAgents"
import type { Memory } from "@/api/memories"
import {
  getDisambiguationHints,
  getProvenanceBadge,
  getTemporalBadge,
  hasChronologicalTrailContext,
} from "@/components/chat-message/memoryProvenance"
import { isSearchCardSession, type Session } from "@/api/sessions"
import { synthesizeAgentMainThread } from "@/components/threads/agentFolders"
import { isPaneAgent } from "@/components/shell/agentPane"
import {
  isRouterEndpointAgent,
  withoutDittoCode,
} from "@/components/shell/dittoCodeFilter"
import {
  ExternalChatAvatar,
  externalChatAvatarSource,
  hasExternalChatIdentity,
} from "@/components/shell/ExternalChatAvatar"
import type { Subject } from "@/types/common"
import { useRecentArtifactsInfinite } from "@/hooks/useAgentArtifacts"
import {
  requestArtifactWorkspaceMode,
  useArtifactViewer,
} from "@/hooks/useArtifactViewer"
import { ModalId, useModal } from "@/hooks/useModal"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { parsePathToView } from "@/lib/viewRoutes"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { memorySearchDisplay } from "@/lib/memory-display"
import { useAutomationsList } from "@/hooks/useAutomations"
import { useRecipesList } from "@/hooks/useRecipes"
import { buildWorkflowRows } from "@/components/workflows/workflowRow"
import { openWorkflowTarget } from "@/components/workflows/workflowNavigation"
import {
  searchWorkflowRows,
  type WorkflowSearchResult,
} from "@/components/workflows/workflowSearch"
import { isComposingKey } from "@/lib/isComposingKey"

// The capability manifest (about 90 KB) is only read once someone searches, so
// it loads when the panel opens, not with the app (DITTO-2802).
type CapabilitySearch = typeof import("@/capabilities").searchCapabilities
let capabilitySearchLoad: Promise<CapabilitySearch> | undefined
let capabilitySearchLoaded: CapabilitySearch | undefined
const loadCapabilitySearch = (): Promise<CapabilitySearch> =>
  (capabilitySearchLoad ??= import("@/capabilities").then(
    (module) => {
      capabilitySearchLoaded = module.searchCapabilities
      return module.searchCapabilities
    },
    (error: unknown) => {
      // A failed chunk load is retried by the next open.
      capabilitySearchLoad = undefined
      throw error
    }
  ))

// The kinds of result this palette can show. One component, configured by
// props — the global ⌘K search shows all of them; the agent/thread picker
// (the new-chat center tap) passes sections={["agents", "settings"]}.
export type QuickSearchSection =
  | "agents"
  | "apps"
  | "workflows"
  | "settings"
  | "subjects"
  | "memories"
  | "files"
const ALL_SECTIONS: QuickSearchSection[] = [
  "agents",
  "apps",
  "workflows",
  "settings",
  "subjects",
  "memories",
  "files",
]

interface QuickSearchProps {
  isOpen: boolean
  onClose: () => void
  /** Explicit dismissal may restore the trigger; result activation owns focus. */
  onDismiss?: () => void
  /** Render as the primary Search surface instead of a modal dialog. */
  presentation?: "dialog" | "surface" | "header"
  /** Anchor element for positioning (the search button) */
  anchorRef?: HTMLElement
  /** Which result sections to show. Defaults to all (the global ⌘K search). */
  sections?: QuickSearchSection[]
  /**
   * Show the agent/thread list even before the user types (so the picker opens
   * straight onto the agent list). Defaults to false (type-to-search).
   */
  showAgentsWhenEmpty?: boolean
  /** Override the input placeholder. */
  placeholder?: string
  /**
   * Seeds the field on mount and runs the search immediately. The V2 search
   * surface uses this to carry a term over from the shell entry points, which
   * set it before navigating here.
   */
  initialQuery?: string
  /**
   * When set, picking an agent calls this instead of navigating to its thread —
   * lets a host (e.g. the new-chat composer) use the palette purely to choose a
   * target. Settings results still navigate.
   */
  onSelectThread?: (thread: QuickSearchThreadResult) => void
}

type QuickSearchThreadResult = Pick<Session, "title" | "type" | "updatedAt"> & {
  id: string | null
  description?: string
  pinned?: boolean
  session?: Session
}

type QuickSearchNavigationResult =
  | { key: string; type: "file"; artifact: AgentArtifact }
  | {
      key: string
      type: "thread"
      thread: QuickSearchThreadResult
    }
  | {
      key: string
      type: "workflow"
      workflow: WorkflowSearchResult
    }
  | {
      key: string
      type: "app"
      app: ConnectedAppResult
    }
  | {
      key: string
      type: "settings"
      setting: SettingsNavItem
    }
  | {
      key: string
      type: "subject"
      subject: Subject
    }
  | {
      key: string
      type: "memory"
      memory: Memory
    }
  | {
      key: string
      type: "feature"
      feature: Capability
    }

// Result kinds retain semantic grouping without introducing decorative color.
// The approved V2 direction is monochrome; labels and icons carry the type.
type AccentKey = "blue" | "gold" | "green" | "red" | "purple"

const MONOCHROME_ACCENT = {
  header: "text-foreground",
  chip: "border-border bg-muted text-foreground",
  rowSelected: "is-highlighted border-border bg-muted",
  rowHover: "hover:border-border hover:bg-muted/50",
  titleSelected: "font-semibold text-foreground",
}

const ACCENTS: Record<AccentKey, typeof MONOCHROME_ACCENT> = {
  blue: MONOCHROME_ACCENT,
  gold: MONOCHROME_ACCENT,
  green: MONOCHROME_ACCENT,
  red: MONOCHROME_ACCENT,
  purple: MONOCHROME_ACCENT,
}

const SECTION_HEADER_BASE =
  "quick-search-section text-[10px] font-semibold uppercase tracking-wide px-1 mb-2"
const ROW_BASE =
  "quick-search-result w-full min-w-0 flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors text-left cursor-pointer border border-transparent"
const CHIP_BASE =
  "quick-search-result-icon flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border [&_svg]:h-4 [&_svg]:w-4"

const QuickSearch: Component<QuickSearchProps> = (props) => {
  const t = useT()
  const navigate = useNavigate()
  const isSurface = () => props.presentation === "surface"
  const isHeader = () => props.presentation === "header"
  const isDialog = () => !isSurface() && !isHeader()
  let dismissed = false
  let dialogReturnFocus: HTMLElement | null = null
  const dismiss = () => {
    dismissed = true
    const close = props.onDismiss ?? props.onClose
    close()
  }
  const unifiedSearch = useUnifiedMemorySearch()
  const { focusMainInput, message, setMessage } = useComposeContext()
  const surfaces = useSurfaceCoordinator()
  const modal = useModal()
  const {
    activeThreadId,
    setActiveThreadId,
    sessions,
    sidebarAgents,
    registerThreadMetadata,
    hasNextPage: hasMoreSessions,
    fetchNextPage: fetchMoreSessions,
    isError: sessionsFailed,
    refetchThreads,
  } = useThreads()
  const activeKgID = useActiveGraphKgID()

  const [inputValue, setInputValue] = createSignal(props.initialQuery ?? "")
  const [inputRef, setInputRef] = createSignal<HTMLInputElement | null>(null)
  const [selectedResultKey, setSelectedResultKey] = createSignal<string | null>(
    null
  )
  const [memoryContentSearchEnabled, setMemoryContentSearchEnabled] =
    createSignal(false)
  const [panelRef, setPanelRef] = createSignal<HTMLDivElement>()
  let debounceTimer: ReturnType<typeof setTimeout> | undefined
  let headerExitTimer: ReturnType<typeof setTimeout> | undefined
  const [presentedOpen, setPresentedOpen] = createSignal(props.isOpen)
  const isHeaderClosing = () => isHeader() && !props.isOpen && presentedOpen()

  // The attached header card owns the exit animation. Retain its real results
  // until that edge retracts; the closed palette is immediately inert.
  const displayed = <T,>(read: () => T) => {
    const current = createMemo(read)
    return createMemo<T>((previous) =>
      isHeaderClosing() && previous !== undefined ? previous : current()
    )
  }

  const [capabilitySearch, setCapabilitySearch] = createSignal<
    { search: CapabilitySearch } | undefined
  >(capabilitySearchLoaded ? { search: capabilitySearchLoaded } : undefined)
  let capabilitySearchRequested = !!capabilitySearchLoaded
  // Loads when the global palette opens. A failed load is logged and tried
  // again on the next keystroke while the panel is open; until then Features
  // stays empty and the other groups still answer.
  createEffect(
    () => (props.isOpen && props.sections === undefined ? inputValue() : null),
    (input) => {
      if (input === null || capabilitySearchRequested) return
      capabilitySearchRequested = true
      loadCapabilitySearch().then(
        (search) => setCapabilitySearch({ search }),
        (error: unknown) => {
          console.warn("[quick-search] capability search unavailable", error)
          capabilitySearchRequested = false
        }
      )
    }
  )

  const sections = createMemo(() => props.sections ?? ALL_SECTIONS)
  const hasSection = (s: QuickSearchSection) => sections().includes(s)
  // Memory/subject content search only runs for an explicit memory/category
  // invocation. The default global palette uses metadata search for people,
  // contacts, agents and settings, and must not download old message bodies just
  // because the user typed a name or handle.
  const memorySearchEnabled = createMemo(
    () =>
      memoryContentSearchEnabled() ||
      (props.sections !== undefined &&
        (hasSection("subjects") || hasSection("memories")))
  )
  const canEnableMemoryContentSearch = createMemo(
    () =>
      props.sections === undefined &&
      (hasSection("subjects") || hasSection("memories")) &&
      !!inputValue().trim() &&
      !memoryContentSearchEnabled()
  )
  const { viewArtifact } = useArtifactViewer()
  const [fileQuery, setFileQuery] = createSignal(
    props.initialQuery?.trim() ?? ""
  )
  createEffect(
    () => inputValue().trim(),
    (value) => {
      const timer = setTimeout(() => setFileQuery(value), 250)
      return () => clearTimeout(timer)
    }
  )
  const filesEnabled = () =>
    props.isOpen && hasSection("files") && fileQuery().length >= 2
  const fileSearch = useRecentArtifactsInfinite({
    enabled: filesEnabled,
    query: fileQuery,
    pageSize: () => 5,
  })
  const filesFailed = () =>
    filesEnabled() && fileQuery() === inputValue().trim() && fileSearch.isError
  const fileResults = displayed(() =>
    !presentedOpen() ||
    !hasSection("files") ||
    fileQuery().length < 2 ||
    fileQuery() !== inputValue().trim() ||
    fileSearch.isPending
      ? []
      : (queryData(fileSearch)
          ?.pages.flatMap((page) => page.items)
          .slice(0, 5) ?? [])
  )
  const filesLoading = displayed(
    () =>
      presentedOpen() &&
      hasSection("files") &&
      inputValue().trim().length >= 2 &&
      (fileSearch.isPending || fileQuery() !== inputValue().trim())
  )
  const fileResultKey = (file: AgentArtifact) =>
    `file-${encodeURIComponent(file.agentId)}-${encodeURIComponent(file.id)}`
  const handleFileClick = (file: AgentArtifact) => {
    props.onClose()
    viewArtifact(file.id, file.agentId)
  }
  const serverThreadSearch = useThreadSearch(() =>
    hasSection("agents") ? inputValue() : ""
  )
  const normalizedThreadTerm = () =>
    inputValue().trim().slice(0, 128).toLowerCase()
  // The chat picker before any typing. The loaded chats are one page, and Ditto
  // Code and Router tasks can fill most of it, so the agents come from the
  // sidebar's directory.
  const browsingAgents = () =>
    hasSection("agents") &&
    !!props.showAgentsWhenEmpty &&
    !normalizedThreadTerm()
  const agentDirectory = useChatAgentDirectory(
    () => presentedOpen() && browsingAgents(),
    () => ""
  )
  const directoryAgents = createMemo(() =>
    props.showAgentsWhenEmpty
      ? [...agentDirectory.agents(), ...agentDirectory.firstPartyApps()].filter(
          (agent) => isPaneAgent(agent) && !isRouterEndpointAgent(agent)
        )
      : []
  )
  const mainIdentity = createMemo(() =>
    resolveMainAgentIdentity(
      activeKgID(),
      [...sidebarAgents(), ...directoryAgents()],
      sessions()
    )
  )
  // The main agent's row has no id; its stored thread is "main", or a Space's
  // own id.
  const isMainThreadId = (id: string | null) =>
    id === null || id === "main" || id === mainIdentity().mainThreadId
  const isActiveThread = (thread: QuickSearchThreadResult) =>
    thread.id === null
      ? isMainThreadId(activeThreadId())
      : activeThreadId() === thread.id

  const serverThreadsCurrent = () => {
    const term = normalizedThreadTerm()
    if (!term) return true
    const settled = serverThreadSearch.settledQuery?.()?.toLowerCase()
    return settled === undefined || settled === term
  }
  const threadSearchEnabled = () =>
    presentedOpen() &&
    hasSection("agents") &&
    !!normalizedThreadTerm() &&
    (serverThreadSearch.isEnabled?.() ?? true)
  const threadsLoading = displayed(
    () =>
      threadSearchEnabled() &&
      (!serverThreadsCurrent() || serverThreadSearch.isPending())
  )
  const threadsFailed = displayed(
    () =>
      threadSearchEnabled() &&
      serverThreadsCurrent() &&
      serverThreadSearch.isError()
  )

  const threadResults = displayed(() => {
    if (!hasSection("agents")) return []
    const term = inputValue().trim().toLowerCase()
    // The picker (showAgentsWhenEmpty) lists agents before any typing; the
    // global search waits for a term.
    if (!term && !props.showAgentsWhenEmpty) return []

    const mainThread: QuickSearchThreadResult = {
      id: null,
      title: mainAgentVisibleName(mainIdentity().name, t(msg("Ditto"))),
      type: "chat",
      updatedAt: "",
      description: t(msg("All conversations")),
    }

    // Order: the main agent first, then the user's pinned agents, then the rest by
    // recency (newest first). Within each group we sort by recency. The render
    // inserts "Pinned"/"Recent" section labels at the group boundaries.
    const byRecency = (
      a: QuickSearchThreadResult,
      b: QuickSearchThreadResult
    ) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    // Search cards have their own surface; listing their backing sessions here
    // would duplicate them as agents. Neither the bounded sidebar endpoint nor
    // its search excludes them, so filter both sources.
    // Ditto Code tasks, and the Ditto Code endpoint's agent, live in Code:
    // search leaves them out the way the Chats rail does. The loaded thread
    // list joins the matches so a task's agent is recognised even when none
    // of its threads matched the term.
    const matchedSessions = term
      ? serverThreadsCurrent()
        ? serverThreadSearch.sessions()
        : []
      : sessions()
    const chats = withoutDittoCode(
      [...matchedSessions, ...sessions()],
      !term
        ? directoryAgents()
        : serverThreadsCurrent()
          ? serverThreadSearch.agents()
          : []
    )
    const chatIds = new Set(chats.sessions.map((session) => session.id))
    const sourceSessions = matchedSessions.filter(
      (session) => chatIds.has(session.id) && !isSearchCardSession(session)
    )
    const sourceAgents = chats.agents
    const sessionThreads = sourceSessions.map<QuickSearchThreadResult>(
      (session) => ({
        id: session.id,
        title: session.title,
        type: session.type,
        updatedAt: session.updatedAt,
        pinned: session.pinned,
        session,
      })
    )
    const standaloneAgentThreads = standaloneAgentSessions(
      sourceSessions,
      sourceAgents,
      // The picker lists an agent even when only its side chats are loaded.
      { claimByChat: !!term }
    ).map<QuickSearchThreadResult>((session) => ({
      id: session.id,
      title: session.title,
      type: session.type,
      updatedAt: session.updatedAt,
      pinned: session.pinned,
      session,
      description: t(msg("Agent")),
    }))
    // The main agent's own thread comes back under its stored title ("Main
    // Agent"). It is the chat `mainThread` opens, so a match on it shows that
    // row instead of a second one.
    const isMainRow = (thread: QuickSearchThreadResult) =>
      isMainThreadId(thread.id)
    if (term) {
      const matches = [...sessionThreads, ...standaloneAgentThreads]
      const mainMatches =
        searchableThreadText(mainThread).includes(term) ||
        matches.some(isMainRow)
          ? [mainThread]
          : []
      return dedupeThreadResults([
        ...mainMatches,
        ...matches.filter((thread) => !isMainRow(thread)),
      ])
    }
    const childThreads = dedupeThreadResults([
      ...sessionThreads,
      ...standaloneAgentThreads,
    ]).filter((thread) => !isMainRow(thread))
    const pinnedThreads = childThreads.filter((t) => t.pinned).sort(byRecency)
    const recentThreads = childThreads.filter((t) => !t.pinned).sort(byRecency)

    return [mainThread, ...pinnedThreads, ...recentThreads].filter((thread) =>
      searchableThreadText(thread).includes(term)
    )
  })

  // External chats (Telegram, Discord, GroupMe, …) show the person's or
  // group's photo, else their app's icon, instead of the generic bot chip
  // (DITTO-2380). Agent metadata fills in a provider a session omits: the
  // loaded rows' agents cover the empty-query picker, and the server search's
  // agents (which win) cover typed searches that reach older chats.
  const searchAgentsById = createMemo(
    () =>
      new Map(
        [
          ...directoryAgents(),
          ...sidebarAgents(),
          ...serverThreadSearch.agents(),
        ].map((agent) => [agent.id, agent])
      )
  )
  const externalAvatar = (thread: QuickSearchThreadResult) => {
    if (thread.type !== "external" || !thread.session) return undefined
    const agentId = thread.session.agentId
    const source = externalChatAvatarSource(
      thread.session,
      agentId ? searchAgentsById().get(agentId) : undefined
    )
    return hasExternalChatIdentity(source) ? source : undefined
  }

  // Show every agent — the results container scrolls (max-h-[60vh]).
  const visibleThreadResults = createMemo(() => threadResults())
  const [loadingMore, setLoadingMore] = createSignal(false)
  const loadMoreFailed = () =>
    !loadingMore() && (agentDirectory.isError() || sessionsFailed())
  const canLoadMoreAgents = () =>
    browsingAgents() &&
    (agentDirectory.hasNextPage() || hasMoreSessions() || loadMoreFailed())
  const loadMoreAgents = async () => {
    const shown = threadResults().length
    setLoadingMore(true)
    try {
      // A page can hold only Ditto Code tasks, which the list leaves out. Read
      // on, up to a limit, so a press shows something new when there is any.
      for (let page = 0; page < 5; page += 1) {
        const reads: Promise<unknown>[] = []
        if (agentDirectory.isError())
          reads.push(Promise.resolve(agentDirectory.retry()))
        else if (agentDirectory.hasNextPage())
          reads.push(agentDirectory.fetchNextPage())
        if (hasMoreSessions()) reads.push(fetchMoreSessions())
        else if (sessionsFailed()) reads.push(refetchThreads())
        if (reads.length === 0) return
        await Promise.all(reads)
        flush()
        if (
          !browsingAgents() ||
          threadResults().length > shown ||
          agentDirectory.isError() ||
          sessionsFailed()
        )
          return
      }
    } finally {
      setLoadingMore(false)
    }
  }

  // Workflows by name (DITTO-1984), from the two lists the Workflows page
  // merges. Both load only once a term is typed; the names are matched here.
  const workflowsEnabled = () =>
    props.isOpen && hasSection("workflows") && !!inputValue().trim()
  const automationsList = useAutomationsList({ enabled: workflowsEnabled })
  const recipesList = useRecipesList({ enabled: workflowsEnabled })
  const workflowResults = displayed(() => {
    if (!presentedOpen() || !hasSection("workflows")) return []
    const term = inputValue().trim()
    if (!term) return []
    return searchWorkflowRows(
      buildWorkflowRows(
        queryData(automationsList)?.automations ?? [],
        queryData(recipesList)?.recipes ?? []
      ),
      term
    )
  })
  const visibleWorkflowResults = createMemo(() => workflowResults().slice(0, 5))
  // Until both lists answer, "no matches" would be a claim nobody checked
  // (DITTO-2199): show a status row instead, and a retry row if one failed.
  const workflowLists = [automationsList, recipesList]
  const workflowsLoading = displayed(
    () =>
      presentedOpen() &&
      workflowsEnabled() &&
      workflowLists.some((list) => list.isPending)
  )
  const failedWorkflowLists = () =>
    workflowLists.filter((list) => list.isError && !list.isRefetchError)
  const workflowsFailed = displayed(
    () =>
      presentedOpen() &&
      workflowsEnabled() &&
      !workflowsLoading() &&
      failedWorkflowLists().length > 0
  )
  const retryWorkflows = () => {
    for (const list of failedWorkflowLists()) void list.refetch()
  }

  const featureOn = useCachedFeatureLookup()
  // Connected apps by name (DITTO-3540). Like workflows, the lists load only
  // once a term is typed and the names are matched here.
  const connectedApps = useConnectedAppSearch(
    () => props.isOpen && hasSection("apps") && !!inputValue().trim()
  )
  const appResults = displayed(() =>
    presentedOpen() && hasSection("apps") && inputValue().trim()
      ? searchConnectedApps(connectedApps.apps(), inputValue())
      : []
  )
  const visibleAppResults = createMemo(() => appResults().slice(0, 5))
  const appsLoading = displayed(
    () => presentedOpen() && connectedApps.isLoading()
  )
  const appsFailed = displayed(
    () => presentedOpen() && !appsLoading() && connectedApps.isError()
  )

  const settingsResults = displayed(() => {
    if (!hasSection("settings")) return []
    const term = inputValue().trim().toLowerCase()
    if (!term) return [] // settings only surface once you type

    return settingsNavItems()
      .filter((item) => isSettingsNavItemVisible(item, featureOn))
      .map((item, index) => ({
        item,
        index,
        rank: settingsMatchRank(item, term, t),
      }))
      .filter((entry) => entry.rank >= 0)
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map((entry) => entry.item)
  })

  const visibleSettingsResults = createMemo(() => settingsResults().slice(0, 5))

  // Capability "Features" results come from the local manifest, loaded when
  // the panel opens; no backend round-trip, so they appear as the user types.
  // Settings-tab capabilities are dropped here because the "Settings" group
  // above already covers them; this group surfaces the additive capabilities
  // (image generation, web search, code tasks, the memory map…).
  const featureResults = displayed(() => {
    // Explicit section pickers must not offer unrelated global actions.
    if (props.sections !== undefined) return []
    const term = inputValue().trim()
    if (!term) return []
    // Filter BEFORE capping so dropped settings-tab matches don't eat result
    // slots and leave fewer feature rows than exist.
    const capabilities = capabilitySearch()
    if (!capabilities) return []
    return capabilities
      .search(term, 16)
      .filter((c) => c.kind !== "settings-tab")
      .slice(0, 5)
  })

  const memoryResultsCurrent = () =>
    memorySearchEnabled() &&
    !unifiedSearch.isSearching &&
    !!inputValue().trim() &&
    unifiedSearch.searchTerm?.trim() === inputValue().trim()

  const visibleSubjectResults = displayed(() =>
    memoryResultsCurrent() && hasSection("subjects")
      ? unifiedSearch.subjects.filter((s) => s.id && s.subjectText).slice(0, 5)
      : []
  )

  const visibleMemoryResults = displayed(() =>
    memoryResultsCurrent() && hasSection("memories")
      ? [...unifiedSearch.memories]
          .sort(
            (a, b) =>
              new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          )
          .slice(0, 5)
      : []
  )

  // Settings is always synchronous and local, so keeping it ahead of debounced
  // server sections (Apps, Agents, Workflows, Files) stops async arrivals from
  // shifting Settings rows down or hijacking Enter.
  const navigationResults = createMemo<QuickSearchNavigationResult[]>(() => [
    ...visibleSettingsResults().map((setting) => ({
      key: getSettingsResultKey(setting),
      type: "settings" as const,
      setting,
    })),
    ...visibleAppResults().map((app) => ({
      key: app.key,
      type: "app" as const,
      app,
    })),
    ...visibleThreadResults().map((thread) => ({
      key: getThreadResultKey(thread),
      type: "thread" as const,
      thread,
    })),
    ...visibleWorkflowResults().map((workflow) => ({
      key: workflow.key,
      type: "workflow" as const,
      workflow,
    })),
    ...featureResults().map((feature) => ({
      key: getFeatureResultKey(feature),
      type: "feature" as const,
      feature,
    })),
    ...visibleSubjectResults().map((subject) => ({
      key: getSubjectResultKey(subject),
      type: "subject" as const,
      subject,
    })),
    ...fileResults().map((artifact) => ({
      key: fileResultKey(artifact),
      type: "file" as const,
      artifact,
    })),
    ...visibleMemoryResults().map((memory) => ({
      key: getMemoryResultKey(memory),
      type: "memory" as const,
      memory,
    })),
  ])

  // The picker starts on the open chat, so only one row is highlighted.
  const openChatIndex = (results: readonly QuickSearchNavigationResult[]) =>
    browsingAgents()
      ? results.findIndex(
          (result) => result.type === "thread" && isActiveThread(result.thread)
        )
      : -1

  const selectedResultIndex = createMemo(() => {
    const results = navigationResults()
    if (results.length === 0) return -1
    const key = selectedResultKey()
    if (key !== null) {
      const index = results.findIndex((result) => result.key === key)
      if (index >= 0) return index
    }
    return Math.max(openChatIndex(results), 0)
  })

  const finishHeaderExit = () => {
    clearTimeout(headerExitTimer)
    headerExitTimer = undefined
    setPresentedOpen(false)
    setInputValue("")
    setMemoryContentSearchEnabled(false)
    setSelectedResultKey(null)
    unifiedSearch.clear()
  }

  // Focus follows the actual open state. Only header presentation survives a
  // pointer close, and reopening cancels the pending removal without a remount.
  createEffect(
    () => props.isOpen,
    (open) => {
      clearTimeout(headerExitTimer)
      headerExitTimer = undefined
      if (open) {
        dismissed = false
        setPresentedOpen(true)
        requestAnimationFrame(() => {
          if (props.isOpen && !isDialog())
            inputRef()?.focus({ preventScroll: true })
        })
        return
      }
      clearTimeout(debounceTimer)
      const panel = panelRef()
      if (isHeader() && panel?.isConnected && interfaceSpatialMotionAllowed()) {
        const owner = panel.closest(".shell-header") ?? panel
        const duration =
          parseFloat(
            getComputedStyle(owner).getPropertyValue("--app-motion-state")
          ) || 190
        headerExitTimer = setTimeout(finishHeaderExit, duration)
      } else {
        finishHeaderExit()
      }
    }
  )

  createEffect(isHeaderClosing, (closing) => {
    if (!closing) return
    const observer = new MutationObserver(() => {
      if (!interfaceSpatialMotionAllowed()) finishHeaderExit()
    })
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-interface-motion", "data-interface-input"],
    })
    return () => observer.disconnect()
  })

  // Track replacement nodes as well as open state for dismissal handling.
  createEffect(
    () => (props.isOpen && isHeader() ? panelRef() : undefined),
    (panel) => {
      if (!panel) return
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || isComposingKey(event)) return
        event.preventDefault()
        event.stopPropagation()
        dismiss()
      }
      const onOutsideInteraction = (event: Event) => {
        if (event.target instanceof Node && !panel.contains(event.target)) {
          props.onClose()
        }
      }
      panel.addEventListener("keydown", onKeyDown)
      document.addEventListener("pointerdown", onOutsideInteraction)
      document.addEventListener("focusin", onOutsideInteraction)
      return () => {
        panel.removeEventListener("keydown", onKeyDown)
        document.removeEventListener("pointerdown", onOutsideInteraction)
        document.removeEventListener("focusin", onOutsideInteraction)
      }
    }
  )

  // The on-screen keyboard can shrink the visual viewport without resizing
  // the layout viewport. Keep attached results above it, with their own scroll
  // area, while the header and the underlying page keep their geometry.
  createEffect(
    () => (props.isOpen && isHeader() && inputRef() ? panelRef() : undefined),
    (panel) => {
      if (!panel) return
      const viewport = window.visualViewport
      const updateAvailableHeight = () => {
        const bottom = viewport
          ? viewport.offsetTop + viewport.height
          : window.innerHeight
        panel.style.setProperty(
          "--app-search-available-height",
          `${Math.max(0, bottom - panel.getBoundingClientRect().bottom - 12)}px`
        )
      }
      updateAvailableHeight()
      const observer =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(updateAvailableHeight)
      observer?.observe(panel)
      viewport?.addEventListener("resize", updateAvailableHeight)
      viewport?.addEventListener("scroll", updateAvailableHeight)
      window.addEventListener("resize", updateAvailableHeight)
      return () => {
        observer?.disconnect()
        viewport?.removeEventListener("resize", updateAvailableHeight)
        viewport?.removeEventListener("scroll", updateAvailableHeight)
        window.removeEventListener("resize", updateAvailableHeight)
      }
    }
  )

  // Pin selection by result key rather than array index so late-arriving async
  // sections cannot jump the highlight or hijack Enter off the active item.
  createEffect(
    () => ({ results: navigationResults(), browsing: browsingAgents() }),
    ({ results, browsing }) => {
      setSelectedResultKey((currentKey) => {
        if (results.length === 0) return null
        if (
          currentKey !== null &&
          results.some((result) => result.key === currentKey)
        ) {
          return currentKey
        }
        // Until someone moves it, the picker's selection follows the open chat,
        // which may load after the first rows.
        return browsing ? null : results[0].key
      })
    }
  )

  // A memo, so rows loaded below the selection don't count as a move: the list
  // would jump back to the selected row on every "Load more agents" press.
  const scrollTarget = createMemo(() => {
    const key = props.isOpen
      ? navigationResults()[selectedResultIndex()]?.key
      : undefined
    return key && `${inputValue()}\n${key}`
  })
  createEffect(
    () => scrollTarget(),
    (target) => {
      if (!target) return

      requestAnimationFrame(() => {
        const selectedElement = panelRef()?.querySelector<HTMLElement>(
          "[data-quick-search-result][data-selected='true']"
        )

        selectedElement?.scrollIntoView({ block: "nearest" })
      })
    }
  )

  onCleanup(() => {
    clearTimeout(debounceTimer)
    clearTimeout(headerExitTimer)
  })

  // A seeded term arrives already typed, so run it immediately instead of
  // waiting for an input event that will never come.
  onSettled(() => {
    const seeded = props.initialQuery?.trim()
    if (!seeded || !memorySearchEnabled()) return
    setSelectedResultKey(null)
    void unifiedSearch.search(seeded)
  })

  const handleInput = (value: string) => {
    setInputValue(value)
    setSelectedResultKey(null)
    if (!memorySearchEnabled()) return // picker mode: local filter only
    clearTimeout(debounceTimer)
    if (!value.trim()) {
      unifiedSearch.clear()
      return
    }
    debounceTimer = setTimeout(() => {
      track("quick_search", { action: "search" })
      unifiedSearch.search(value.trim())
    }, 300)
  }

  const enableMemoryContentSearch = () => {
    const term = inputValue().trim()
    if (!term) return
    clearTimeout(debounceTimer)
    setMemoryContentSearchEnabled(true)
    if (!hasResults()) setSelectedResultKey(null)
    track("quick_search", { action: "search_memories" })
    unifiedSearch.search(term)
  }

  const handleMemoryClick = (memory: Memory) => {
    track("quick_search", { action: "memory_click" })
    props.onClose()
    setPendingMemory(memory)
  }

  const handleSubjectClick = (subject: Subject) => {
    track("quick_search", { action: "subject_click" })
    props.onClose()
    requestSubjectView({
      id: subject.id,
      name: subject.subjectText,
      description: subject.description,
      pairCount: subject.pairCount,
    })
  }

  const handleThreadClick = (thread: QuickSearchThreadResult) => {
    track("quick_search", { action: "thread_click" })
    const selectedSession = thread.session
    const selectedAgents = serverThreadSearch.agents()
    if (selectedSession) {
      registerThreadMetadata(selectedSession, selectedAgents)
    }
    props.onClose()
    if (props.onSelectThread) {
      props.onSelectThread(thread)
      return
    }
    requestThreadView()
    const main = mainIdentity()
    if (thread.id === null && !main.virtual && main.mainThreadId !== "main")
      setActiveThreadId(main.mainThreadId, { resolvedIn: activeKgID() })
    else setActiveThreadId(thread.id)
    focusMainInput({ allowStealFromEditable: true })
  }

  const handleWorkflowClick = (workflow: WorkflowSearchResult) => {
    track("quick_search", { action: "workflow_click" })
    props.onClose()
    openWorkflowTarget(workflow.target)
  }

  const handleAppClick = (app: ConnectedAppResult) => {
    track("quick_search", { action: "app_click" })
    props.onClose()
    if ("connectorId" in app.target)
      requestConnectorManager({ connectorId: app.target.connectorId })
    else navigate(app.target.path)
  }

  const handleSettingsClick = (setting: SettingsNavItem) => {
    track("quick_search", { action: "settings_click", context: setting.id })
    props.onClose()
    requestSettings(setting.id)
  }

  const handleFeatureClick = (feature: Capability) => {
    track("quick_search", { action: "feature_click", context: feature.id })
    props.onClose()

    // Settings-backed capability → jump straight to its tab.
    const target = parseCapabilityDeepLink(feature.deepLink)
    if (target?.type === "settings-tab") {
      const tab = normalizeSettingsSurfaceTab(target.tab)
      if (tab) {
        requestSettings(tab)
        return
      }
    }
    if (target?.type === "view") {
      surfaces.applyView(parsePathToView(target.path), { announce: true })
      return
    }
    // Saved messages have no page of their own; they open over the app.
    if (feature.id === "action.bookmarks") {
      requestArtifactWorkspaceMode("bookmarks")
      modal.createOpenHandler(ModalId.artifacts, "bookmarks")()
      return
    }

    // Otherwise it's something Ditto does in chat (image gen, web search, code
    // tasks…) — go to the chat if another page is open, and prefill an example
    // so the user can just hit send and try it.
    // Only when the composer is empty, so we never clobber an in-progress draft.
    const surface = surfaces.surface()
    if (!["chat", "new-chat", "temporary"].includes(surface))
      requestThreadView()
    const example = feature.exampleQueries[0]
    if (example && !message().trim()) setMessage(example)
    focusMainInput({ allowStealFromEditable: true })
  }

  const hasResults = () => navigationResults().length > 0

  // Every section is its own listbox, so the controls between sections (load
  // more, retry, loading rows) stay outside a role that only allows options.
  const resultListIds = createMemo(
    () =>
      [
        ...new Set(
          navigationResults().map((result) => resultListId(result.type))
        ),
      ].join(" ") || undefined
  )

  const resultsSettled = () =>
    !unifiedSearch.isSearching &&
    !threadsLoading() &&
    !filesLoading() &&
    !workflowsLoading() &&
    !appsLoading()

  const isSelectedResult = (key: string) =>
    navigationResults()[selectedResultIndex()]?.key === key

  // A stationary pointer can enter a newly inserted or scrolled row. Only
  // pointer movement should replace the keyboard selection.
  const selectResultByKey = (key: string) => {
    setSelectedResultKey(key)
  }

  const moveSelection = (delta: number) => {
    const results = navigationResults()
    const resultCount = results.length
    if (resultCount === 0) return

    const currentIndex = selectedResultIndex()
    const safeIndex = currentIndex < 0 ? 0 : currentIndex
    const nextIndex = (safeIndex + delta + resultCount) % resultCount
    setSelectedResultKey(results[nextIndex].key)
  }

  const activateSelectedResult = () => {
    const selectedResult =
      navigationResults()[selectedResultIndex()] ?? navigationResults()[0]
    if (!selectedResult) {
      // With nothing else to open, Enter means the one action on screen:
      // look inside saved memories for the typed words (DITTO-1772).
      if (canEnableMemoryContentSearch()) enableMemoryContentSearch()
      return
    }

    if (selectedResult.type === "thread") {
      handleThreadClick(selectedResult.thread)
      return
    }

    if (selectedResult.type === "workflow") {
      handleWorkflowClick(selectedResult.workflow)
      return
    }

    if (selectedResult.type === "app") {
      handleAppClick(selectedResult.app)
      return
    }

    if (selectedResult.type === "settings") {
      handleSettingsClick(selectedResult.setting)
      return
    }

    if (selectedResult.type === "file") {
      handleFileClick(selectedResult.artifact)
      return
    }
    if (selectedResult.type === "subject") {
      handleSubjectClick(selectedResult.subject)
      return
    }

    if (selectedResult.type === "feature") {
      handleFeatureClick(selectedResult.feature)
      return
    }

    handleMemoryClick(selectedResult.memory)
  }

  const prepareSearchHotkeyEvent = (event: KeyboardEvent) => {
    if (isComposingKey(event)) return
    event.preventDefault()
    event.stopPropagation()
    return true
  }

  createHotkeys(
    () => [
      {
        hotkey: "ArrowDown",
        callback: (event: KeyboardEvent) => {
          if (!prepareSearchHotkeyEvent(event)) return
          moveSelection(1)
        },
      },
      {
        hotkey: "ArrowUp",
        callback: (event: KeyboardEvent) => {
          if (!prepareSearchHotkeyEvent(event)) return
          moveSelection(-1)
        },
      },
      {
        hotkey: "Enter",
        callback: (event: KeyboardEvent) => {
          if (!prepareSearchHotkeyEvent(event)) return
          // Retry and pagination can return focus here while Enter is held.
          if (event.repeat) return
          activateSelectedResult()
        },
      },
    ],
    () => ({
      enabled: props.isOpen,
      ignoreInputs: false,
      preventDefault: false,
      stopPropagation: false,
      target: inputRef(),
    })
  )

  const searchPanel = () => (
    <Show when={presentedOpen()}>
      <div
        ref={setPanelRef}
        data-closing={isHeaderClosing() ? "true" : undefined}
        inert={!props.isOpen}
        aria-hidden={!props.isOpen ? "true" : undefined}
        class={cn(
          "quick-search",
          isSurface()
            ? "is-surface h-full min-h-0"
            : isHeader()
              ? "is-header"
              : "is-drawer min-h-0"
        )}
        role="search"
        aria-label={t(msg("Search Ditto"))}
      >
        {/* Compact desktop panel; full-width drawer on mobile. */}
        <div
          class={cn(
            "quick-search-panel overflow-hidden",
            isSurface()
              ? "mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col px-4 pb-28 pt-6 sm:px-6 sm:pb-10 sm:pt-10"
              : isHeader()
                ? "absolute"
                : "relative flex min-h-0 flex-col"
          )}
        >
          <Show when={isSurface()}>
            <header class="mb-5">
              <p class="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                Find anything
              </p>
              <h1 class="mt-1 text-3xl font-semibold tracking-tight">Search</h1>
              <p class="mt-2 text-sm text-muted-foreground">
                Search real chats, workflows, settings, features, subjects, and
                memories.
              </p>
            </header>
          </Show>
          {/* Search input */}
          <div class="quick-search-header">
            <label class="search-field quick-search-field">
              <Search aria-hidden="true" />
              <input
                ref={setInputRef}
                type="text"
                placeholder={props.placeholder ?? t(msg("Search Ditto…"))}
                value={inputValue()}
                onInput={(e) => handleInput(e.currentTarget.value)}
                class={cn(
                  "flex-1 bg-transparent text-sm text-foreground",
                  "placeholder:text-muted-foreground",
                  "focus:outline-none"
                )}
                aria-label={props.placeholder ?? t(msg("Search Ditto"))}
                role="combobox"
                aria-autocomplete="list"
                aria-haspopup="listbox"
                aria-expanded={hasResults() ? "true" : "false"}
                aria-controls={resultListIds()}
                aria-activedescendant={
                  navigationResults()[selectedResultIndex()]?.key
                }
              />
              <Show when={unifiedSearch.isSearching}>
                <Loader2 class="h-4 w-4 text-muted-foreground animate-spin" />
              </Show>
            </label>
            <Show when={!isSurface()}>
              <button
                type="button"
                onClick={dismiss}
                class="icon-action quick-search-close"
                aria-label={t(msg("Close search"))}
              >
                <X aria-hidden="true" />
              </button>
            </Show>
          </div>

          {/* Stays mounted so a changed count is announced. It waits for every
              section, or each late arrival would announce a new number. */}
          <p
            class="sr-only"
            role="status"
            data-testid="quick-search-result-count"
          >
            <Show
              when={inputValue().trim() && resultsSettled() && hasResults()}
            >
              <Plural
                n={navigationResults().length}
                one="1 result"
                other="{n} results"
              />
            </Show>
          </p>

          {/* Results */}
          <div
            class={[
              cn(
                "quick-search-results overflow-y-auto overflow-x-hidden",
                isSurface() ? "min-h-0 flex-1 pt-3" : "max-h-[60vh]"
              ),
              {
                "has-content":
                  !!inputValue().trim() || !!props.showAgentsWhenEmpty,
              },
            ]}
          >
            {/* Idle hint — skipped in picker mode, where agents render up front. */}
            <Show
              when={
                isSurface() &&
                !inputValue().trim() &&
                !props.showAgentsWhenEmpty
              }
            >
              <div class="px-4 py-8 text-center text-sm text-muted-foreground">
                {props.placeholder ??
                  t(
                    msg(
                      "Find Dittos, chats, workflows, files, settings, and features. Choose Search memories to look inside saved conversations."
                    )
                  )}
              </div>
            </Show>

            <Show when={canEnableMemoryContentSearch()}>
              <div class="px-3 pt-3">
                <button
                  type="button"
                  class={cn(ROW_BASE, "border-dashed", ACCENTS.red.rowHover)}
                  onClick={(event) => {
                    if (document.activeElement === event.currentTarget)
                      moveFocusFromPressed(event, { field: inputRef() })
                    enableMemoryContentSearch()
                  }}
                  aria-label={t(msg("Search memories"))}
                >
                  <span
                    class={cn(CHIP_BASE, ACCENTS.red.chip)}
                    aria-hidden="true"
                  >
                    <MessageSquare />
                  </span>
                  <div class="flex-1 min-w-0">
                    <div class="text-sm text-foreground">
                      <T>Search memories</T>
                    </div>
                    <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5 truncate">
                      <T>Search saved memory content for this query</T>
                    </div>
                  </div>
                </button>
              </div>
            </Show>

            <Show
              when={
                inputValue().trim() &&
                resultsSettled() &&
                !threadsFailed() &&
                !filesFailed() &&
                !workflowsFailed() &&
                !appsFailed() &&
                !hasResults()
              }
            >
              <div
                class="px-4 py-8 text-center text-sm text-muted-foreground"
                role="status"
                data-testid="quick-search-empty"
              >
                {/* Memory content has not been searched yet, so "No results"
                    would be a claim about the user's memories that nobody
                    checked (DITTO-1772). Say what was searched instead. */}
                <Show
                  when={canEnableMemoryContentSearch()}
                  fallback={<T>No results found</T>}
                >
                  {t(
                    msg(
                      "No chats, workflows, apps, settings, or features match. Press Enter or choose Search memories to look inside saved conversations."
                    )
                  )}
                </Show>
              </div>
            </Show>

            {/* Settings */}
            <Show when={visibleSettingsResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div
                  id={resultHeadingId("settings")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.gold.header)}
                >
                  <T>
                    Settings (<Var>{settingsResults().length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("settings")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("settings")}
                  class="space-y-0.5"
                >
                  <For each={visibleSettingsResults()}>
                    {(setting) => {
                      const resultKey = getSettingsResultKey(setting)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleSettingsClick(setting)}
                          onMouseMove={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.gold.rowSelected
                              : ACCENTS.gold.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.gold.chip)}
                            aria-hidden="true"
                          >
                            {setting.icon}
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.gold.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {t(setting.pageTitle ?? setting.label)}
                            </div>
                            <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                              <T>Settings</T>
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Connected apps */}
            <Show when={appsLoading()}>
              <p class="px-4 py-3 text-xs text-muted-foreground" role="status">
                <T>Searching connected apps…</T>
              </p>
            </Show>
            <Show when={appsFailed()}>
              <div class="px-4 py-3 text-xs text-muted-foreground">
                <T>Couldn't search connected apps.</T>{" "}
                <button
                  type="button"
                  class="underline min-h-11"
                  onClick={(event) => {
                    // Retrying removes this button as soon as the request starts.
                    if (document.activeElement === event.currentTarget)
                      moveFocusFromPressed(event, { field: inputRef() })
                    connectedApps.retry()
                  }}
                >
                  <T>Retry apps</T>
                </button>
              </div>
            </Show>
            <Show when={visibleAppResults().length > 0}>
              <section
                class="px-3 pt-3 pb-1"
                aria-label={t(msg("Connected apps"))}
              >
                <div
                  id={resultHeadingId("app")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.gold.header)}
                >
                  <T>
                    Connected apps (<Var>{appResults().length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("app")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("app")}
                  class="space-y-0.5"
                >
                  <For each={visibleAppResults()} keyed={(app) => app.key}>
                    {(app) => {
                      const selected = () => isSelectedResult(app().key)
                      return (
                        <button
                          type="button"
                          id={app().key}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleAppClick(app())}
                          onMouseMove={() => selectResultByKey(app().key)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.gold.rowSelected
                              : ACCENTS.gold.rowHover
                          )}
                        >
                          <Show
                            when={app().logoKey}
                            fallback={
                              <AppIcon
                                url={app().iconUrl}
                                alt=""
                                fallbackLabel={app().name}
                                loading="eager"
                                class="h-6 w-6"
                              />
                            }
                          >
                            {(logoKey) => (
                              <span
                                class={cn(CHIP_BASE, ACCENTS.gold.chip)}
                                aria-hidden="true"
                              >
                                <ConnectorLogo logoKey={logoKey()} size={20} />
                              </span>
                            )}
                          </Show>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.gold.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {app().name}
                            </div>
                            <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5 line-clamp-1">
                              {app().needsAttention
                                ? t(msg("Needs attention"))
                                : app().description}
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </section>
            </Show>

            {/* Agents */}
            <Show when={threadsFailed()}>
              <div class="px-4 py-3 text-xs text-muted-foreground">
                <span role="alert">
                  <T>Could not search this Space. Try again.</T>
                </span>{" "}
                <button
                  type="button"
                  class="underline min-h-11"
                  {...busyControlAttrs(serverThreadSearch.isFetching())}
                  onClick={(event) => {
                    if (serverThreadSearch.isFetching()) return
                    if (document.activeElement === event.currentTarget)
                      moveFocusFromPressed(event, { field: inputRef() })
                    void serverThreadSearch.refetch()
                  }}
                >
                  <T>Retry</T>
                </button>
              </div>
            </Show>
            <Show when={visibleThreadResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div
                  id={resultHeadingId("thread")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.blue.header)}
                >
                  <T>
                    Agents (<Var>{threadResults().length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("thread")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("thread")}
                  class="space-y-0.5"
                >
                  <For each={visibleThreadResults()}>
                    {(thread, i) => {
                      const resultKey = getThreadResultKey(thread)
                      const selected = () => isSelectedResult(resultKey)
                      // Section label ("Pinned"/"Recent") shown at the boundary
                      // where a thread's group differs from the one before it.
                      // Main Agent (id === null) is the implicit top, unlabeled.
                      const groupOf = (t?: QuickSearchThreadResult) =>
                        !t
                          ? ""
                          : t.id === null
                            ? "main"
                            : t.pinned
                              ? "pinned"
                              : "recent"
                      const sectionLabel = () => {
                        const group = groupOf(thread)
                        if (group !== "pinned" && group !== "recent")
                          return null
                        const prev = visibleThreadResults()[i() - 1]
                        if (i() !== 0 && groupOf(prev) === group) return null
                        return group === "pinned"
                          ? t(msg("Pinned"))
                          : t(msg("Recent"))
                      }

                      return (
                        <>
                          <Show when={sectionLabel()}>
                            {(label) => (
                              <div
                                role="presentation"
                                class="mx-1 my-2 flex items-center gap-2"
                              >
                                <div class="h-px flex-1 bg-border" />
                                <span class="quick-search-subsection text-[9px] font-medium uppercase tracking-wide text-muted-foreground/70">
                                  {label()}
                                </span>
                                <div class="h-px flex-1 bg-border" />
                              </div>
                            )}
                          </Show>
                          <button
                            id={resultKey}
                            role="option"
                            aria-selected={selected() ? "true" : "false"}
                            data-quick-search-result="true"
                            data-selected={selected() ? "true" : undefined}
                            onClick={() => handleThreadClick(thread)}
                            onMouseMove={() => selectResultByKey(resultKey)}
                            class={cn(
                              ROW_BASE,
                              selected()
                                ? ACCENTS.blue.rowSelected
                                : ACCENTS.blue.rowHover
                            )}
                            aria-current={
                              isActiveThread(thread) ? "true" : undefined
                            }
                          >
                            <Show
                              when={externalAvatar(thread)}
                              fallback={
                                <span
                                  class={cn(CHIP_BASE, ACCENTS.blue.chip)}
                                  aria-hidden="true"
                                >
                                  <Bot />
                                </span>
                              }
                            >
                              {(source) => (
                                <ExternalChatAvatar
                                  source={source()}
                                  size={28}
                                />
                              )}
                            </Show>
                            <div class="flex-1 min-w-0">
                              <div
                                class={cn(
                                  "text-sm truncate",
                                  selected()
                                    ? ACCENTS.blue.titleSelected
                                    : "text-foreground"
                                )}
                              >
                                {thread.title || t(msg("Untitled Agent"))}
                              </div>
                              <Show
                                when={thread.updatedAt}
                                fallback={
                                  <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                                    {thread.description}
                                  </div>
                                }
                              >
                                <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                                  {formatTimestamp(thread.updatedAt)}
                                </div>
                              </Show>
                            </div>
                            <Show when={thread.pinned}>
                              <Pin
                                class="ml-auto size-3 shrink-0 fill-current text-muted-foreground/70"
                                aria-label={t(msg("Pinned"))}
                              />
                            </Show>
                            <Show when={thread.type === "external"}>
                              <Badge
                                variant="outline"
                                class={cn(
                                  "text-[10px] px-1.5 py-0 h-4 shrink-0",
                                  thread.pinned ? "ml-1.5" : "ml-auto"
                                )}
                              >
                                <T>External</T>
                              </Badge>
                            </Show>
                          </button>
                        </>
                      )
                    }}
                  </For>
                </div>
                <Show when={browsingAgents() && loadMoreFailed()}>
                  <p
                    class="px-4 pt-2 text-center text-xs text-muted-foreground"
                    role="alert"
                  >
                    <T>Couldn't load your agents.</T>
                  </p>
                </Show>
                <Show when={canLoadMoreAgents()}>
                  <button
                    type="button"
                    class={LOAD_MORE_BUTTON}
                    {...busyControlAttrs(loadingMore())}
                    onClick={(event) => {
                      if (loadingMore()) return
                      if (document.activeElement === event.currentTarget)
                        moveFocusFromPressed(event, { field: inputRef() })
                      void loadMoreAgents()
                    }}
                  >
                    {loadingMore() ? (
                      <T>Loading more agents...</T>
                    ) : (
                      <T>Load more agents</T>
                    )}
                  </button>
                </Show>
                <Show
                  when={
                    threadSearchEnabled() &&
                    serverThreadsCurrent() &&
                    serverThreadSearch.hasNextPage()
                  }
                >
                  <button
                    type="button"
                    class={LOAD_MORE_BUTTON}
                    {...busyControlAttrs(serverThreadSearch.isFetching())}
                    onClick={(event) => {
                      if (serverThreadSearch.isFetching()) return
                      if (document.activeElement === event.currentTarget)
                        moveFocusFromPressed(event, { field: inputRef() })
                      void serverThreadSearch.fetchNextPage()
                    }}
                  >
                    {serverThreadSearch.isFetching() ? (
                      <T>Loading more agents...</T>
                    ) : (
                      <T>Load more agents</T>
                    )}
                  </button>
                </Show>
              </div>
            </Show>

            {/* Workflows */}
            <Show when={workflowsLoading()}>
              <p class="px-4 py-3 text-xs text-muted-foreground" role="status">
                <T>Searching workflows…</T>
              </p>
            </Show>
            <Show when={workflowsFailed()}>
              <div class="px-4 py-3 text-xs text-muted-foreground">
                <T>Couldn't search workflows.</T>{" "}
                <button
                  type="button"
                  class="underline min-h-11"
                  onClick={retryWorkflows}
                >
                  <T>Retry workflows</T>
                </button>
              </div>
            </Show>
            <Show when={visibleWorkflowResults().length > 0}>
              <section class="px-3 pt-3 pb-1" aria-label={t(msg("Workflows"))}>
                <div
                  id={resultHeadingId("workflow")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.blue.header)}
                >
                  <T>
                    Workflows (<Var>{workflowResults().length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("workflow")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("workflow")}
                  class="space-y-0.5"
                >
                  <For each={visibleWorkflowResults()}>
                    {(workflow) => {
                      const selected = () => isSelectedResult(workflow.key)
                      return (
                        <button
                          type="button"
                          id={workflow.key}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleWorkflowClick(workflow)}
                          onMouseMove={() => selectResultByKey(workflow.key)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.blue.rowSelected
                              : ACCENTS.blue.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.blue.chip)}
                            aria-hidden="true"
                          >
                            <Workflow />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.blue.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {workflow.name}
                            </div>
                            <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5">
                              {workflow.draft ? (
                                <T>Workflow draft</T>
                              ) : (
                                <T>Workflow</T>
                              )}
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </section>
            </Show>

            {/* Features */}
            <Show when={featureResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div
                  id={resultHeadingId("feature")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.purple.header)}
                >
                  <T>Features</T>
                </div>
                <div
                  id={resultListId("feature")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("feature")}
                  class="space-y-0.5"
                >
                  <For each={featureResults()}>
                    {(feature) => {
                      const resultKey = getFeatureResultKey(feature)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleFeatureClick(feature)}
                          onMouseMove={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            "items-start",
                            selected()
                              ? ACCENTS.purple.rowSelected
                              : ACCENTS.purple.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.purple.chip)}
                            aria-hidden="true"
                          >
                            <Sparkles />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.purple.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {feature.title}
                            </div>
                            <div class="quick-search-result-detail text-[10px] text-muted-foreground mt-0.5 line-clamp-1">
                              {feature.summary}
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            {/* Subjects */}
            <Show when={visibleSubjectResults().length > 0}>
              <div class="px-3 pt-3 pb-1">
                <div
                  id={resultHeadingId("subject")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.green.header)}
                >
                  <T>
                    Subjects (<Var>{unifiedSearch.subjects.length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("subject")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("subject")}
                  class="space-y-0.5"
                >
                  <For each={visibleSubjectResults()}>
                    {(subject) => {
                      const resultKey = getSubjectResultKey(subject)
                      const selected = () => isSelectedResult(resultKey)

                      return (
                        <button
                          id={resultKey}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleSubjectClick(subject)}
                          onMouseMove={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.green.rowSelected
                              : ACCENTS.green.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.green.chip)}
                            aria-hidden="true"
                          >
                            <Hash />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.green.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {subject.subjectText}
                            </div>
                          </div>
                          <Show when={subject.pairCount != null}>
                            <Badge
                              variant="secondary"
                              class="ml-auto text-[10px] px-1.5 py-0 h-4 shrink-0"
                            >
                              <Plural
                                n={subject.pairCount!}
                                one="{n} memory"
                                other="{n} memories"
                              />
                            </Badge>
                          </Show>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>

            <Show when={filesLoading()}>
              <p class="px-4 py-3 text-xs text-muted-foreground" role="status">
                <T>Searching files…</T>
              </p>
            </Show>
            <Show when={filesFailed() && !fileResults().length}>
              <div class="px-4 py-3 text-xs text-muted-foreground">
                <T>Files could not be searched.</T>{" "}
                <button
                  type="button"
                  class="underline min-h-11"
                  onClick={(event) => {
                    // Retrying removes this button as soon as the request starts.
                    if (document.activeElement === event.currentTarget)
                      moveFocusFromPressed(event, { field: inputRef() })
                    void fileSearch.refetch()
                  }}
                >
                  <T>Retry files</T>
                </button>
              </div>
            </Show>
            <Show when={fileResults().length > 0}>
              <section class="px-3 pt-3 pb-1" aria-label={t(msg("Files"))}>
                <div
                  id={resultHeadingId("file")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.green.header)}
                >
                  <T>Files</T>
                </div>
                <div
                  id={resultListId("file")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("file")}
                  class="space-y-0.5"
                >
                  <For each={fileResults()}>
                    {(file) => {
                      const key = fileResultKey(file)
                      const selected = () => isSelectedResult(key)
                      return (
                        <button
                          type="button"
                          id={key}
                          aria-label={`${file.title || file.originalFilename || file.path || t(msg("Untitled file"))} ${file.path || file.fileType}`}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleFileClick(file)}
                          onMouseMove={() => selectResultByKey(key)}
                          class={cn(
                            ROW_BASE,
                            selected()
                              ? ACCENTS.green.rowSelected
                              : ACCENTS.green.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.green.chip)}
                            aria-hidden="true"
                          >
                            <FileText />
                          </span>
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm text-foreground">
                              {file.title ||
                                file.originalFilename ||
                                file.path ||
                                t(msg("Untitled file"))}
                            </span>
                            <span class="block truncate text-xs text-muted-foreground">
                              {file.path || file.fileType}
                            </span>
                          </span>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </section>
            </Show>
            {/* Memories */}
            <Show when={visibleMemoryResults().length > 0}>
              <div class="px-3 pt-3 pb-3">
                <div
                  id={resultHeadingId("memory")}
                  class={cn(SECTION_HEADER_BASE, ACCENTS.red.header)}
                >
                  <T>
                    Memories (<Var>{unifiedSearch.memories.length}</Var>)
                  </T>
                </div>
                <div
                  id={resultListId("memory")}
                  role="listbox"
                  aria-labelledby={resultHeadingId("memory")}
                  class="space-y-0.5"
                >
                  <For each={visibleMemoryResults()}>
                    {(memory) => {
                      const resultKey = getMemoryResultKey(memory)
                      const selected = () => isSelectedResult(resultKey)
                      const display = createMemo(() =>
                        memorySearchDisplay(memory, inputValue())
                      )
                      return (
                        <button
                          id={resultKey}
                          role="option"
                          aria-selected={selected() ? "true" : "false"}
                          data-quick-search-result="true"
                          data-selected={selected() ? "true" : undefined}
                          onClick={() => handleMemoryClick(memory)}
                          onMouseMove={() => selectResultByKey(resultKey)}
                          class={cn(
                            ROW_BASE,
                            "items-start",
                            selected()
                              ? ACCENTS.red.rowSelected
                              : ACCENTS.red.rowHover
                          )}
                        >
                          <span
                            class={cn(CHIP_BASE, ACCENTS.red.chip)}
                            aria-hidden="true"
                          >
                            <MessageSquare />
                          </span>
                          <div class="flex-1 min-w-0">
                            <div
                              class={cn(
                                "text-sm truncate",
                                selected()
                                  ? ACCENTS.red.titleSelected
                                  : "text-foreground"
                              )}
                            >
                              {display().excerpt || t(msg("Memory"))}
                            </div>
                            <Show when={display().metadata}>
                              <div
                                class="quick-search-result-detail text-xs text-muted-foreground truncate"
                                title={display().metadata}
                              >
                                {display().metadata}
                              </div>
                            </Show>
                            <div class="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <Show when={memory.timestamp}>
                                <span class="quick-search-result-detail text-[10px] text-muted-foreground">
                                  {formatTimestamp(
                                    memory.timestamp.toISOString()
                                  )}
                                </span>
                              </Show>
                              {/* Which search found it. Only the keyword arms
                                  are labelled: "semantic" is the default and
                                  labelling every row with it says nothing. */}
                              <Show
                                when={
                                  memory.retrievedBy === "lexical" ||
                                  memory.retrievedBy === "hybrid"
                                }
                              >
                                <span
                                  class="text-[9px] font-medium px-1 py-px rounded bg-cyan-100/70 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300"
                                  title={
                                    memory.retrievedBy === "hybrid"
                                      ? t(
                                          msg(
                                            "Both searches found this — meaning and an exact keyword match"
                                          )
                                        )
                                      : t(
                                          msg(
                                            "Keyword search found this — it matches your exact words"
                                          )
                                        )
                                  }
                                >
                                  {memory.retrievedBy === "hybrid" ? (
                                    <T>both</T>
                                  ) : (
                                    <T>keyword</T>
                                  )}
                                </span>
                              </Show>
                              <Show
                                when={getProvenanceBadge(memory, t, {
                                  compact: true,
                                })}
                              >
                                {(badge) => (
                                  <span
                                    class="text-[9px] font-medium px-1 py-px rounded bg-teal-100/70 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300"
                                    title={badge().tooltip}
                                    data-testid="quick-search-provenance-badge"
                                  >
                                    {badge().label}
                                  </span>
                                )}
                              </Show>
                              <For each={getDisambiguationHints(memory, t)}>
                                {(hint) => (
                                  <span
                                    class="text-[9px] font-medium px-1 py-px rounded bg-indigo-100/70 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                                    title={hint.tooltip}
                                    data-testid="quick-search-disambiguation-badge"
                                  >
                                    {hint.label}
                                  </span>
                                )}
                              </For>
                              <Show
                                when={getTemporalBadge(
                                  memory,
                                  hasChronologicalTrailContext(
                                    visibleMemoryResults()
                                  ),
                                  t
                                )}
                              >
                                {(badge) => (
                                  <span
                                    class={
                                      badge().muted
                                        ? "text-[9px] font-medium px-1 py-px rounded bg-muted text-muted-foreground"
                                        : "text-[9px] font-medium px-1 py-px rounded bg-emerald-100/70 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                                    }
                                    title={badge().tooltip}
                                    data-testid="quick-search-temporal-badge"
                                  >
                                    {badge().label}
                                  </span>
                                )}
                              </Show>
                            </div>
                          </div>
                        </button>
                      )
                    }}
                  </For>
                </div>
              </div>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )

  return (
    <Show when={isDialog()} fallback={searchPanel()}>
      <Dialog open={props.isOpen} onOpenChange={(open) => !open && dismiss()}>
        <DialogContent
          hideCloseButton
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            const active = document.activeElement
            dialogReturnFocus =
              props.anchorRef ??
              (active instanceof HTMLElement && active !== document.body
                ? active
                : null)
            inputRef()?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // Result activation owns destination focus. Only an explicit
            // dismissal restores the picker trigger.
            if (dismissed) restoreFocusAfterModalClose(dialogReturnFocus)
          }}
        >
          <DialogTitle class="sr-only">{t(msg("Quick search"))}</DialogTitle>
          {searchPanel()}
        </DialogContent>
      </Dialog>
    </Show>
  )
}

export default QuickSearch

function formatTimestamp(ts: string): string {
  const date = new Date(ts)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffDays = Math.floor(diffMs / 86400000)
  if (diffDays < 1)
    return date.toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    })
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  })
}

function resultListId(type: QuickSearchNavigationResult["type"]) {
  return `quick-search-list-${type}`
}

const LOAD_MORE_BUTTON =
  "mt-1 w-full rounded-lg px-2.5 py-2 text-center text-xs text-muted-foreground transition-colors hover:bg-muted aria-disabled:opacity-60"

function resultHeadingId(type: QuickSearchNavigationResult["type"]) {
  return `quick-search-heading-${type}`
}

function getThreadResultKey(thread: QuickSearchThreadResult) {
  return `quick-search-thread-${thread.id ?? "main"}`
}

function getSettingsResultKey(setting: SettingsNavItem) {
  return `quick-search-settings-${setting.id}`
}

function getSubjectResultKey(subject: Subject) {
  return `quick-search-subject-${subject.id}`
}

function getMemoryResultKey(memory: Memory) {
  return `quick-search-memory-${memory.id}`
}

function getFeatureResultKey(feature: Capability) {
  return `quick-search-feature-${feature.id}`
}

function searchableThreadText(thread: QuickSearchThreadResult) {
  return [thread.title, thread.type, thread.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
}

function hasWordPrefix(text: string, term: string): boolean {
  let from = 0
  while (from < text.length) {
    const idx = text.indexOf(term, from)
    if (idx < 0) return false
    if (idx === 0 || /[\s/_&-]/.test(text[idx - 1])) return true
    from = idx + 1
  }
  return false
}

function settingsMatchRank(
  item: SettingsNavItem,
  term: string,
  t: ReturnType<typeof useT>
): number {
  // The general tab is called Profile, but its Settings page is Account.
  // Match the visible heading ahead of “Merge or delete account”.
  const heading =
    item.id === "general" ? settingsHeadingForTab(item.id) : undefined
  const primaryFields = [
    heading,
    heading ? t(heading) : undefined,
    item.label,
    t(item.label),
    item.pageTitle,
    item.pageTitle ? t(item.pageTitle) : undefined,
    item.id,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase())

  const aliases = (item.aliases ?? []).map((value) => value.toLowerCase())

  let bestRank = Number.POSITIVE_INFINITY
  for (const field of primaryFields) {
    if (field === term) return 0
    if (field.startsWith(term)) bestRank = Math.min(bestRank, 1)
    else if (hasWordPrefix(field, term)) bestRank = Math.min(bestRank, 2)
    else if (field.includes(term)) bestRank = Math.min(bestRank, 3)
  }
  for (const alias of aliases) {
    if (alias === term) bestRank = Math.min(bestRank, 4)
    else if (alias.startsWith(term) || hasWordPrefix(alias, term))
      bestRank = Math.min(bestRank, 5)
    else if (alias.includes(term)) bestRank = Math.min(bestRank, 6)
  }
  if (bestRank < Number.POSITIVE_INFINITY) return bestRank

  const combined = [...primaryFields, ...aliases].join(" ")
  return combined.includes(term) ? 7 : -1
}

function dedupeThreadResults(results: QuickSearchThreadResult[]) {
  const out: QuickSearchThreadResult[] = []
  const seen = new Set<string>()
  for (const result of results) {
    const key = result.id ?? "main"
    if (seen.has(key)) continue
    seen.add(key)
    out.push(result)
  }
  return out
}

function standaloneAgentSessions(
  sessions: readonly Session[],
  agents: readonly ChatAgent[],
  { claimByChat = true }: { claimByChat?: boolean } = {}
) {
  // v2 hides archived/deleted agents; main (#2743) also treats an inference
  // session's parent thread as claimed so its endpoint agent is not duplicated.
  const claimedAgentIds = new Set<string>()
  const claimedMainThreadIds = new Set<string>()
  for (const session of sessions) {
    claimedMainThreadIds.add(session.id)
    if (claimByChat && session.agentId) claimedAgentIds.add(session.agentId)
    const parentThreadId = session.metadata?.inference?.parentThreadId
    if (parentThreadId) claimedMainThreadIds.add(parentThreadId)
  }
  return agents
    .filter((agent) => {
      const mainThreadId = agent.mainThreadId || agent.id
      return (
        agent.status !== "archived" &&
        agent.status !== "deleted" &&
        !claimedAgentIds.has(agent.id) &&
        !claimedMainThreadIds.has(mainThreadId)
      )
    })
    .map((agent) => synthesizeAgentMainThread(agent))
}
