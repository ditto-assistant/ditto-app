import { queryData } from "@/lib/queryData"
import { uploadFile } from "@/api/userContent"
import {
  type Accessor,
  createContext,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  useContext,
} from "solid-js"
import { toast } from "@/lib/toast"
import {
  readV2FilePreferences,
  v2FileFolder,
  v2FileIdentity,
  type V2FileLayout,
  writeV2FilePreferences,
} from "@/lib/v2FilePreferences"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { LibraryItem, LibrarySource } from "@/api/library"
import {
  readV2LibraryPreferences,
  type V2LibraryPreferences,
  writeV2LibraryPreferences,
} from "@/lib/v2LibraryPreferences"
import {
  V2_LIBRARY_SUGGESTED_LIMIT,
  v2DittoLibraryEntry,
  v2DriveLibraryEntry,
  type V2LibraryEntry,
  v2LibraryEntryMatchesQuery,
  v2LibraryEntryMatchesTypes,
  type V2LibraryTab,
  type V2LibraryTypeFilter,
  v2SortLibraryEntries,
} from "@/components/v2/v2LibraryModel"
import { useLibraryItems } from "@/hooks/useLibraryItems"
import {
  loadV2ProjectEntrypoint,
  V2_FILE_CATEGORIES,
  V2_FILE_SOURCE_FILTERS,
  V2_FOLDER_CATEGORIES,
  V2_MAIN_AGENT_LABEL,
  v2ArtifactMatchesCategory,
  v2ArtifactMatchesSource,
  v2BuildAgentFilterOptions,
  type V2FileAgentOption,
  type V2FileCategory,
  type V2FileSort,
  type V2FileSourceFilter,
  type V2FilesView,
  v2IsLegacyAppArtifact,
  v2LibraryTabForCategory,
  v2NormalizeAgentId,
  type V2ProjectSummary,
  v2SortArtifacts,
  v2SortProjects,
} from "@/components/v2/v2FilesState"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import {
  ALL_AGENT_ARTIFACTS_ID,
  useCreateAgentArtifact,
  useRecentArtifactsInfinite,
  useRecentProjects,
} from "@/hooks/useAgentArtifacts"
import { useHippiusStorage } from "@/hooks/useHippiusStorage"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { isImageArtifact, safeBrowserURL } from "@/lib/artifactTypes"
import { v2PreviewDownloadName } from "@/components/v2/v2FilePreviewChrome"
import {
  rightSidebarOpen,
  setRightPaneTab,
  setRightSidebarOpen,
} from "@/hooks/useArtifactViewer"
import {
  clearRequestedFilesNavigation,
  filesRouteState,
  mainSurface,
  requestedFilesNavigation,
  setFilesRouteState,
} from "@/hooks/useHomeScreen"
import { useAuth } from "@/hooks/useAuth"
import { useArtifactOwnerAgents, useChatAgents } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useThreads } from "@/hooks/useThreads"
import {
  clearV2FilePreviewRequest,
  persistV2FileSelection,
  v2FilePreviewRequest,
} from "@/lib/v2FilePreview"
import { withScrollPreservationSync } from "@/lib/scroll-preservation"
import { deferSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import {
  readV2RecentFiles,
  recordV2RecentFile,
  v2RecentFileAccessedAt,
  v2RecentFileKey,
  v2SortRecentArtifacts,
} from "@/lib/v2RecentFiles"
import type { JSX } from "@solidjs/web"

interface V2FilesDirectory {
  view: Accessor<V2FilesView>
  category: Accessor<V2FileCategory>
  agentFilter: Accessor<string | null>
  agentFilterLabel: Accessor<string>
  agentOptions: Accessor<ReadonlyArray<V2FileAgentOption>>
  /** What to call an agent in a row or folder badge. */
  agentDisplayName: (agentId: string) => string
  sourceFilter: Accessor<V2FileSourceFilter>
  sourceFilterLabel: Accessor<string>
  sort: Accessor<V2FileSort>
  layout: Accessor<V2FileLayout>
  selectLayout: (layout: V2FileLayout) => void
  starredOnly: Accessor<boolean>
  setStarredOnly: (value: boolean) => void
  isStarred: (artifact: AgentArtifact) => boolean
  toggleStarred: (artifact: AgentArtifact) => void
  folderFilter: Accessor<string | null>
  folderOptions: Accessor<string[]>
  selectFolderFilter: (folder: string | null) => void
  filtersActive: Accessor<boolean>
  clearFilters: () => void
  selectedArtifact: Accessor<AgentArtifact | null>
  query: Accessor<string>
  setQuery: (value: string) => void
  artifacts: Accessor<AgentArtifact[]>
  folderArtifacts: Accessor<AgentArtifact[]>
  projects: Accessor<V2ProjectSummary[]>
  categoryLabel: Accessor<string>
  categoryPending: Accessor<boolean>
  categoryError: Accessor<boolean>
  retryListing: () => void
  categoryEmpty: Accessor<boolean>
  /**
   * Pages are still being pulled to satisfy a client-side (agent/source)
   * filter, so "nothing matched" is not yet a true statement.
   */
  filterDraining: Accessor<boolean>
  openingProject: Accessor<string | null>
  projectError: Accessor<string>
  storageDetail: Accessor<string>
  storageStatus: Accessor<string>
  createPending: Accessor<boolean>
  showList: () => void
  showCreate: () => void
  selectCategory: (category: V2FileCategory) => void
  selectAgentFilter: (agentId: string | null) => void
  selectSourceFilter: (source: V2FileSourceFilter) => void
  selectSort: (sort: V2FileSort) => void
  recentAccessedAt: (artifact: AgentArtifact) => number
  openArtifact: (artifact: AgentArtifact) => void
  /**
   * Open a file the caller only has ids for — a chat-feed artifact card, a
   * `ditto://artifact` markdown link, an agent-task output. The previewer
   * fetches the detail itself, so the file need not be in the current listing.
   */
  openArtifactById: (artifactId: string, agentId: string | null) => void
  /** The file the previewer should show, once one has been requested. */
  previewTarget: Accessor<V2FilePreviewTarget | null>
  /** Records a by-id open in Recents once its detail has resolved. */
  noteOpenedArtifact: (artifact: AgentArtifact) => void
  openProject: (project: V2ProjectSummary) => Promise<void>
  createDocument: (kind?: "spreadsheet") => Promise<void>
  openUploadPicker: () => void
  /** True while more rows exist behind the cursor. */
  hasMoreFiles: Accessor<boolean>
  /** True while the next page is in flight. */
  loadingMoreFiles: Accessor<boolean>
  /** Fetches the next keyset page. */
  loadMoreFiles: () => void

  // ── Library ──────────────────────────────────────────────────────────
  /** The Library tab the current category belongs to. */
  libraryTab: Accessor<V2LibraryTab>
  /** File type filter (empty = every type). */
  typeFilter: Accessor<ReadonlySet<V2LibraryTypeFilter>>
  toggleTypeFilter: (type: V2LibraryTypeFilter) => void
  /**
   * Suggested / Favorites / Images / All: Ditto's own files merged with the
   * Drive files the agent touched, newest activity first. Empty for Folders.
   */
  libraryEntries: Accessor<V2LibraryEntry[]>
  isEntryFavorite: (entry: V2LibraryEntry) => boolean
  toggleEntryFavorite: (entry: V2LibraryEntry) => void
  setDriveItemHidden: (item: LibraryItem, hidden: boolean) => void
  openLibraryEntry: (entry: V2LibraryEntry) => void
  /** False on a backend without the Library API: Drive is then never offered. */
  driveAvailable: Accessor<boolean>
  /** Google Drive's source row (enabled + item count), when the backend has one. */
  driveSource: Accessor<LibrarySource | undefined>
  setDriveEnabled: (enabled: boolean) => void
  showHidden: Accessor<boolean>
  setShowHidden: (value: boolean) => void
}

/**
 * What the previewer needs to render a file. `artifact` is the seed the
 * Folders surface already has in hand; a by-id open starts with `null` and the
 * previewer fills it from the detail read.
 */
export interface V2FilePreviewTarget {
  artifactId: string
  /** `ALL_AGENT_ARTIFACTS_ID` when the caller did not know the owning agent. */
  agentId: string
  artifact: AgentArtifact | null
}

const V2FilesDirectoryContext = createContext<V2FilesDirectory>()

// Each new document needs its own path: the backend answers 409 for an
// existing one, so a date-based name allowed one blank document per day.
// Matches the helper in #3229 (DITTO-634) so the two branches converge.
let documentPathSequence = 0
const newDocumentPathId = () => {
  const webCrypto = globalThis.crypto
  if (typeof webCrypto?.randomUUID === "function") return webCrypto.randomUUID()
  if (typeof webCrypto?.getRandomValues === "function")
    return Array.from(webCrypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("")
  documentPathSequence += 1
  return `${Date.now().toString(36)}-${documentPathSequence.toString(36)}-${Math.random().toString(36).slice(2)}`
}

const GOOGLE_FILE_HOSTS = new Set([
  "docs.google.com",
  "drive.google.com",
  "sheets.google.com",
  "slides.google.com",
  "drive.usercontent.google.com",
])

/**
 * A Drive link the app may open. The backend already only stores Google
 * hosts; checking again here keeps a bad row from ever becoming a
 * `javascript:` or look-alike link.
 */
export function safeDriveURL(value: string): string {
  try {
    const url = new URL(value)
    return url.protocol === "https:" && GOOGLE_FILE_HOSTS.has(url.hostname)
      ? url.href
      : ""
  } catch {
    return ""
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export function V2FilesDirectoryProvider(props: { children: JSX.Element }) {
  const [view, setView] = createSignal<V2FilesView>("list")
  const [category, setCategory] = createSignal<V2FileCategory>("recents")
  const [agentFilter, setAgentFilter] = createSignal<string | null>(null)
  const [sourceFilter, setSourceFilter] =
    createSignal<V2FileSourceFilter>("all")
  const [sort, setSort] = createSignal<V2FileSort>("date")
  const [selectedArtifact, setSelectedArtifact] =
    createSignal<AgentArtifact | null>(null)
  const [previewTarget, setPreviewTarget] =
    createSignal<V2FilePreviewTarget | null>(null)
  const [query, setQuery] = createSignal("")
  const [openingProject, setOpeningProject] = createSignal<string | null>(null)
  const [projectError, setProjectError] = createSignal("")
  const [recentRevision, setRecentRevision] = createSignal(0)
  const [folderArtifacts, setFolderArtifacts] = createSignal<AgentArtifact[]>(
    []
  )
  let uploadInputRef: HTMLInputElement | undefined
  let folderArtifactScope = ""
  let projectOpenRevision = 0

  const { sessions, sidebarAgents } = useThreads()
  const { user } = useAuth()
  const surfaces = useSurfaceCoordinator()
  const activeGraphKgID = useActiveGraphKgID()
  const { handleImageClick } = useImageViewerHandler()
  const [preferences, setPreferences] = createSignal(
    readV2FilePreferences("", "")
  )
  const [starredOnly, setStarredOnly] = createSignal(false)
  const [folderFilter, setFolderFilter] = createSignal<string | null>(null)
  const [typeFilter, setTypeFilter] = createSignal<
    ReadonlySet<V2LibraryTypeFilter>
  >(new Set())
  const [libraryPreferences, setLibraryPreferences] =
    createSignal<V2LibraryPreferences>(readV2LibraryPreferences())
  const saveLibraryPreferences = (next: V2LibraryPreferences): void => {
    if (!writeV2LibraryPreferences(next)) {
      toast.error("Could not save your Library view on this device.")
    }
    // The choice still applies for this session even if storage refused it.
    setLibraryPreferences(next)
  }
  const toggleTypeFilter = (type: V2LibraryTypeFilter): void => {
    const next = new Set(typeFilter())
    if (next.has(type)) next.delete(type)
    else next.add(type)
    setTypeFilter(next)
  }
  createEffect(
    () => [user()?.uid, activeGraphKgID()] as const,
    ([uid, kgID]) => {
      setPreferences(
        uid && kgID !== undefined
          ? readV2FilePreferences(uid, kgID)
          : { layout: "list", starred: [] }
      )
      setStarredOnly(false)
      setFolderFilter(null)
      setTypeFilter(new Set<V2LibraryTypeFilter>())
    }
  )
  const savePreferences = (next: ReturnType<typeof preferences>): void => {
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) return
    if (!writeV2FilePreferences(uid, kgID, next)) {
      toast.error("Could not save your Files preferences on this device.")
      return
    }
    setPreferences(next)
  }
  const isStarred = (artifact: AgentArtifact): boolean =>
    preferences().starred.includes(v2FileIdentity(artifact))
  const toggleStarred = (artifact: AgentArtifact): void => {
    const key = v2FileIdentity(artifact)
    savePreferences({
      ...preferences(),
      starred: isStarred(artifact)
        ? preferences().starred.filter((value) => value !== key)
        : [...preferences().starred, key],
    })
  }
  const filtersActive = (): boolean =>
    !!query().trim() ||
    agentFilter() !== null ||
    sourceFilter() !== "all" ||
    starredOnly() ||
    folderFilter() !== null ||
    typeFilter().size > 0
  const clearFilters = (): void => {
    setQuery("")
    setAgentFilter(null)
    setSourceFilter("all")
    setStarredOnly(false)
    setFolderFilter(null)
    setTypeFilter(new Set<V2LibraryTypeFilter>())
  }
  const directoryActive = () => mainSurface() === "files"
  // URL state is authoritative: a copied folder link must never open a remembered file.
  const publishRoute = (
    artifactId: string | null = null,
    ownerAgentId: string | null = null,
    nextCategory: V2FileCategory = category()
  ): void => {
    const next = { category: nextCategory, artifactId, ownerAgentId }
    const current = filesRouteState()
    if (
      current.category !== next.category ||
      current.artifactId !== artifactId ||
      current.ownerAgentId !== ownerAgentId
    )
      setFilesRouteState(next)
  }
  const persistSelection = (
    selection: { artifactId: string; agentId: string | null } | null
  ): void => {
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (uid && kgID !== undefined) persistV2FileSelection(uid, kgID, selection)
  }
  const chatAgentsQuery = useChatAgents({ enabled: directoryActive })
  const invalidateProjectOpen = (): void => {
    projectOpenRevision += 1
    setOpeningProject(null)
    setProjectError("")
  }

  // A project resolves asynchronously. Leaving and returning to the same
  // route/graph must still cancel the old navigation, not revive its result.
  createEffect(
    () => [user()?.uid, activeGraphKgID(), mainSurface()] as const,
    invalidateProjectOpen
  )
  onCleanup(() => {
    projectOpenRevision += 1
  })
  const storageQuery = useHippiusStorage(directoryActive)
  const createArtifact = useCreateAgentArtifact()
  const recentFiles = createMemo(() => {
    recentRevision()
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    return userId && kgID !== undefined ? readV2RecentFiles(userId, kgID) : []
  })

  // One cross-agent request, not one per agent. This surface used to ask every
  // agent in the sidebar for up to 1000 artifacts each — ~1000 requests in
  // bursts, most of them returning empty pages, all of them competing for the
  // browser's connection pool.
  // Category and search are applied IN SQL. Filtering a keyset page
  // client-side makes a full page look short and a category look empty while
  // matching rows sit behind the cursor — an account whose newest 200 files
  // are all text would see an empty Images tab despite owning hundreds.
  const artifactsQuery = useRecentArtifactsInfinite({
    enabled: directoryActive,
    pageSize: () => 100,
    // Legacy standalone apps were stored at apps/*.html without projectDir.
    // Ask narrowly for that path family; the user's Projects search remains a
    // local filter over the resulting app rows and aggregated projects.
    query: () => (category() === "projects" ? "apps/" : query().trim()),
    // Mirrors v2ArtifactMatchesCategory exactly. "doc" is the server's name
    // for that function's default branch: not an image, not audio, not a
    // bookmark or memory.
    kind: () => {
      switch (category()) {
        case "images":
          return "image"
        case "audio":
          return "audio"
        case "docs":
        case "projects":
          return "doc"
        // Suggested, Favorites, Folders and All span every kind.
        default:
          return undefined
      }
    },
    // Docs/Images/Audio are loose files only — the matcher returns false for a
    // projectDir row. Recents deliberately does NOT exclude project files, so
    // it must send nothing: sending false made a file opened inside a project
    // permanently unable to appear in Recents, and emptied the Projects folder
    // thumbnail, which is fed from this same query.
    project: () => {
      switch (category()) {
        case "projects":
          return false
        // The Library tabs list project files too, like Recents always did.
        case "recents":
        case "favorites":
        case "folders":
        case "all":
          return undefined
        default:
          return false
      }
    },
  })
  const library = useLibraryItems({
    enabled: directoryActive,
    includeHidden: () => libraryPreferences().showHidden,
  })
  const projectsQuery = useRecentProjects({
    enabled: () => directoryActive() && category() === "projects",
  })

  const matchesQuery = (value: string): boolean => {
    const term = query().trim().toLowerCase()
    return !term || value.toLowerCase().includes(term)
  }

  const fetchedArtifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) return []
    return (queryData(artifactsQuery)?.pages ?? []).flatMap(
      (page) => page.items
    )
  }

  const normalizedAgentId = (agentId: string): string =>
    v2NormalizeAgentId(agentId)

  const baseAgentRoster = createMemo(() => {
    const complete = chatAgentsQuery.isSuccess
      ? (queryData(chatAgentsQuery)?.agents ?? [])
      : []
    const byId = new Map(complete.map((agent) => [agent.id, agent]))
    for (const agent of sidebarAgents()) {
      if (!byId.has(agent.id)) byId.set(agent.id, agent)
    }
    return [...byId.values()]
  })

  const unknownArtifactOwnerIds = createMemo(() => {
    const known = new Set(baseAgentRoster().map((agent) => agent.id))
    return [
      ...new Set(
        [
          ...fetchedArtifacts().map((artifact) => artifact.agentId),
          ...(queryData(projectsQuery) ?? []).map((project) => project.agentId),
        ]
          .map(normalizedAgentId)
          .filter((id) => id !== "main" && !known.has(id))
      ),
    ]
  })
  const artifactOwnerAgentsQuery = useArtifactOwnerAgents(
    unknownArtifactOwnerIds,
    { enabled: directoryActive }
  )

  const completeAgentRoster = createMemo(() => {
    // The chat-agent endpoint is the account/graph roster. The sidebar is a
    // fallback only: it is paginated by recent conversations and cannot
    // define which agents own Files.
    const byId = new Map(baseAgentRoster().map((agent) => [agent.id, agent]))
    for (const agent of artifactOwnerAgentsQuery.isSuccess
      ? (queryData(artifactOwnerAgentsQuery) ?? [])
      : []) {
      if (!byId.has(agent.id)) byId.set(agent.id, agent)
    }
    return [...byId.values()]
  })

  const sessionTitles = createMemo(() => {
    const names = new Map(
      sessions().map((session) => [session.id, session.title.trim()])
    )
    for (const agent of completeAgentRoster()) {
      if (!agent.name.trim()) continue
      names.set(agent.id, agent.name)
      if (agent.mainThreadId) names.set(agent.mainThreadId, agent.name)
    }
    return names
  })

  const agentOptions = createMemo(() =>
    v2BuildAgentFilterOptions({
      // Account-wide, including older agents such as Financial Advice that
      // may not appear in the currently loaded chat-sidebar pages.
      agents: completeAgentRoster(),
      artifactAgentIds: [
        ...folderArtifacts().map((artifact) => artifact.agentId),
        ...fetchedArtifacts().map((artifact) => artifact.agentId),
        ...(projectsQuery.isPending
          ? []
          : (queryData(projectsQuery) ?? []).map((project) => project.agentId)),
      ],
      sessionTitles: sessionTitles(),
      selectedId: agentFilter(),
    })
  )

  const agentOptionById = createMemo(
    () => new Map(agentOptions().map((option) => [option.id, option]))
  )

  const agentOptionByAgentId = createMemo(() => {
    const byAgentId = new Map<string, V2FileAgentOption>()
    for (const option of agentOptions()) {
      for (const agentId of option.agentIds) byAgentId.set(agentId, option)
    }
    return byAgentId
  })

  /** Every agent id the current filter selects, or null for "All agents". */
  const selectedAgentIds = createMemo(() => {
    const selected = agentFilter()
    if (!selected) return null
    return new Set(agentOptionById().get(selected)?.agentIds ?? [selected])
  })

  const agentFilterLabel = (): string => {
    const selected = agentFilter()
    if (!selected) return "All agents"
    return agentOptionById().get(selected)?.label ?? "Selected agent"
  }

  /**
   * What a file row or folder badge should call an agent. Reads the roster
   * first: a thread title ("Launch") is not an agent name, and a connector
   * thread has no title worth showing at all.
   */
  const agentDisplayName = (agentId: string): string => {
    const id = normalizedAgentId(agentId)
    const option = agentOptionByAgentId().get(id)
    return (
      option?.label ||
      sessionTitles().get(id) ||
      (id === "main" ? V2_MAIN_AGENT_LABEL : `Agent ${id.slice(-6)}`)
    )
  }

  const matchesAgent = (agentId: string): boolean => {
    const ids = selectedAgentIds()
    return !ids || ids.has(normalizedAgentId(agentId))
  }

  createEffect(
    () => ({
      scope: `${user()?.uid ?? ""}:${activeGraphKgID() ?? ""}`,
      nextArtifacts: fetchedArtifacts(),
    }),
    ({ scope, nextArtifacts }) => {
      if (scope !== folderArtifactScope) {
        folderArtifactScope = scope
        setFolderArtifacts(nextArtifacts)
        return
      }

      if (nextArtifacts.length === 0) return
      setFolderArtifacts((current) => {
        const byKey = new Map(
          current.map((artifact) => [
            `${artifact.agentId}:${artifact.id}`,
            artifact,
          ])
        )
        nextArtifacts.forEach((artifact) => {
          byKey.set(`${artifact.agentId}:${artifact.id}`, artifact)
        })
        return [...byKey.values()]
      })
    }
  )

  const artifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) {
      return []
    }
    const entries = category() === "recents" ? recentFiles() : []
    const recentKeys =
      category() === "recents"
        ? new Set(
            entries.map((entry) => `${entry.agentId}:${entry.artifactId}`)
          )
        : null
    const matchingArtifacts = fetchedArtifacts()
      .filter((artifact) =>
        category() === "projects"
          ? v2IsLegacyAppArtifact(artifact)
          : v2ArtifactMatchesCategory(artifact, category())
      )
      .filter((artifact) => matchesAgent(artifact.agentId))
      .filter(
        (artifact) =>
          !(starredOnly() || category() === "favorites") || isStarred(artifact)
      )
      .filter(
        (artifact) =>
          folderFilter() === null || v2FileFolder(artifact) === folderFilter()
      )
      .filter(
        (artifact) => !recentKeys || recentKeys.has(v2RecentFileKey(artifact))
      )
      .filter((artifact) =>
        v2LibraryEntryMatchesTypes(
          v2DittoLibraryEntry(artifact, 0),
          typeFilter()
        )
      )
      .filter((artifact) =>
        v2ArtifactMatchesSource(artifact, sourceFilter(), user()?.uid ?? "")
      )
      .filter((artifact) =>
        matchesQuery(
          [artifact.title, artifact.path, artifact.originalFilename]
            .filter(Boolean)
            .join(" ")
        )
      )
    return category() === "recents" && sort() === "date"
      ? v2SortRecentArtifacts(matchingArtifacts, entries)
      : v2SortArtifacts(matchingArtifacts, sort())
  }

  const isLibraryListing = (): boolean =>
    !V2_FOLDER_CATEGORIES.has(category()) && category() !== "folders"

  /**
   * Ditto's own files for a Library tab. Unlike `artifacts()` for Recents,
   * Suggested is not limited to files opened on this device: it is recent
   * ACTIVITY, so a file an agent just wrote counts as much as one you opened.
   */
  const libraryArtifacts = (): AgentArtifact[] => {
    if (artifactsQuery.isPending) return []
    const favoritesOnly = starredOnly() || category() === "favorites"
    return fetchedArtifacts()
      .filter((artifact) => v2ArtifactMatchesCategory(artifact, category()))
      .filter((artifact) => matchesAgent(artifact.agentId))
      .filter((artifact) => !favoritesOnly || isStarred(artifact))
      .filter(
        (artifact) =>
          folderFilter() === null || v2FileFolder(artifact) === folderFilter()
      )
      .filter((artifact) =>
        v2ArtifactMatchesSource(artifact, sourceFilter(), user()?.uid ?? "")
      )
  }

  /** Drive files the agent touched, narrowed by the same filters. */
  const driveEntries = (): V2LibraryEntry[] => {
    // Drive files belong to no Ditto agent and live in no Ditto folder.
    if (agentFilter() !== null || folderFilter() !== null) return []
    if (sourceFilter() !== "all" && sourceFilter() !== "google-drive") return []
    const favoritesOnly = starredOnly() || category() === "favorites"
    return library
      .items()
      .filter((item) => !favoritesOnly || item.favorite)
      .filter((item) => category() !== "images" || item.fileType === "image")
      .map(v2DriveLibraryEntry)
  }

  const libraryEntries = createMemo((): V2LibraryEntry[] => {
    if (!isLibraryListing()) return []
    const openedAt = new Map(
      recentFiles().map((entry) => [
        `${entry.agentId}:${entry.artifactId}`,
        entry.accessedAt,
      ])
    )
    const entries = [
      ...libraryArtifacts().map((artifact) =>
        v2DittoLibraryEntry(
          artifact,
          openedAt.get(v2RecentFileKey(artifact)) ?? 0
        )
      ),
      ...driveEntries(),
    ]
      .filter((entry) => v2LibraryEntryMatchesTypes(entry, typeFilter()))
      .filter((entry) => v2LibraryEntryMatchesQuery(entry, query()))
    const sorted = v2SortLibraryEntries(entries, sort())
    return category() === "recents"
      ? sorted.slice(0, V2_LIBRARY_SUGGESTED_LIMIT)
      : sorted
  })

  const isEntryFavorite = (entry: V2LibraryEntry): boolean =>
    entry.source === "ditto" ? isStarred(entry.artifact) : entry.item.favorite

  const toggleEntryFavorite = (entry: V2LibraryEntry): void => {
    if (entry.source === "ditto") toggleStarred(entry.artifact)
    else void library.setFavorite(entry.item, !entry.item.favorite)
  }

  const openLibraryEntry = (entry: V2LibraryEntry): void => {
    if (entry.source === "ditto") {
      openArtifact(entry.artifact)
      return
    }
    const url = safeDriveURL(entry.item.webUrl)
    if (!url) {
      toast.error("This file has no Google Drive link.")
      return
    }
    window.open(url, "_blank", "noopener,noreferrer")
  }

  const projects = (): V2ProjectSummary[] => {
    if (
      !directoryActive() ||
      category() !== "projects" ||
      projectsQuery.isPending
    ) {
      return []
    }
    const matchingProjects = [...(queryData(projectsQuery) ?? [])]
      .filter(() => !starredOnly() && folderFilter() === null)
      .filter((project) => matchesAgent(project.agentId))
      .filter(() => sourceFilter() === "all" || sourceFilter() === "generated")
      .filter((project) =>
        matchesQuery(
          [
            project.name,
            project.description,
            project.projectDir,
            project.projectType,
          ]
            .filter(Boolean)
            .join(" ")
        )
      )
    return v2SortProjects(matchingProjects, sort())
  }

  /**
   * Category, search and project-ness are narrowed IN SQL. Agent and source
   * cannot be: /api/v5/artifacts/recent takes no agent param, and
   * "shared with me" is a comparison against the caller's own uid. So those
   * two are applied to whatever pages happen to be loaded — and judging a
   * whole account by page one is how "No files from Telegram" appeared for
   * someone who has plenty: a chat app's files are usually older than the
   * main agent's, so they sit behind the cursor.
   */
  const clientSideFilterActive = () =>
    agentFilter() !== null ||
    sourceFilter() !== "all" ||
    starredOnly() ||
    folderFilter() !== null ||
    typeFilter().size > 0 ||
    category() === "favorites"

  // One screenful. Stopping at the first match would leave the user clicking
  // "Load older" through pages the filter has already rejected.
  const FILTER_DRAIN_TARGET_ROWS = 20
  // Bounded: a filter that matches nothing must not walk a whole corpus.
  const FILTER_DRAIN_MAX_PAGES = 20
  const [drainedPages, setDrainedPages] = createSignal(0)

  // Each filter scope gets its own budget, so switching agents starts fresh.
  createEffect(
    () => [
      agentFilter(),
      sourceFilter(),
      starredOnly(),
      folderFilter(),
      typeFilter(),
      category(),
      query(),
    ],
    () => {
      setDrainedPages(0)
    }
  )

  const visibleRowCount = (): number =>
    isLibraryListing()
      ? libraryEntries().length
      : artifacts().length + projects().length

  const driveListingActive = () =>
    isLibraryListing() &&
    agentFilter() === null &&
    folderFilter() === null &&
    (sourceFilter() === "all" || sourceFilter() === "google-drive")

  /** True while pages are being pulled purely to satisfy a client-side filter. */
  const filterDraining = () =>
    clientSideFilterActive() &&
    !artifactsQuery.isError &&
    !(driveListingActive() && library.isError()) &&
    !(category() === "projects" && projectsQuery.isError) &&
    // Drive is the whole answer to a Google Drive source filter; paging
    // Ditto's feed cannot add anything to it.
    sourceFilter() !== "google-drive" &&
    visibleRowCount() < FILTER_DRAIN_TARGET_ROWS &&
    drainedPages() < FILTER_DRAIN_MAX_PAGES &&
    (!!artifactsQuery.hasNextPage || artifactsQuery.isFetchingNextPage)

  createEffect(
    () =>
      directoryActive() &&
      filterDraining() &&
      !artifactsQuery.isFetchingNextPage &&
      !!artifactsQuery.hasNextPage,
    (drain) => {
      if (!drain) return
      setDrainedPages((count) => count + 1)
      void artifactsQuery.fetchNextPage()
    }
  )

  const categoryPending = () =>
    category() === "projects"
      ? projectsQuery.isPending ||
        artifactsQuery.isPending ||
        artifactsQuery.isPending
      : artifactsQuery.isPending
  const categoryError = () =>
    category() === "projects"
      ? projectsQuery.isError || artifactsQuery.isError
      : artifactsQuery.isError || (driveListingActive() && library.isError())
  const categoryEmpty = () =>
    category() === "projects"
      ? projects().length === 0 && artifacts().length === 0
      : isLibraryListing()
        ? libraryEntries().length === 0
        : artifacts().length === 0
  const categoryLabel = () =>
    V2_FILE_CATEGORIES.find((item) => item.id === category())?.label ?? "Files"
  const sourceFilterLabel = () =>
    V2_FILE_SOURCE_FILTERS.find((item) => item.id === sourceFilter())?.label ??
    ""

  const storageDetail = (): string => {
    if (storageQuery.isPending) return ""
    if (!queryData(storageQuery)?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!queryData(storageQuery)?.enabled) return "Storage paused"
    if (queryData(storageQuery)?.credentialState === "reconnect_required")
      return "Reconnect DittoStorage in Settings"
    return queryData(storageQuery)?.bucket || "DittoStorage connected"
  }

  // DittoStorage is BYOK and entirely optional, so "not connected" is the
  // ordinary state, not a problem. Reporting it as a status made the Files
  // surface look like it was waiting on a connection it never needs. Only a
  // storage the user actually set up can say anything here, and only when
  // something is genuinely wrong with it.
  const storageStatus = (): string => {
    if (storageQuery.isPending) return ""
    if (!queryData(storageQuery)?.configured) return ""
    if (storageQuery.isError) return "DittoStorage unavailable"
    if (!queryData(storageQuery)?.enabled) return "DittoStorage paused"
    if (queryData(storageQuery)?.credentialState === "reconnect_required")
      return "DittoStorage needs attention"
    return "DittoStorage connected"
  }

  const showList = (nextCategory: V2FileCategory = category()): void => {
    if (deferSurfaceLeave(() => showList(nextCategory))) return
    invalidateProjectOpen()
    persistSelection(null)
    publishRoute(null, null, nextCategory)
    const closePreview = () => {
      setRightSidebarOpen(false)
      setPreviewTarget(null)
      setSelectedArtifact(null)
      setView("list")
    }

    if (rightSidebarOpen()) {
      withScrollPreservationSync(closePreview)
    } else {
      closePreview()
    }
  }

  const showCreate = (): void => {
    if (deferSurfaceLeave(() => showCreate())) return
    invalidateProjectOpen()
    persistSelection(null)
    publishRoute()
    setRightSidebarOpen(false)
    setPreviewTarget(null)
    setSelectedArtifact(null)
    setView("create")
    surfaces.openFiles({ workspaceId: null })
  }

  const selectCategory = (nextCategory: V2FileCategory): void => {
    if (deferSurfaceLeave(() => selectCategory(nextCategory))) return
    if (nextCategory === "recents")
      setRecentRevision((revision) => revision + 1)
    setCategory(nextCategory)
    setFolderFilter(null)
    showList(nextCategory)
  }

  createEffect(
    () => (directoryActive() ? requestedFilesNavigation() : null),
    (request) => {
      if (!request) return
      const applyRequest = () => {
        clearRequestedFilesNavigation()
        showList()
        if (request.view === "projects" || request.view === "recents") {
          setCategory(request.view)
          publishRoute(null, null, request.view)
        }
        if ("workspaceId" in request)
          setAgentFilter(request.workspaceId ?? null)
        setSourceFilter("all")
        setStarredOnly(false)
        setFolderFilter(null)
        setQuery("")
      }
      if (!deferSurfaceLeave(applyRequest)) applyRequest()
    }
  )

  const recentAccessedAt = (artifact: AgentArtifact): number =>
    v2RecentFileAccessedAt(artifact, recentFiles())

  const noteOpenedArtifact = (
    artifact: AgentArtifact,
    refresh = true
  ): void => {
    const userId = user()?.uid
    const kgID = activeGraphKgID()
    if (!userId || kgID === undefined) return
    recordV2RecentFile(userId, kgID, artifact)
    if (refresh) setRecentRevision((revision) => revision + 1)
  }

  const openArtifact = (artifact: AgentArtifact): void => {
    if (deferSurfaceLeave(() => openArtifact(artifact))) return
    invalidateProjectOpen()
    const imageURL = isImageArtifact(artifact)
      ? safeBrowserURL(
          artifact.fileURL || artifact.downloadURL || artifact.previewURL
        )
      : ""
    if (imageURL) {
      // Snapshot the visible collection before recording the open reorders Recents.
      // Keeping the library mounted also keeps its filters, focus and scroll.
      const kg = activeGraphKgID()
      const gallery = artifacts()
        .filter((file) => isImageArtifact(file))
        .flatMap((file) => {
          const url = safeBrowserURL(
            file.fileURL || file.downloadURL || file.previewURL
          )
          return url
            ? [
                {
                  url,
                  thumbnailURL: safeBrowserURL(file.previewURL) || url,
                  filename: v2PreviewDownloadName(file),
                  contentType: file.contentType,
                  sizeBytes: file.sizeBytes,
                  artifact: { ...file, kg },
                },
              ]
            : []
        })
      handleImageClick(imageURL, {
        filename: v2PreviewDownloadName(artifact),
        contentType: artifact.contentType,
        sizeBytes: artifact.sizeBytes,
        artifact: { ...artifact, kg },
        gallery,
      })
      // Keep the focused row mounted while the image overlay is open. The
      // persisted order is picked up when Recents is entered again.
      noteOpenedArtifact(artifact, category() !== "recents")
      return
    }
    setRightSidebarOpen(false)
    noteOpenedArtifact(artifact)
    persistSelection({ artifactId: artifact.id, agentId: artifact.agentId })
    publishRoute(artifact.id, artifact.agentId)
    setSelectedArtifact(artifact)
    setPreviewTarget({
      artifactId: artifact.id,
      agentId: artifact.agentId,
      artifact,
    })
    setView("editor")
    surfaces.openFiles({
      workspaceId: artifact.agentId === "main" ? null : artifact.agentId,
    })
  }

  const openArtifactById = (
    artifactId: string,
    agentId: string | null
  ): void => {
    const id = artifactId.trim()
    if (!id) return
    if (deferSurfaceLeave(() => openArtifactById(id, agentId))) return
    invalidateProjectOpen()
    persistSelection({ artifactId: id, agentId })
    publishRoute(id, agentId)
    // Without an owning agent the detail read fans out across every known
    // session rather than guessing "main" and 404ing on an agent's file.
    setSelectedArtifact(null)
    setPreviewTarget({
      artifactId: id,
      agentId: agentId?.trim() || ALL_AGENT_ARTIFACTS_ID,
      artifact: null,
    })
    setView("editor")
    if (rightSidebarOpen()) {
      setRightPaneTab("files")
    } else {
      surfaces.openFiles({
        workspaceId: agentId && agentId !== "main" ? agentId : null,
      })
    }
  }

  createEffect(v2FilePreviewRequest, (request) => {
    if (!request) return
    clearV2FilePreviewRequest()
    openArtifactById(request.artifactId, request.agentId)
  })

  createEffect(
    () => [user()?.uid, activeGraphKgID()] as const,
    (_value, previous) => {
      if (previous === undefined) return
      // Never carry a seeded file or pending selection into another principal/graph.
      setPreviewTarget(null)
      setSelectedArtifact(null)
      setView("list")
    }
  )

  createEffect(
    () =>
      [
        filesRouteState(),
        user()?.uid,
        activeGraphKgID(),
        mainSurface(),
      ] as const,
    ([route, uid, kgID, surface]) => {
      if (surface !== "files" || !uid || kgID === undefined) return
      if (v2FilePreviewRequest() || requestedFilesNavigation()) return
      const target = previewTarget()
      const owner = route.ownerAgentId || ALL_AGENT_ARTIFACTS_ID
      if (
        category() === route.category &&
        (route.artifactId
          ? target?.artifactId === route.artifactId && target?.agentId === owner
          : !target)
      )
        return
      const applyRoute = () => {
        invalidateProjectOpen()
        setCategory(route.category)
        setSelectedArtifact(null)
        setPreviewTarget(
          route.artifactId
            ? {
                artifactId: route.artifactId,
                agentId: owner,
                artifact: null,
              }
            : null
        )
        setView(route.artifactId ? "editor" : "list")
      }
      if (!deferSurfaceLeave(applyRoute)) applyRoute()
    }
  )

  const openProject = async (project: V2ProjectSummary): Promise<void> => {
    invalidateProjectOpen()
    const revision = projectOpenRevision
    const userId = user()?.uid
    const surface = mainSurface()
    setOpeningProject(project.projectDir)
    // main's useActiveGraphKgID reports undefined until the alias resolves;
    // opening a project against an unresolved workspace would read the wrong graph.
    const kgID = activeGraphKgID()
    const stillCurrent = (): boolean =>
      revision === projectOpenRevision &&
      user()?.uid === userId &&
      activeGraphKgID() === kgID &&
      mainSurface() === surface
    if (kgID === undefined) {
      setOpeningProject(null)
      setProjectError("Loading your workspace — try again in a moment.")
      return
    }
    try {
      const artifact = await loadV2ProjectEntrypoint(project, kgID)
      if (!stillCurrent()) return
      if (!artifact) {
        setProjectError(`${project.name} has no files to open.`)
        return
      }
      openArtifact(artifact)
    } catch (error) {
      if (!stillCurrent()) return
      console.error("Failed to open V2 project:", error)
      setProjectError(`${project.name} could not be opened.`)
    } finally {
      if (revision === projectOpenRevision) setOpeningProject(null)
    }
  }

  const createDocument = async (kind?: "spreadsheet"): Promise<void> => {
    if (deferSurfaceLeave(() => void createDocument(kind))) return
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) return
    const artifact = await createArtifact.mutate({
      agentId: "main",
      kg: kgID,
      title: kind === "spreadsheet" ? "Untitled.xlsx" : "Untitled document",
      path:
        kind === "spreadsheet"
          ? `workbooks/${newDocumentPathId()}.md`
          : `Untitled document ${newDocumentPathId()}.md`,
      artifactType: "markdown",
      ...(kind === "spreadsheet"
        ? {
            metadata: {
              workbookFormat: "xlsx",
              workbookFilename: "Untitled.xlsx",
            },
          }
        : {}),
      fileType: "md",
      contentType: "text/markdown",
      content: "",
    })
    if (user()?.uid === uid && activeGraphKgID() === kgID)
      openArtifact(artifact)
  }

  const uploadFiles = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return
    const uid = user()?.uid
    const kgID = activeGraphKgID()
    if (!uid || kgID === undefined) return
    const sameScope = () => user()?.uid === uid && activeGraphKgID() === kgID
    let nextCategory = category()
    for (const file of Array.from(files)) {
      const extension = file.name.includes(".")
        ? file.name.split(".").pop()
        : ""
      const isTextFile =
        file.type.startsWith("text/") ||
        ["css", "csv", "htm", "html", "js", "json", "md", "ts", "txt"].includes(
          extension?.toLowerCase() ?? ""
        )
      const textArtifactType =
        file.type === "text/html" ||
        ["html", "htm"].includes(extension?.toLowerCase() ?? "")
          ? "html"
          : file.type === "text/csv" || extension?.toLowerCase() === "csv"
            ? "csv"
            : "markdown"
      const textSuffix =
        textArtifactType === "markdown" ? "md" : textArtifactType
      // Text imports become editable documents. The backend requires a suffix
      // matching that document kind; retain the original name as the title.
      const uploadPath =
        isTextFile && !file.name.toLowerCase().endsWith(`.${textSuffix}`)
          ? `${file.name}.${textSuffix}`
          : file.name
      let createdArtifact: AgentArtifact
      if (extension?.toLowerCase() === "xlsx") {
        try {
          const { readWorkbook, workbookLibrarySnapshot } =
            await import("./workbookEngine")
          const workbook = await readWorkbook(await file.arrayBuffer())
          const principal = user()
          if (!principal || !sameScope()) return
          const uploaded = await uploadFile(file, "workbooks", {
            user: principal,
          })
          if (uploaded instanceof Error) throw uploaded
          if (!sameScope()) return
          createdArtifact = await createArtifact.mutate({
            kg: kgID,
            agentId: "main",
            title: file.name,
            path: `workbooks/${newDocumentPathId()}.md`,
            artifactType: "markdown",
            fileType: "md",
            contentType: "text/markdown",
            content: `# ${file.name}\n\nExcel workbook. Download: ${uploaded.fileURL}\n\n\`\`\`json\n${workbookLibrarySnapshot(workbook)}\n\`\`\``,
            metadata: {
              workbookFormat: "xlsx",
              workbookFileURL: uploaded.fileURL,
              workbookFilename: file.name,
              workbookFileID: uploaded.fileID,
            },
          })
        } catch (cause) {
          if (sameScope())
            toast.error(
              cause instanceof Error
                ? cause.message
                : "Could not upload this workbook."
            )
          if (!sameScope()) return
          continue
        }
      } else {
        const content = isTextFile
          ? { content: await file.text() }
          : { contentBase64: arrayBufferToBase64(await file.arrayBuffer()) }
        if (!sameScope()) return
        createdArtifact = await createArtifact.mutate({
          kg: kgID,
          agentId: "main",
          title: file.name,
          path: uploadPath,
          artifactType: file.type.startsWith("image/")
            ? "image"
            : isTextFile
              ? textArtifactType
              : "attachment",
          fileType: extension || file.type,
          contentType: file.type || "application/octet-stream",
          originalFilename: file.name,
          ...content,
        })
      }
      if (!sameScope()) return
      if (uploadPath !== file.name) {
        toast.success(`Imported ${file.name} as ${uploadPath}`)
      }
      const uploadedType = createdArtifact.contentType.trim().toLowerCase()
      if (V2_FOLDER_CATEGORIES.has(category())) {
        // Inside a folder, follow the file to the folder that shows it.
        // The server sniffs binary bytes; browser MIME may be empty or generic.
        if (uploadedType.startsWith("image/")) nextCategory = "images"
        else if (uploadedType.startsWith("audio/")) nextCategory = "audio"
        else if (uploadedType.startsWith("video/")) nextCategory = "all"
        else nextCategory = "docs"
      } else if (
        category() === "favorites" ||
        category() === "folders" ||
        (category() === "images" && !uploadedType.startsWith("image/"))
      ) {
        // A Library tab that would not list the new file hands over to All.
        nextCategory = "all"
      }
    }
    if (uploadInputRef) uploadInputRef.value = ""
    selectCategory(nextCategory)
  }

  const openUploadPicker = (): void => {
    if (deferSurfaceLeave(() => openUploadPicker())) return
    // Keep the library where it is if the system picker is cancelled. A
    // successful upload chooses its real category in uploadFiles above.
    uploadInputRef?.click()
  }

  return (
    <V2FilesDirectoryContext
      value={{
        view,
        category,
        agentFilter,
        agentFilterLabel,
        agentOptions,
        agentDisplayName,
        sourceFilter,
        sourceFilterLabel,
        sort,
        // The view is a device choice; an older per-graph choice still
        // applies until one is made on this device.
        layout: () => libraryPreferences().layout ?? preferences().layout,
        selectLayout: (layout) =>
          saveLibraryPreferences({ ...libraryPreferences(), layout }),
        starredOnly,
        setStarredOnly,
        isStarred,
        toggleStarred,
        folderFilter,
        folderOptions: () =>
          [...new Set(fetchedArtifacts().map(v2FileFolder))].sort(
            (left, right) => left.localeCompare(right)
          ),
        selectFolderFilter: setFolderFilter,
        filtersActive,
        clearFilters,
        selectedArtifact,
        query,
        setQuery,
        artifacts,
        folderArtifacts: () =>
          folderArtifacts().filter((artifact) =>
            matchesAgent(artifact.agentId)
          ),
        projects,
        categoryLabel,
        categoryPending,
        categoryError,
        retryListing: () => {
          setDrainedPages(0)
          void artifactsQuery.refetch()
          if (driveListingActive()) void library.refetch()
          if (category() === "projects") void projectsQuery.refetch()
        },
        categoryEmpty,
        filterDraining,
        openingProject,
        projectError,
        storageDetail,
        storageStatus,
        createPending: () => createArtifact.isPending,
        showList,
        showCreate,
        selectCategory,
        selectAgentFilter: setAgentFilter,
        selectSourceFilter: setSourceFilter,
        selectSort: setSort,
        recentAccessedAt,
        openArtifact,
        openArtifactById,
        previewTarget,
        noteOpenedArtifact,
        openProject,
        createDocument,
        openUploadPicker,
        hasMoreFiles: () => !!artifactsQuery.hasNextPage,
        loadingMoreFiles: () => artifactsQuery.isFetchingNextPage,
        // Explicit, not automatic. The old surface auto-paged to exhaustion,
        // which is how a 1000-row page per agent turned into the burst this
        // change exists to remove; the user asks for more rows instead.
        loadMoreFiles: () => {
          if (
            artifactsQuery.hasNextPage &&
            !artifactsQuery.isFetchingNextPage
          ) {
            void artifactsQuery.fetchNextPage()
          }
        },
        libraryTab: () => v2LibraryTabForCategory(category()),
        typeFilter,
        toggleTypeFilter,
        libraryEntries,
        isEntryFavorite,
        toggleEntryFavorite,
        setDriveItemHidden: (item, hidden) =>
          void library.setHidden(item, hidden),
        openLibraryEntry,
        driveAvailable: library.available,
        driveSource: library.driveSource,
        setDriveEnabled: (enabled) => {
          const source = library.driveSource()
          if (source) void library.setSourceEnabled(source.provider, enabled)
          if (!enabled && sourceFilter() === "google-drive")
            setSourceFilter("all")
        },
        showHidden: () => libraryPreferences().showHidden,
        setShowHidden: (showHidden) =>
          saveLibraryPreferences({ ...libraryPreferences(), showHidden }),
      }}
    >
      {props.children}
      <input
        ref={(element) => {
          uploadInputRef = element
        }}
        class="v2-visually-hidden"
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        onChange={(event) => void uploadFiles(event.currentTarget.files)}
        aria-label="Upload files from device"
      />
    </V2FilesDirectoryContext>
  )
}

export function useV2FilesDirectory(): V2FilesDirectory {
  const directory = useContext(V2FilesDirectoryContext)
  if (!directory) {
    throw new Error(
      "useV2FilesDirectory must be used within V2FilesDirectoryProvider"
    )
  }
  return directory
}
